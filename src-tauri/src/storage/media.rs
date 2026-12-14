//! Media files: copying into the app in chunks, finding, reading by byte range, sweeping, and the
//! grants registry of files picked in place.

use super::{ErrorCode, Result, StorageError, remove_if_present, validate_id, write_atomically};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The most bytes [`read_range`] returns in one call.
pub const MAX_READ_BYTES: u64 = 4_194_304;

/// Where a media file's bytes live, as the project stores it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum MediaStorage {
    /// A file left where it is, by absolute path. Readable only when the path is in the grants.
    Linked {
        /// The absolute path.
        path: String,
    },
    /// A file copied into `media/<projectId>/`.
    Stored {
        /// The file name, `<mediaId>.<ext>`.
        file: String,
    },
}

/// A finished import.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FinishedImport {
    /// The stored file name, `<mediaId>.<ext>`.
    pub file: String,
    /// The file size in bytes.
    pub size_bytes: u64,
}

/// Whether a media file is still there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    /// Whether the file exists.
    pub exists: bool,
    /// Its absolute path when it exists.
    pub path: Option<String>,
    /// Its size in bytes, 0 when it is missing.
    pub size_bytes: u64,
}

/// The longest stored file extension, in characters.
const MAX_EXTENSION_LEN: usize = 8;

/// Serialises writes to `grants.json`, so two picks at once cannot lose one of them.
static GRANTS_LOCK: Mutex<()> = Mutex::new(());

/// The stored file's extension for a picked file name: the lower-cased ASCII letters and digits of
/// the name's extension, when there are 1 to 8 of them, and `bin` otherwise.
pub fn extension_for(file_name: &str) -> String {
    let extension: String = file_name
        .rsplit_once('.')
        .map(|(_, extension)| extension)
        .unwrap_or_default()
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if (1..=MAX_EXTENSION_LEN).contains(&extension.len()) {
        extension
    } else {
        "bin".to_string()
    }
}

/// The `media/<projectId>/` folder of a checked project id.
fn media_dir(root: &Path, project_id: &str) -> Result<PathBuf> {
    validate_id(project_id)?;
    Ok(root.join("media").join(project_id))
}

/// Checks that a stored file name is `<id>.<ext>`, with an id as [`validate_id`] accepts and an
/// extension as [`extension_for`] produces, so it can only name a file in its project's folder.
fn validate_stored_name(file: &str) -> Result<()> {
    let valid = file.split_once('.').is_some_and(|(id, extension)| {
        validate_id(id).is_ok()
            && (1..=MAX_EXTENSION_LEN).contains(&extension.len())
            && extension
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    });
    if valid {
        Ok(())
    } else {
        Err(StorageError::new(
            ErrorCode::InvalidId,
            "The stored file name is not one this app creates.",
        ))
    }
}

/// The partial files of one media id in a project folder (`<mediaId>.<ext>.part`).
fn part_files(folder: &Path, media_id: &str) -> Result<Vec<PathBuf>> {
    const ACTION: &str = "Finding the partial copy";
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(StorageError::io(ACTION, &error)),
    };
    let prefix = format!("{media_id}.");
    let mut parts = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| StorageError::io(ACTION, &e))?;
        let name = entry.file_name();
        let is_part = name.to_str().is_some_and(|name| {
            name.strip_prefix(&prefix)
                .and_then(|rest| rest.strip_suffix(".part"))
                .is_some_and(|extension| validate_stored_name(&format!("x.{extension}")).is_ok())
        });
        if is_part {
            parts.push(entry.path());
        }
    }
    Ok(parts)
}

/// The one partial file of a media id, or `not-found` when no import has begun.
fn the_part_file(root: &Path, project_id: &str, media_id: &str) -> Result<PathBuf> {
    validate_id(media_id)?;
    let folder = media_dir(root, project_id)?;
    part_files(&folder, media_id)?
        .into_iter()
        .next()
        .ok_or_else(|| {
            StorageError::new(
                ErrorCode::NotFound,
                "The copy could not continue: it was not started or was cancelled.",
            )
        })
}

/// Starts copying a file into `media/<projectId>/`: creates an empty `<mediaId>.<ext>.part`,
/// replacing any partial copy of the same media id. The extension comes from [`extension_for`].
pub fn import_begin(root: &Path, project_id: &str, media_id: &str, file_name: &str) -> Result<()> {
    const ACTION: &str = "Starting the copy";
    validate_id(media_id)?;
    let folder = media_dir(root, project_id)?;
    fs::create_dir_all(&folder).map_err(|e| StorageError::io(ACTION, &e))?;
    for part in part_files(&folder, media_id)? {
        remove_if_present(&part, ACTION)?;
    }
    let part = folder.join(format!("{media_id}.{}.part", extension_for(file_name)));
    fs::File::create(part).map_err(|e| StorageError::io(ACTION, &e))?;
    Ok(())
}

