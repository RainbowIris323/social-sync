//! The command surface the interface calls through Tauri's `invoke`.
//!
//! The storage commands are thin: they find the app-data root, check what the interface sent and
//! call [`crate::storage`]. Every id and path from the interface is treated as untrusted: ids are
//! checked by the storage functions, and the only outside paths ever read are the ones in the
//! grants registry, which only [`media_pick`] adds to.

use crate::fetch::{self, FetchProgress, FetchState, FetchedMedia};
use crate::sources::{FetchFrom, SearchPage, Sources};
use crate::storage::media::{self, FinishedImport, Location, MediaStorage};
use crate::storage::projects::{self, ProjectSummary};
use crate::storage::{ErrorCode, StorageError};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::ipc::{Channel, InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, Runtime, State};

/// Static facts about the running app, shown on the main screen.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    /// The package version from `Cargo.toml`.
    pub version: String,
    /// The operating system the app was built for (`std::env::consts::OS`).
    pub platform: String,
}

/// Returns the app version and the platform it is running on.
#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}

/// The environment variable that makes [`media_pick`] return paths without a dialog, for scripts
/// that drive the built app. It holds a `;`-separated list of absolute paths.
pub const AUTOMATION_PICKS_VAR: &str = "SOCIAL_SYNC_AUTOMATION_PICKS";

/// What the storage commands share: where files live, and the paths left for automated picks.
pub struct StorageState {
    root: PathBuf,
    /// `None` when [`AUTOMATION_PICKS_VAR`] is unset; then picks show the dialog.
    automation_picks: Option<Mutex<VecDeque<PathBuf>>>,
}

impl StorageState {
    /// Creates the state for the app-data root and the value of [`AUTOMATION_PICKS_VAR`], if set.
    pub fn new(root: PathBuf, automation_picks: Option<&str>) -> Self {
        let automation_picks = automation_picks.map(|list| {
            Mutex::new(
                list.split(';')
                    .map(str::trim)
                    .filter(|path| !path.is_empty())
                    .map(PathBuf::from)
                    .collect(),
            )
        });
        Self {
            root,
            automation_picks,
        }
    }

    /// The app-data root.
    fn root(&self) -> &Path {
        &self.root
    }

    /// The next automated pick: `None` when automation is off, `Some(None)` when its list is used up.
    fn next_automation_pick(&self) -> Option<Option<PathBuf>> {
        let picks = self.automation_picks.as_ref()?;
        let mut picks = picks.lock().unwrap_or_else(|e| e.into_inner());
        Some(picks.pop_front())
    }
}

/// Which files [`media_pick`] offers.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PickAccept {
    /// Video files.
    Video,
    /// Image files.
    Image,
    /// Video and image files.
    Visual,
    /// Music files.
    Audio,
}

impl PickAccept {
    /// The dialog filter's name and extensions.
    #[cfg_attr(mobile, allow(dead_code))]
    fn filter(self) -> (&'static str, &'static [&'static str]) {
        const VIDEO: &[&str] = &["mp4", "mov", "m4v", "webm", "mkv"];
        const IMAGE: &[&str] = &["png", "jpg", "jpeg", "webp"];
        const VISUAL: &[&str] = &[
            "mp4", "mov", "m4v", "webm", "mkv", "png", "jpg", "jpeg", "webp",
        ];
        const AUDIO: &[&str] = &["mp3", "m4a", "aac", "wav", "ogg", "opus", "flac"];
        match self {
            Self::Video => ("Videos", VIDEO),
            Self::Image => ("Images", IMAGE),
            Self::Visual => ("Videos and images", VISUAL),
            Self::Audio => ("Music", AUDIO),
        }
    }
}

/// A file picked in place.
#[derive(Debug, Clone, Serialize)]
pub struct PickedFile {
    /// Its absolute path, now in the grants registry.
    pub path: String,
    /// Its file name, for showing.
    pub name: String,
}

/// Turns an error from Tauri itself into a storage error.
fn tauri_failure(action: &str, error: &tauri::Error) -> StorageError {
    StorageError::new(ErrorCode::Io, format!("{action} failed: {error}"))
}

/// Lets the asset protocol serve one file outside the app's folders.
fn allow_asset<R: Runtime>(app: &AppHandle<R>, path: &Path) -> Result<(), StorageError> {
    app.asset_protocol_scope()
        .allow_file(path)
        .map_err(|e| tauri_failure("Opening the file", &e))
}

/// Reads a header that must be present.
fn header<'a>(request: &'a Request<'_>, name: &str) -> Result<&'a str, StorageError> {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| {
            StorageError::new(
                ErrorCode::InvalidId,
                format!("The {name} header is missing."),
            )
        })
}

