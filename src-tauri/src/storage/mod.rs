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
use std::fs;
use std::io::{self, Write};
use std::path::Path;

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
}

/// A storage failure, serialised to the interface as `{ code, message }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StorageError {
    /// The kind of failure.
    pub code: ErrorCode,
    /// A sentence a person can read.
    pub message: String,
}

impl StorageError {
    /// Creates an error with a code and a message.
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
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

/// Writes a file atomically: the bytes go to `<path>.tmp`, which is synced to disk and then
/// renamed over `path`, so a crash leaves either the old file or the new one, never half of one.
pub(crate) fn write_atomically(path: &Path, bytes: &[u8], action: &str) -> Result<()> {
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
}