/// Appends a chunk to a partial copy and returns its new length. The offset must equal the current
/// length, so a chunk sent twice or out of order fails with `bad-offset` instead of corrupting the
/// file.
pub fn import_append(
    root: &Path,
    project_id: &str,
    media_id: &str,
    offset: u64,
    bytes: &[u8],
) -> Result<u64> {
    const ACTION: &str = "Copying the file";
    let part = the_part_file(root, project_id, media_id)?;
    let mut file = fs::OpenOptions::new()
        .append(true)
        .open(&part)
        .map_err(|e| StorageError::io(ACTION, &e))?;
    let length = file
        .metadata()
        .map_err(|e| StorageError::io(ACTION, &e))?
        .len();
    if offset != length {
        return Err(StorageError::new(
            ErrorCode::BadOffset,
            format!("The copy got out of step: expected byte {length}, got byte {offset}."),
        ));
    }
    file.write_all(bytes)
        .map_err(|e| StorageError::io(ACTION, &e))?;
    Ok(length + bytes.len() as u64)
}

/// Finishes a copy: syncs the partial file to disk and renames it to `<mediaId>.<ext>`, replacing
/// an earlier copy of the same name.
pub fn import_finish(root: &Path, project_id: &str, media_id: &str) -> Result<FinishedImport> {
    const ACTION: &str = "Finishing the copy";
    let part = the_part_file(root, project_id, media_id)?;
    let size_bytes = {
        // Windows flushes only through a handle opened for writing.
        let file = fs::OpenOptions::new()
            .write(true)
            .open(&part)
            .map_err(|e| StorageError::io(ACTION, &e))?;
        file.sync_all().map_err(|e| StorageError::io(ACTION, &e))?;
        file.metadata()
            .map_err(|e| StorageError::io(ACTION, &e))?
            .len()
    };
    let target = part.with_extension("");
    fs::rename(&part, &target).map_err(|e| StorageError::io(ACTION, &e))?;
    let file = target
        .file_name()
        .and_then(|name| name.to_str())
        .map(str::to_string)
        .unwrap_or_default();
    Ok(FinishedImport { file, size_bytes })
}

/// Cancels a copy by removing its partial file. Cancelling a copy that is not there is not an
/// error.
pub fn import_cancel(root: &Path, project_id: &str, media_id: &str) -> Result<()> {
    validate_id(media_id)?;
    let folder = media_dir(root, project_id)?;
    for part in part_files(&folder, media_id)? {
        remove_if_present(&part, "Cancelling the copy")?;
    }
    Ok(())
}

/// Turns a project's media storage into a path the app may read: a stored file name that is
/// valid for the project's folder, or a linked path that is in the grants (`not-granted`
/// otherwise). Does not check that the file exists.
pub fn resolve(root: &Path, project_id: &str, storage: &MediaStorage) -> Result<PathBuf> {
    let folder = media_dir(root, project_id)?;
    match storage {
        MediaStorage::Stored { file } => {
            validate_stored_name(file)?;
            Ok(folder.join(file))
        }
        MediaStorage::Linked { path } => {
            if is_granted(root, path) {
                Ok(PathBuf::from(path))
            } else {
                Err(StorageError::new(
                    ErrorCode::NotGranted,
                    "This file was not chosen in this app, so it cannot be opened. Choose it again.",
                ))
            }
        }
    }
}

/// Reports whether a media file is still there, its path and its size. A missing file is
/// `exists: false`, not an error, so a project whose file was moved still opens.
pub fn locate(root: &Path, project_id: &str, storage: &MediaStorage) -> Result<Location> {
    let path = resolve(root, project_id, storage)?;
    match fs::metadata(&path) {
        Ok(meta) if meta.is_file() => Ok(Location {
            exists: true,
            path: Some(path.to_string_lossy().into_owned()),
            size_bytes: meta.len(),
        }),
        Ok(_) => Ok(Location::missing()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Location::missing()),
        Err(error) => Err(StorageError::io("Finding the file", &error)),
    }
}

impl Location {
    /// The location of a file that is gone.
    fn missing() -> Self {
        Self {
            exists: false,
            path: None,
            size_bytes: 0,
        }
    }
}