/// The bytes of a raw request body. Desktop and iOS send them raw; Android's IPC sends a JSON
/// array of numbers, which is accepted too.
fn body_bytes<'a>(request: &'a Request<'_>) -> Result<Cow<'a, [u8]>, StorageError> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(Cow::Borrowed(bytes)),
        InvokeBody::Json(serde_json::Value::Array(items)) => items
            .iter()
            .map(|item| item.as_u64().and_then(|n| u8::try_from(n).ok()))
            .collect::<Option<Vec<u8>>>()
            .map(Cow::Owned)
            .ok_or_else(|| {
                StorageError::new(
                    ErrorCode::InvalidJson,
                    "The data sent is not a list of bytes.",
                )
            }),
        InvokeBody::Json(_) => Err(StorageError::new(
            ErrorCode::InvalidJson,
            "The data sent is not a list of bytes.",
        )),
    }
}

/// Lists every project, newest first; a file that cannot be read is listed with
/// `readable: false`.
#[tauri::command]
pub async fn project_list(
    state: State<'_, StorageState>,
) -> Result<Vec<ProjectSummary>, StorageError> {
    projects::list(state.root())
}

/// Returns a project's JSON text.
#[tauri::command]
pub async fn project_load(
    state: State<'_, StorageState>,
    id: String,
) -> Result<String, StorageError> {
    projects::load(state.root(), &id)
}

/// Saves a project atomically; the text must be a JSON object whose `id` is `id`.
#[tauri::command]
pub async fn project_save(
    state: State<'_, StorageState>,
    id: String,
    json: String,
) -> Result<(), StorageError> {
    projects::save(state.root(), &id, &json)
}

/// Changes only a project's name, atomically.
#[tauri::command]
pub async fn project_rename(
    state: State<'_, StorageState>,
    id: String,
    name: String,
) -> Result<(), StorageError> {
    projects::rename(state.root(), &id, &name)
}

/// Removes a project, its poster and its copied media.
#[tauri::command]
pub async fn project_delete(
    state: State<'_, StorageState>,
    id: String,
) -> Result<(), StorageError> {
    projects::delete(state.root(), &id)
}

/// Saves a project's poster: the project id in the `x-project-id` header, the JPEG as the raw
/// body.
#[tauri::command]
pub async fn project_save_poster(
    state: State<'_, StorageState>,
    request: Request<'_>,
) -> Result<(), StorageError> {
    let id = header(&request, "x-project-id")?;
    projects::save_poster(state.root(), id, &body_bytes(&request)?)
}

/// Asks the person for a file to use in place (desktop only), records its path in the grants
/// registry and lets the asset protocol serve it. Returns `null` when the dialog is cancelled.
///
/// When [`AUTOMATION_PICKS_VAR`] is set, each call returns the next path from it instead of
/// showing a dialog, and `null` once the list is used up.
#[tauri::command]
pub async fn media_pick<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::WebviewWindow<R>,
    state: State<'_, StorageState>,
    accept: PickAccept,
) -> Result<Option<PickedFile>, StorageError> {
    let picked = match state.next_automation_pick() {
        Some(pick) => pick,
        None => show_pick_dialog(&window, accept)?,
    };
    let Some(path) = picked else {
        return Ok(None);
    };
    media::grant(state.root(), &path)?;
    allow_asset(&app, &path)?;
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(Some(PickedFile {
        path: path.to_string_lossy().into_owned(),
        name,
    }))
}

/// Shows the open dialog over the window and waits for the person's choice.
#[cfg(desktop)]
fn show_pick_dialog<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    accept: PickAccept,
) -> Result<Option<PathBuf>, StorageError> {
    use tauri_plugin_dialog::DialogExt;
    let (name, extensions) = accept.filter();
    let picked = window
        .dialog()
        .file()
        .set_parent(window)
        .add_filter(name, extensions)
        .blocking_pick_file();
    picked
        .map(|file| {
            file.into_path().map_err(|e| {
                StorageError::new(ErrorCode::Io, format!("Opening the file failed: {e}"))
            })
        })
        .transpose()
}

