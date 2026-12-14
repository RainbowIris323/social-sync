//! Project files, media files and the grants registry, as plain functions over one root directory.
//!
//! The app passes its app-data directory as the root; tests pass a temporary directory. The layout
//! under the root is:
//!
//! - `projects/<id>.json`: one project document per file;
//! - `posters/<id>.jpg`: the poster image of a project;
//! - `media/<projectId>/<mediaId>.<ext>`: media copied into the app (`.part` while copying);
//! - `grants.json`: the paths of files the person picked in place, which are the only outside
//!   paths the app will read.
//!
//! Every id is checked with [`validate_id`] before it touches the file system.

pub mod media;
pub mod projects;

use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

/// The longest id accepted, in characters.
pub const MAX_ID_LEN: usize = 64;

/// What went wrong, as a stable code the interface can act on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ErrorCode {
    /// The project or file does not exist.
    NotFound,
    /// An id or a stored file name is not 1–64 characters of `[A-Za-z0-9-]`.
    InvalidId,
    /// A project file or the text to save is not the JSON object expected.
    InvalidJson,
    /// A chunk was appended at an offset other than the current end of the partial file.
    BadOffset,
    /// A linked path is not in the grants registry.
    NotGranted,
    /// The disk is full.
    NoSpace,
    /// Any other file-system failure.
    Io,
    /// A link or a fetched file the app will not take: not https, a private address, too many
    /// redirects, not an image or video, or too large.
    Refused,
    /// The site could not be reached, or answered with an error.
    Network,
    /// The site asked the app to slow down.
    Busy,
    /// The person cancelled the fetch.
    Cancelled,
}

/// A storage failure, serialised to the interface as `{ code, message }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StorageError {
    /// The kind of failure.
    pub code: ErrorCode,
    /// A sentence a person can read.
    pub message: String,
    /// For a `busy` site, the seconds it asked the app to wait, when it said; `None` for every
    /// other error. Kept in the core, so the interface still sees only `{ code, message }`.
    #[serde(skip)]
    pub retry_after_seconds: Option<u64>,
}

impl StorageError {
    /// Creates an error with a code and a message.
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            retry_after_seconds: None,
        }
    }

    /// Returns the error with the wait a busy site asked for.
    pub fn with_retry_after(self, seconds: Option<u64>) -> Self {
        Self {
            retry_after_seconds: seconds,
            ..self
        }
    }

    /// Turns an I/O failure into a storage error: a missing file becomes `not-found`, a full disk
    /// becomes `no-space`, anything else `io`.
    ///
    /// `action` says what was being done, for example "Saving the project".
    pub fn io(action: &str, error: &io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::NotFound => Self::new(
                ErrorCode::NotFound,
                format!("{action} failed: the file is missing."),
            ),
            io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => Self::new(
                ErrorCode::NoSpace,
                "Not enough free space to copy this file.",
            ),
            _ => Self::new(ErrorCode::Io, format!("{action} failed: {error}")),
        }
    }
}

impl std::fmt::Display for StorageError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for StorageError {}

/// The result of a storage function.
pub type Result<T> = std::result::Result<T, StorageError>;

/// Checks that an id is 1–64 characters of `[A-Za-z0-9-]`, so it can never name a path outside
/// its folder.
pub fn validate_id(id: &str) -> Result<()> {
    let valid = !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if valid {
        Ok(())
    } else {
        Err(StorageError::new(
            ErrorCode::InvalidId,
            "The id must be 1 to 64 letters, digits or hyphens.",
        ))
    }
}

/// One lock per file being written, so two writes to the same file never interleave while
/// writes to different files (a project save during a long media copy) never wait for each other.
/// An entry lives only while some thread holds or waits for it.
static PATH_LOCKS: Mutex<BTreeMap<PathBuf, Arc<Mutex<()>>>> = Mutex::new(BTreeMap::new());