/// Reads up to `length` bytes (at most [`MAX_READ_BYTES`]) from `offset`; fewer at the end of the
/// file. An offset past the end is `bad-offset`. Only the requested bytes are read.
pub fn read_range(
    root: &Path,
    project_id: &str,
    storage: &MediaStorage,
    offset: u64,
    length: u64,
) -> Result<Vec<u8>> {
    const ACTION: &str = "Reading the file";
    let path = resolve(root, project_id, storage)?;
    let mut file = fs::File::open(path).map_err(|e| StorageError::io(ACTION, &e))?;
    let size = file
        .metadata()
        .map_err(|e| StorageError::io(ACTION, &e))?
        .len();
    if offset > size {
        return Err(StorageError::new(
            ErrorCode::BadOffset,
            format!("Reading the file failed: byte {offset} is past its end ({size} bytes)."),
        ));
    }
    let wanted = length.min(MAX_READ_BYTES).min(size - offset);
    // `wanted` is at most MAX_READ_BYTES, so the cast cannot truncate.
    let mut bytes = Vec::with_capacity(wanted as usize);
    file.seek(SeekFrom::Start(offset))
        .and_then(|_| file.take(wanted).read_to_end(&mut bytes))
        .map_err(|e| StorageError::io(ACTION, &e))?;
    Ok(bytes)
}

/// Removes every file in `media/<projectId>/` whose name is not in `keep`, and every partial copy.
/// A project without a media folder sweeps to nothing.
pub fn sweep(root: &Path, project_id: &str, keep: &[String]) -> Result<()> {
    const ACTION: &str = "Tidying the media folder";
    let folder = media_dir(root, project_id)?;
    let entries = match fs::read_dir(&folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(StorageError::io(ACTION, &error)),
    };
    for entry in entries {
        let entry = entry.map_err(|e| StorageError::io(ACTION, &e))?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let wanted = !name.ends_with(".part") && keep.iter().any(|kept| *kept == name);
        if entry.path().is_file() && !wanted {
            remove_if_present(&entry.path(), ACTION)?;
        }
    }
    Ok(())
}

/// The registry of linked paths.
fn grants_path(root: &Path) -> PathBuf {
    root.join("grants.json")
}