/// Phones copy files into the app instead; picking in place is not available there.
#[cfg(mobile)]
fn show_pick_dialog<R: Runtime>(
    _window: &tauri::WebviewWindow<R>,
    _accept: PickAccept,
) -> Result<Option<PathBuf>, StorageError> {
    Err(StorageError::new(
        ErrorCode::Io,
        "Picking a file in place is only available on desktop.",
    ))
}

/// Starts copying a file into the project's media folder as `<mediaId>.<ext>.part`.
#[tauri::command]
pub async fn media_import_begin(
    state: State<'_, StorageState>,
    project_id: String,
    media_id: String,
    file_name: String,
) -> Result<(), StorageError> {
    media::import_begin(state.root(), &project_id, &media_id, &file_name)
}

/// Appends a chunk to a copy: headers `x-project-id`, `x-media-id` and `x-offset`, the bytes as
/// the raw body (a JSON byte array on Android). Returns the new length; `bad-offset` unless the
/// offset equals the current length.
#[tauri::command]
pub async fn media_import_append(
    state: State<'_, StorageState>,
    request: Request<'_>,
) -> Result<u64, StorageError> {
    let project_id = header(&request, "x-project-id")?;
    let media_id = header(&request, "x-media-id")?;
    let offset = header(&request, "x-offset")?.parse::<u64>().map_err(|_| {
        StorageError::new(
            ErrorCode::BadOffset,
            "The x-offset header is not a byte offset.",
        )
    })?;
    media::import_append(
        state.root(),
        project_id,
        media_id,
        offset,
        &body_bytes(&request)?,
    )
}

/// Finishes a copy, returning the stored file name and its size.
#[tauri::command]
pub async fn media_import_finish(
    state: State<'_, StorageState>,
    project_id: String,
    media_id: String,
) -> Result<FinishedImport, StorageError> {
    media::import_finish(state.root(), &project_id, &media_id)
}

/// Cancels a copy, removing its partial file.
#[tauri::command]
pub async fn media_import_cancel(
    state: State<'_, StorageState>,
    project_id: String,
    media_id: String,
) -> Result<(), StorageError> {
    media::import_cancel(state.root(), &project_id, &media_id)
}

/// Reports whether a media file is there, with its path and size. A linked path must be in the
/// grants (`not-granted` otherwise) and is allowed in the asset protocol again, which a restart
/// forgets.
#[tauri::command]
pub async fn media_locate<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, StorageState>,
    project_id: String,
    storage: MediaStorage,
) -> Result<Location, StorageError> {
    let location = media::locate(state.root(), &project_id, &storage)?;
    if let (MediaStorage::Linked { path }, true) = (&storage, location.exists) {
        allow_asset(&app, Path::new(path))?;
    }
    Ok(location)
}

/// Reads up to `length` bytes (at most 4 194 304) of a media file from `offset`, as raw bytes.
/// The IPC read path, used where the asset protocol cannot be relied on.
#[tauri::command]
pub async fn media_read(
    state: State<'_, StorageState>,
    project_id: String,
    storage: MediaStorage,
    offset: u64,
    length: u64,
) -> Result<Response, StorageError> {
    media::read_range(state.root(), &project_id, &storage, offset, length).map(Response::new)
}

/// Removes the project's copied files that are not in `keep`, and every partial copy.
#[tauri::command]
pub async fn media_sweep(
    state: State<'_, StorageState>,
    project_id: String,
    keep: Vec<String>,
) -> Result<(), StorageError> {
    media::sweep(state.root(), &project_id, &keep)
}

/// Searches Openverse and Wikimedia Commons for images: one page of results, `page` counting
/// from 1. A service that could not answer is named in the page's `problems`.
#[tauri::command]
pub async fn image_search(
    sources: State<'_, Sources>,
    query: String,
    page: u32,
) -> Result<SearchPage, StorageError> {
    sources.search(&query, page).await
}