/// Runs `work` while holding the write lock for `key`, a path naming the file being changed.
///
/// Every writer of a file must use the same key for it. A lock is never held while waiting for
/// another, so locks cannot deadlock.
pub(crate) fn with_path_lock<T>(key: &Path, work: impl FnOnce() -> T) -> T {
    // A poisoned lock only means another writer panicked; the map and files are still whole.
    let lock = PATH_LOCKS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .entry(key.to_path_buf())
        .or_default()
        .clone();
    let result = {
        let _guard = lock.lock().unwrap_or_else(PoisonError::into_inner);
        work()
    };
    let mut locks = PATH_LOCKS.lock().unwrap_or_else(PoisonError::into_inner);
    drop(lock);
    // Clones are only made under the map lock, which is held here, so a count of one means no
    // other thread holds or waits for this entry.
    if locks
        .get(key)
        .is_some_and(|entry| Arc::strong_count(entry) == 1)
    {
        locks.remove(key);
    }
    result
}

/// Writes `bytes` to `<path>.tmp`, syncs it and renames it over `path`. The caller holds the
/// path's lock.
fn replace_file(path: &Path, bytes: &[u8], action: &str) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| StorageError::new(ErrorCode::Io, format!("{action} failed: no folder.")))?;
    fs::create_dir_all(parent).map_err(|e| StorageError::io(action, &e))?;
    let mut tmp_name = path.as_os_str().to_owned();
    tmp_name.push(".tmp");
    let tmp = Path::new(&tmp_name);
    let written = (|| {
        let mut file = fs::File::create(tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(tmp, path)
    })();
    if let Err(error) = written {
        // A leftover temporary file is harmless, but the original failure is what matters.
        let _ = fs::remove_file(tmp);
        return Err(StorageError::io(action, &error));
    }
    Ok(())
}

/// Writes a file atomically: the bytes go to `<path>.tmp`, which is synced to disk and then
/// renamed over `path`, so a crash leaves either the old file or the new one, never half of one.
/// Writes to the same path take turns (see [`with_path_lock`]).
pub(crate) fn write_atomically(path: &Path, bytes: &[u8], action: &str) -> Result<()> {
    with_path_lock(path, || replace_file(path, bytes, action))
}

/// Reads a file, changes it and writes it back atomically, with no other write to the same path
/// in between. `change` gets the current bytes, or `None` when the file does not exist, and
/// returns the new bytes, or `None` to leave the file as it is. Any read failure other than a
/// missing file stops the update before `change` runs.
pub(crate) fn update_atomically(
    path: &Path,
    action: &str,
    change: impl FnOnce(Option<Vec<u8>>) -> Result<Option<Vec<u8>>>,
) -> Result<()> {
    with_path_lock(path, || {
        let current = match fs::read(path) {
            Ok(bytes) => Some(bytes),
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => {
                return Err(StorageError::new(
                    ErrorCode::Io,
                    format!("{action} failed: {error}"),
                ));
            }
        };
        match change(current)? {
            Some(bytes) => replace_file(path, &bytes, action),
            None => Ok(()),
        }
    })
}

/// Removes a file, treating a file that is already gone as removed.
pub(crate) fn remove_if_present(path: &Path, action: &str) -> Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            Err(StorageError::io(action, &error))
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_letters_digits_and_hyphens() {
        assert!(validate_id("p1").is_ok());
        assert!(validate_id("storage-check").is_ok());
        assert!(validate_id(&"a".repeat(64)).is_ok());
        for bad in ["", "../x", "a/b", "a\\b", "a.b", "é", &"a".repeat(65)] {
            assert_eq!(
                validate_id(bad).unwrap_err().code,
                ErrorCode::InvalidId,
                "{bad}"
            );
        }
    }

    #[test]
    fn a_full_disk_becomes_no_space() {
        let error = StorageError::io("Copying", &io::Error::from(io::ErrorKind::StorageFull));
        assert_eq!(error.code, ErrorCode::NoSpace);
        assert_eq!(error.message, "Not enough free space to copy this file.");
    }

    #[test]
    fn errors_serialise_as_code_and_message() {
        let error = StorageError::new(ErrorCode::BadOffset, "m");
        let json = serde_json::to_string(&error).unwrap();
        assert_eq!(json, r#"{"code":"bad-offset","message":"m"}"#);
    }

    #[test]
    fn the_wait_a_busy_site_asked_for_stays_in_the_core() {
        let error = StorageError::new(ErrorCode::Busy, "m");
        assert_eq!(error.retry_after_seconds, None);
        let error = error.with_retry_after(Some(120));
        assert_eq!(error.retry_after_seconds, Some(120));
        let json = serde_json::to_string(&error).unwrap();
        assert_eq!(json, r#"{"code":"busy","message":"m"}"#);
    }
}