/// The granted paths. A missing or unreadable registry counts as empty: it is only ever written
/// atomically, and the cost of losing it is that the person picks the file again.
fn load_grants(root: &Path) -> Vec<String> {
    fs::read_to_string(grants_path(root))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Whether a linked path is in the grants. Paths are compared exactly as they were granted.
pub fn is_granted(root: &Path, path: &str) -> bool {
    load_grants(root).iter().any(|granted| granted == path)
}

/// Records a path the person picked in `grants.json`, so the app may read it later, also after a
/// restart. Only the Rust core calls this, with a path from the file dialog.
pub fn grant(root: &Path, path: &Path) -> Result<()> {
    let path = path.to_str().ok_or_else(|| {
        StorageError::new(
            ErrorCode::Io,
            "This file's path contains characters the app cannot use. Rename or move it.",
        )
    })?;
    // A poisoned lock only means another grant panicked; the file itself is always whole.
    let _guard = GRANTS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut grants = load_grants(root);
    if grants.iter().any(|granted| granted == path) {
        return Ok(());
    }
    grants.push(path.to_string());
    let json = serde_json::to_vec_pretty(&grants)
        .map_err(|e| StorageError::new(ErrorCode::Io, format!("Recording the file failed: {e}")))?;
    write_atomically(&grants_path(root), &json, "Recording the file")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names_in(dir: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    fn stored(file: &str) -> MediaStorage {
        MediaStorage::Stored { file: file.into() }
    }

    #[test]
    fn extensions_are_short_lower_case_alphanumerics() {
        assert_eq!(extension_for("Clip.MP4"), "mp4");
        assert_eq!(extension_for("a.b.MoV"), "mov");
        assert_eq!(extension_for("noext"), "bin");
        assert_eq!(extension_for("odd.m-p4"), "mp4");
        assert_eq!(extension_for("long.abcdefghi"), "bin");
        assert_eq!(extension_for("dots."), "bin");
        assert_eq!(extension_for("weird.é"), "bin");
    }

    #[test]
    fn import_appends_chunks_in_order() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        import_begin(root, "p1", "m1", "Clip.MP4").unwrap();
        assert_eq!(import_append(root, "p1", "m1", 0, &[1, 2, 3]).unwrap(), 3);
        assert_eq!(import_append(root, "p1", "m1", 3, &[4, 5]).unwrap(), 5);
        let error = import_append(root, "p1", "m1", 3, &[6]).unwrap_err();
        assert_eq!(error.code, ErrorCode::BadOffset);
        let finished = import_finish(root, "p1", "m1").unwrap();
        assert_eq!(
            finished,
            FinishedImport {
                file: "m1.mp4".into(),
                size_bytes: 5
            }
        );
        let folder = root.join("media").join("p1");
        assert_eq!(fs::read(folder.join("m1.mp4")).unwrap(), [1, 2, 3, 4, 5]);
        assert_eq!(names_in(&folder), ["m1.mp4"]);
    }

    #[test]
    fn cancel_removes_the_partial_file() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        import_begin(root, "p1", "m1", "a.mov").unwrap();
        import_append(root, "p1", "m1", 0, &[1]).unwrap();
        import_cancel(root, "p1", "m1").unwrap();
        assert!(names_in(&root.join("media").join("p1")).is_empty());
        assert_eq!(
            import_finish(root, "p1", "m1").unwrap_err().code,
            ErrorCode::NotFound
        );
    }

    #[test]
    fn import_rejects_bad_ids() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert_eq!(
            import_begin(root, "..", "m1", "a.mp4").unwrap_err().code,
            ErrorCode::InvalidId
        );
        assert_eq!(
            import_begin(root, "p1", "m1.x", "a.mp4").unwrap_err().code,
            ErrorCode::InvalidId
        );
        assert_eq!(
            import_append(root, "p1", "../m", 0, &[]).unwrap_err().code,
            ErrorCode::InvalidId
        );
    }

    #[test]
    fn locate_reports_a_deleted_file_as_missing() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        import_begin(root, "p1", "m1", "clip.mp4").unwrap();
        import_append(root, "p1", "m1", 0, &[1, 2, 3]).unwrap();
        let finished = import_finish(root, "p1", "m1").unwrap();
        let storage = stored(&finished.file);
        let found = locate(root, "p1", &storage).unwrap();
        assert!(found.exists);
        assert_eq!(found.size_bytes, 3);
        let path = PathBuf::from(found.path.unwrap());
        assert_eq!(path, root.join("media").join("p1").join("m1.mp4"));

        fs::remove_file(&path).unwrap();
        let missing = locate(root, "p1", &storage).unwrap();
        assert_eq!(
            missing,
            Location {
                exists: false,
                path: None,
                size_bytes: 0
            }
        );

        let outside = tempfile::tempdir().unwrap();
        let file = outside.path().join("recording.mp4");
        fs::write(&file, [9; 7]).unwrap();
        let linked = MediaStorage::Linked {
            path: file.to_str().unwrap().into(),
        };
        assert_eq!(
            locate(root, "p1", &linked).unwrap_err().code,
            ErrorCode::NotGranted
        );
        grant(root, &file).unwrap();
        let granted = locate(root, "p1", &linked).unwrap();
        assert!(granted.exists);
        assert_eq!(granted.size_bytes, 7);
    }

    #[test]
    fn stored_names_cannot_escape_the_project_folder() {
        let dir = tempfile::tempdir().unwrap();
        for file in ["../p2/m1.mp4", "m1", "m1.mp4.part", "..\\x.mp4", ".mp4"] {
            let error = locate(dir.path(), "p1", &stored(file)).unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidId, "{file}");
        }
        let error = locate(dir.path(), "../p", &stored("m1.mp4")).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidId);
    }

    #[test]
    fn read_range_returns_the_requested_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let folder = root.join("media").join("p1");
        fs::create_dir_all(&folder).unwrap();
        let bytes: Vec<u8> = (0..=255).collect();
        fs::write(folder.join("m1.mp4"), &bytes).unwrap();
        let storage = stored("m1.mp4");
        assert_eq!(
            read_range(root, "p1", &storage, 250, 10).unwrap(),
            [250, 251, 252, 253, 254, 255]
        );
        assert_eq!(read_range(root, "p1", &storage, 0, 3).unwrap(), [0, 1, 2]);
        assert_eq!(
            read_range(root, "p1", &storage, 300, 1).unwrap_err().code,
            ErrorCode::BadOffset
        );
    }

    #[test]
    fn read_range_needs_a_grant_for_linked_files() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let file = outside.path().join("secret.txt");
        fs::write(&file, b"secret").unwrap();
        let linked = MediaStorage::Linked {
            path: file.to_str().unwrap().into(),
        };
        let error = read_range(dir.path(), "p1", &linked, 0, 6).unwrap_err();
        assert_eq!(error.code, ErrorCode::NotGranted);
    }

    #[test]
    fn sweep_removes_unreferenced_files_and_parts() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let folder = root.join("media").join("p1");
        fs::create_dir_all(&folder).unwrap();
        for name in ["m1.mp4", "m2.mp4", "m3.mov.part"] {
            fs::write(folder.join(name), [0]).unwrap();
        }
        sweep(root, "p1", &["m1.mp4".to_string()]).unwrap();
        assert_eq!(names_in(&folder), ["m1.mp4"]);
        // A project with no media folder sweeps to nothing.
        sweep(root, "p2", &[]).unwrap();
    }
}