/// Fetches a search result's thumbnail from the image services' hosts, as raw bytes.
#[tauri::command]
pub async fn image_thumbnail(
    sources: State<'_, Sources>,
    url: String,
) -> Result<Response, StorageError> {
    sources.thumbnail(&url).await.map(Response::new)
}

/// The automation origin the core accepted at start, as `http://127.0.0.1:<port>` with nothing
/// after it, or `None` in ordinary use. It lets the link pane take a link to the local stand-in
/// server that a script driving the built app starts; the core still checks every link itself.
#[tauri::command]
pub fn automation_origin(sources: State<'_, Sources>) -> Option<String> {
    origin_of(&sources)
}

/// The automation origin in `sources`' configuration, as [`automation_origin`] reports it.
fn origin_of(sources: &Sources) -> Option<String> {
    sources
        .config()
        .automation_origin
        .as_ref()
        .map(|origin| origin.origin().ascii_serialization())
}

/// Fetches a file from a link, an Openverse result or a Wikimedia Commons file into the project's
/// media folder as `<mediaId>.<ext>` (see [`fetch::run`]), sending progress to `on_progress`.
#[tauri::command]
pub async fn media_fetch(
    state: State<'_, StorageState>,
    sources: State<'_, Sources>,
    fetches: State<'_, FetchState>,
    project_id: String,
    media_id: String,
    from: FetchFrom,
    on_progress: Channel<FetchProgress>,
) -> Result<FetchedMedia, StorageError> {
    // The page may have gone; the fetch goes on and ends as it would.
    let report = |progress: FetchProgress| {
        let _ = on_progress.send(progress);
    };
    fetch::run(
        state.root(),
        &sources,
        &fetches,
        &project_id,
        &media_id,
        &from,
        &report,
    )
    .await
}

/// Cancels a fetch in progress, which then removes its partial file. Cancelling a fetch that is
/// not running is not an error.
#[tauri::command]
pub async fn media_fetch_cancel(
    fetches: State<'_, FetchState>,
    project_id: String,
    media_id: String,
) -> Result<(), StorageError> {
    fetches.cancel(&project_id, &media_id)
}

/// Removes one stored file, `<mediaId>.<ext>`, from the project's media folder. Removing a file
/// that is not there is not an error.
#[tauri::command]
pub async fn media_discard(
    state: State<'_, StorageState>,
    project_id: String,
    file: String,
) -> Result<(), StorageError> {
    media::discard(state.root(), &project_id, &file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::NetConfig;

    #[test]
    fn app_info_reports_package_version() {
        let info = app_info();
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert!(!info.platform.is_empty());
    }

    #[test]
    fn audio_pick_accepts_music_extensions() {
        let accept: PickAccept = serde_json::from_str("\"audio\"").unwrap();
        let (name, extensions) = accept.filter();
        assert_eq!(name, "Music");
        assert_eq!(
            extensions,
            ["mp3", "m4a", "aac", "wav", "ogg", "opus", "flac"]
        );
    }

    #[test]
    fn automation_picks_come_in_order_then_run_out() {
        let state = StorageState::new(PathBuf::from("root"), Some("C:\\a.mp4; ;C:\\b c.mp4"));
        assert_eq!(
            state.next_automation_pick(),
            Some(Some(PathBuf::from("C:\\a.mp4")))
        );
        assert_eq!(
            state.next_automation_pick(),
            Some(Some(PathBuf::from("C:\\b c.mp4")))
        );
        assert_eq!(state.next_automation_pick(), Some(None));
        let manual = StorageState::new(PathBuf::from("root"), None);
        assert_eq!(manual.next_automation_pick(), None);
    }

    #[test]
    fn the_automation_origin_is_reported_only_when_it_was_accepted() {
        let sources = |value: Option<&str>| Sources::new(NetConfig::new(value)).unwrap();
        assert_eq!(
            origin_of(&sources(Some("http://127.0.0.1:8123"))),
            Some("http://127.0.0.1:8123".to_string())
        );
        assert_eq!(origin_of(&sources(None)), None);
        // A value the core did not accept is not reported either.
        assert_eq!(origin_of(&sources(Some("http://localhost:8123"))), None);
        assert_eq!(origin_of(&sources(Some("http://127.0.0.1:8123/x"))), None);
    }
}
