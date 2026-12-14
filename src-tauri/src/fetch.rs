//! A fetch into a project's media folder.
//!
//! A file from a link, an Openverse result or a Wikimedia Commons file lands in
//! `media/<projectId>/` through the same `.part` then rename path a copied file uses
//! ([`media::import_begin`] and the steps after it), named `<mediaId>.<ext>` with the extension of
//! the kind its first bytes show. A fetch that fails or is cancelled removes its partial file
//! before it returns, so nothing it refused stays in the project's folder.

use crate::net::download::{Accept, Cancel, Limits, Sink, download};
use crate::net::sniff::FileKind;
use crate::net::{FETCH_USER_AGENT, NetConfig};
use crate::sources::{FetchFrom, Sources, is_hidden, is_wikimedia_link};
use crate::storage::media::{self, FinishedImport};
use crate::storage::{ErrorCode, Result, StorageError, validate_id};
use reqwest::Url;
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

/// The longest name kept from a link, in characters; a longer one becomes `fetched.<ext>`.
pub const MAX_NAME_CHARS: usize = 120;

/// How many bytes a fetch holds before it appends them to the partial file (1 MiB).
pub const APPEND_BYTES: usize = 1_048_576;

/// The shortest time between two progress reports.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

const NOT_A_LINK: &str = "This is not a link the app can read.";
const ALREADY_FETCHING: &str = "This file is already being fetched.";
const CANCELLED: &str = "The fetch was cancelled.";

/// The `cancelled` error, in the words the download uses.
fn cancelled() -> StorageError {
    StorageError::new(ErrorCode::Cancelled, CANCELLED)
}

/// A file fetched into a project's media folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchedMedia {
    /// The stored file name, `<mediaId>.<ext>`.
    pub file: String,
    /// A name to show for it, from the link or the Commons title. Never used as a path.
    pub name: String,
    /// `image` or `video`, from the file's first bytes.
    pub kind: &'static str,
    /// The file size in bytes.
    pub size_bytes: u64,
}

/// How far a fetch has got.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchProgress {
    /// The bytes received so far.
    pub received: u64,
    /// The file's length, when the site said.
    pub total: Option<u64>,
}

/// The fetches in progress, so one can be cancelled and the same file is never fetched twice at
/// once. One is shared by every command.
#[derive(Default)]
pub struct FetchState {
    /// The cancel switch of each fetch in progress, by project id and media id.
    running: Mutex<HashMap<(String, String), Cancel>>,
    /// The client for links and Openverse files, made on first use.
    client: OnceLock<reqwest::Client>,
}

impl FetchState {
    /// Cancels the fetch of a media id, which then stops and removes its partial file. Cancelling
    /// a fetch that is not running is not an error; an id that is not valid is `invalid-id`.
    pub fn cancel(&self, project_id: &str, media_id: &str) -> Result<()> {
        validate_id(project_id)?;
        validate_id(media_id)?;
        let key = (project_id.to_string(), media_id.to_string());
        if let Some(cancel) = self.lock().get(&key) {
            cancel.cancel();
        }
        Ok(())
    }

    /// The map of fetches in progress. A poisoned lock only means a fetch panicked while holding
    /// it; the map is still whole.
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<(String, String), Cancel>> {
        self.running.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Records a fetch of a media id as running, or refuses it when one already is. The entry is
    /// removed when the returned guard is dropped.
    fn start(&self, project_id: &str, media_id: &str) -> Result<Running<'_>> {
        let key = (project_id.to_string(), media_id.to_string());
        let mut running = self.lock();
        if running.contains_key(&key) {
            return Err(StorageError::new(ErrorCode::Refused, ALREADY_FETCHING));
        }
        let cancel = Cancel::new();
        running.insert(key.clone(), cancel.clone());
        Ok(Running {
            state: self,
            key,
            cancel,
        })
    }

    /// The client that fetches links and Openverse files, with the short user agent. It is made
    /// once, from the configuration of the first fetch; the app has only one.
    fn client(&self, config: &NetConfig) -> Result<&reqwest::Client> {
        if let Some(client) = self.client.get() {
            return Ok(client);
        }
        let client = config.client(FETCH_USER_AGENT)?;
        Ok(self.client.get_or_init(|| client))
    }
}

/// A fetch's entry in [`FetchState`], removed when this is dropped, however the fetch ends.
struct Running<'a> {
    state: &'a FetchState,
    key: (String, String),
    cancel: Cancel,
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.state.lock().remove(&self.key);
    }
}

/// Writes a download into a project's media folder as a partial copy. The bytes are held until at
/// least [`APPEND_BYTES`] have arrived, then appended in one go, and the rest is appended when the
/// copy is finished: each append locks, opens and closes the file, which a network chunk of a few
/// kilobytes does not merit. A copy that was begun and not finished is removed when this is
/// dropped, with whatever it held: after a failure, a cancel, or a fetch that was itself dropped.
struct MediaSink<'a> {
    root: &'a Path,
    project_id: &'a str,
    media_id: &'a str,
    begun: bool,
    finished: bool,
    /// The bytes appended to the partial file so far.
    written: u64,
    /// The bytes received and not yet appended.
    buffer: Vec<u8>,
    /// How many appends were made, for the tests.
    appends: usize,
}

impl<'a> MediaSink<'a> {
    fn new(root: &'a Path, project_id: &'a str, media_id: &'a str) -> Self {
        Self {
            root,
            project_id,
            media_id,
            begun: false,
            finished: false,
            written: 0,
            buffer: Vec::new(),
            appends: 0,
        }
    }

    /// Appends the bytes held, if any, to the partial copy.
    fn flush(&mut self) -> Result<()> {
        if self.buffer.is_empty() {
            return Ok(());
        }
        self.written = media::import_append(
            self.root,
            self.project_id,
            self.media_id,
            self.written,
            &self.buffer,
        )?;
        self.appends += 1;
        self.buffer.clear();
        Ok(())
    }

    /// Appends the bytes still held and renames the partial copy to `<mediaId>.<ext>`.
    fn finish(&mut self) -> Result<FinishedImport> {
        self.flush()?;
        let finished = media::import_finish(self.root, self.project_id, self.media_id)?;
        self.finished = true;
        Ok(finished)
    }
}

impl Sink for MediaSink<'_> {
    fn begin(&mut self, kind: FileKind) -> Result<()> {
        // Marked first, so even a begin that fails half-way is cleaned up.
        self.begun = true;
        let file_name = format!("{}.{}", self.media_id, kind.extension());
        media::import_begin(self.root, self.project_id, self.media_id, &file_name)
    }

    fn write(&mut self, bytes: &[u8]) -> Result<()> {
        self.buffer.extend_from_slice(bytes);
        if self.buffer.len() >= APPEND_BYTES {
            self.flush()?;
        }
        Ok(())
    }
}

impl Drop for MediaSink<'_> {
    fn drop(&mut self) {
        if self.begun && !self.finished {
            // The error being returned is what matters; a leftover partial file is swept later.
            let _ = media::import_cancel(self.root, self.project_id, self.media_id);
        }
    }
}

/// Passes progress on at most once per [`PROGRESS_INTERVAL`], and keeps the declared length for
/// the last report.
struct Throttle<'a> {
    report: &'a (dyn Fn(FetchProgress) + Send + Sync),
    /// When progress was last passed on, and the declared length.
    seen: Mutex<(Option<Instant>, Option<u64>)>,
}

impl Throttle<'_> {
    fn offer(&self, received: u64, total: Option<u64>) {
        let now = Instant::now();
        let due = {
            let mut seen = self.seen.lock().unwrap_or_else(PoisonError::into_inner);
            seen.1 = total;
            let due = seen
                .0
                .is_none_or(|last| now.duration_since(last) >= PROGRESS_INTERVAL);
            if due {
                seen.0 = Some(now);
            }
            due
        };
        if due {
            (self.report)(FetchProgress { received, total });
        }
    }

    fn total(&self) -> Option<u64> {
        self.seen.lock().unwrap_or_else(PoisonError::into_inner).1
    }
}

/// Fetches a file into `media/<projectId>/` as `<mediaId>.<ext>`.
///
/// Both ids are checked before anything is asked. A link takes a video or an image, an Openverse
/// result an image only, both fetched with [`FETCH_USER_AGENT`] unless they are on
/// `commons.wikimedia.org` or Wikimedia's file hosts; a Commons file's link is asked for first. A
/// file on Wikimedia's hosts is fetched with Wikimedia's client and within its limits. `progress`
/// hears how far the fetch has got at most ten times a second, and once more at the end with
/// every byte (bytes received, before they are written). A second
/// fetch of the same media id while one runs is `refused`; [`FetchState::cancel`] stops one at
/// any point before its file is finished. A fetch that fails or is cancelled leaves no file.
pub async fn run(
    root: &Path,
    sources: &Sources,
    state: &FetchState,
    project_id: &str,
    media_id: &str,
    from: &FetchFrom,
    progress: &(dyn Fn(FetchProgress) + Send + Sync),
) -> Result<FetchedMedia> {
    validate_id(project_id)?;
    validate_id(media_id)?;
    let running = state.start(project_id, media_id)?;
    let cancel = &running.cancel;
    let sink = MediaSink::new(root, project_id, media_id);
    let work = fetch_into(sink, sources, state, from, progress, cancel);
    // Also stops the fetch while Commons is asked for the file's link, which does not watch the
    // switch. Dropping the work drops its sink, which removes the partial file.
    tokio::select! {
        biased;
        () = cancel.cancelled() => Err(cancelled()),
        fetched = work => fetched,
    }
}

/// Which way a fetch's file is fetched.
#[derive(Debug, PartialEq, Eq)]
enum Via<'a> {
    /// A Commons title, whose file's link is asked for first, then fetched as an image from
    /// Wikimedia.
    Commons(&'a str),
    /// A link on `commons.wikimedia.org` or Wikimedia's file hosts, fetched with Wikimedia's
    /// client and within its limits.
    Wikimedia(Url, Accept),
    /// A link to any other site, fetched with the client that sends [`FETCH_USER_AGENT`].
    Elsewhere(Url, Accept),
}

/// Decides how a fetch's file is fetched. A link takes a video or an image and an Openverse file
/// an image only; either goes through Wikimedia when [`is_wikimedia_link`] holds for it (a link
/// on `commons.wikimedia.org` or on Wikimedia's file hosts), since Openverse lists many Commons
/// files and a `Special:FilePath` link is a common direct link. A link that does not parse is
/// `refused`.
fn route(from: &FetchFrom) -> Result<Via<'_>> {
    let (url, accept) = match from {
        FetchFrom::Commons { title } => return Ok(Via::Commons(title)),
        FetchFrom::Link { url } => (url, Accept::Visual),
        FetchFrom::Openverse { url } => (url, Accept::Image),
    };
    let url = Url::parse(url).map_err(|_| StorageError::new(ErrorCode::Refused, NOT_A_LINK))?;
    Ok(if is_wikimedia_link(&url) {
        Via::Wikimedia(url, accept)
    } else {
        Via::Elsewhere(url, accept)
    })
}

/// The body of [`run`], once the ids are checked and the fetch is recorded as running.
async fn fetch_into(
    mut sink: MediaSink<'_>,
    sources: &Sources,
    state: &FetchState,
    from: &FetchFrom,
    progress: &(dyn Fn(FetchProgress) + Send + Sync),
    cancel: &Cancel,
) -> Result<FetchedMedia> {
    let throttle = Throttle {
        report: progress,
        seen: Mutex::new((None, None)),
    };
    let report = |received: u64, total: Option<u64>| throttle.offer(received, total);
    let downloaded = match route(from)? {
        Via::Elsewhere(url, accept) => {
            let config = sources.config();
            let client = state.client(config)?;
            download(
                client,
                config,
                &url,
                accept,
                Limits::default(),
                &mut sink,
                &report,
                cancel,
            )
            .await?
        }
        Via::Wikimedia(url, accept) => {
            sources
                .download_wikimedia(&url, accept, &mut sink, &report, cancel)
                .await?
        }
        Via::Commons(title) => {
            let url = sources.commons_file_url(title).await?;
            sources
                .download_wikimedia(&url, Accept::Image, &mut sink, &report, cancel)
                .await?
        }
    };
    // A cancel from another thread may land after the last bytes and before the rename; it still
    // wins. Once the file is finished, a cancel is too late.
    if cancel.is_cancelled() {
        return Err(cancelled());
    }
    let finished = sink.finish()?;
    progress(FetchProgress {
        received: downloaded.bytes,
        total: throttle.total(),
    });
    Ok(FetchedMedia {
        file: finished.file,
        name: display_name(from, downloaded.kind),
        kind: if downloaded.kind.is_image() {
            "image"
        } else {
            "video"
        },
        size_bytes: finished.size_bytes,
    })
}

/// A name to show for a fetched file. For a link or an Openverse file, the last part of the
/// link's path, percent-decoded, without its query; for a Commons file, its title without `File:`.
/// Path separators, control characters and bidirectional and zero-width characters are left out.
/// When nothing is left, or a link's name is
/// longer than [`MAX_NAME_CHARS`] characters, the name is `fetched.<ext>`; a name without an
/// extension gets the kind's. The name is for showing only, never a path.
pub fn display_name(from: &FetchFrom, kind: FileKind) -> String {
    let extension = kind.extension();
    let name = match from {
        FetchFrom::Link { url } | FetchFrom::Openverse { url } => Url::parse(url)
            .ok()
            .and_then(|url| {
                url.path_segments()
                    .and_then(|mut segments| segments.next_back().map(percent_decode))
            })
            .map(|name| clean(&name))
            .filter(|name| name.chars().count() <= MAX_NAME_CHARS),
        FetchFrom::Commons { title } => Some(clean(title.strip_prefix("File:").unwrap_or(title))),
    };
    match name {
        Some(name) if !name.is_empty() => {
            let has_extension = name
                .rsplit_once('.')
                .is_some_and(|(stem, extension)| !stem.is_empty() && !extension.is_empty());
            if has_extension {
                name
            } else {
                format!("{name}.{extension}")
            }
        }
        _ => format!("fetched.{extension}"),
    }
}

/// Decodes `%XX` escapes, replacing bytes that are not UTF-8. A `%` not followed by two hex digits
/// is kept as it is.
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let digit = |at: usize| bytes.get(at).and_then(|&b| char::from(b).to_digit(16));
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match (bytes[index], digit(index + 1), digit(index + 2)) {
            (b'%', Some(high), Some(low)) => {
                // Two hex digits make at most 255.
                decoded.push((high * 16 + low) as u8);
                index += 3;
            }
            (byte, _, _) => {
                decoded.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

/// A name without path separators, control characters or the characters catalogue text hides
/// (see [`is_hidden`]), trimmed.
fn clean(name: &str) -> String {
    let kept: String = name
        .chars()
        .filter(|&c| !c.is_control() && !is_hidden(c) && c != '/' && c != '\\')
        .collect();
    kept.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::testing::{Body, Route, Server, file, start, start_with, status, streamed};
    use crate::net::{API_USER_AGENT, FETCH_USER_AGENT, NetConfig};
    use crate::storage::ErrorCode;
    use std::fs;
    use std::path::Path;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    const NOT_A_LINK: &str = "This is not a link the app can read.";

    fn png(len: usize) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        bytes.resize(len, 7);
        bytes
    }

    fn mp4(len: usize) -> Vec<u8> {
        let mut bytes = b"\0\0\0\x20ftypisom\0\0\x02\0".to_vec();
        bytes.resize(len, 7);
        bytes
    }

    fn jpeg(len: usize) -> Vec<u8> {
        let mut bytes = b"\xff\xd8\xff\xe0\0\x10JFIF\0".to_vec();
        bytes.resize(len, 7);
        bytes
    }

    fn sources(server: &Server) -> Sources {
        let mut config = NetConfig::new(Some(server.origin.as_str()));
        config.stall_timeout = Duration::from_secs(2);
        Sources::new(config).unwrap()
    }

    fn link(server: &Server, path: &str) -> FetchFrom {
        FetchFrom::Link {
            url: server.origin.join(path).unwrap().to_string(),
        }
    }

    /// The names in a folder, sorted; none when it does not exist.
    fn names_in(folder: &Path) -> Vec<String> {
        let Ok(entries) = fs::read_dir(folder) else {
            return Vec::new();
        };
        let mut names: Vec<_> = entries
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    /// What one run did.
    struct Ran {
        result: Result<FetchedMedia>,
        progress: Vec<FetchProgress>,
    }

    async fn fetch(
        root: &Path,
        sources: &Sources,
        state: &FetchState,
        media_id: &str,
        from: &FetchFrom,
    ) -> Ran {
        let progress = Mutex::new(Vec::new());
        let report = |sent: FetchProgress| progress.lock().unwrap().push(sent);
        let result = run(root, sources, state, "p1", media_id, from, &report).await;
        Ran {
            result,
            progress: progress.into_inner().unwrap(),
        }
    }

    fn assert_refused(error: &StorageError, message: &str) {
        assert_eq!(error.code, ErrorCode::Refused, "{}", error.message);
        assert_eq!(error.message, message);
    }

    fn is_running(state: &FetchState) -> bool {
        !state.running.lock().unwrap().is_empty()
    }

    #[test]
    fn display_name_comes_from_the_link_or_the_title() {
        let named = |url: &str, kind| {
            display_name(
                &FetchFrom::Link {
                    url: url.to_string(),
                },
                kind,
            )
        };
        assert_eq!(
            named("https://example.com/clips/My%20clip.mp4?x=1", FileKind::Mp4),
            "My clip.mp4"
        );
        assert_eq!(named("https://example.com/", FileKind::Png), "fetched.png");
        assert_eq!(
            named("https://example.com/download", FileKind::Jpeg),
            "download.jpg"
        );
        let commons = FetchFrom::Commons {
            title: "File:Lake Tenaya in Yosemite NP.jpg".to_string(),
        };
        assert_eq!(
            display_name(&commons, FileKind::Jpeg),
            "Lake Tenaya in Yosemite NP.jpg"
        );
        let openverse = FetchFrom::Openverse {
            url: "https://live.staticflickr.com/4459/37504444722_f8220066f5_b.jpg".to_string(),
        };
        assert_eq!(
            display_name(&openverse, FileKind::Jpeg),
            "37504444722_f8220066f5_b.jpg"
        );
        // A decoded separator or control character never reaches the name.
        assert_eq!(
            named("https://example.com/a%2Fb%5Cc%0A.png", FileKind::Png),
            "abc.png"
        );
        assert_eq!(
            named("https://example.com/%2F", FileKind::Png),
            "fetched.png"
        );
        // Bytes that are not UTF-8 are replaced, not refused.
        assert_eq!(
            named("https://example.com/caf%E9.webp", FileKind::Webp),
            "caf\u{fffd}.webp"
        );
        // A name over 120 characters is not kept; one of 120 is.
        let long = format!("https://example.com/{}.png", "a".repeat(117));
        assert_eq!(named(&long, FileKind::Png), "fetched.png");
        let longest = format!("https://example.com/{}.png", "a".repeat(116));
        assert_eq!(named(&longest, FileKind::Png).chars().count(), 120);
    }

    #[test]
    fn files_on_wikimedias_hosts_go_through_wikimedia() {
        let link = |url: &str| FetchFrom::Link {
            url: url.to_string(),
        };
        let openverse = |url: &str| FetchFrom::Openverse {
            url: url.to_string(),
        };
        let parsed = |url: &str| Url::parse(url).unwrap();
        for url in [
            "https://upload.wikimedia.org/wikipedia/commons/a/a5/Lake.jpg",
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a5/Lake.jpg/330px-Lake.jpg",
            // A common "direct" link, which redirects to upload.wikimedia.org.
            "https://commons.wikimedia.org/wiki/Special:FilePath/Lake.jpg",
        ] {
            assert_eq!(
                route(&link(url)).unwrap(),
                Via::Wikimedia(parsed(url), Accept::Visual),
                "{url}"
            );
            assert_eq!(
                route(&openverse(url)).unwrap(),
                Via::Wikimedia(parsed(url), Accept::Image),
                "{url}"
            );
        }
        for url in [
            "https://upload.wikimedia.org:8443/wikipedia/commons/a/a5/Lake.jpg",
            "http://upload.wikimedia.org/wikipedia/commons/a/a5/Lake.jpg",
            "https://upload.wikimedia.org.example.com/Lake.jpg",
            "https://commons.wikimedia.org.example.com/wiki/Special:FilePath/Lake.jpg",
            "https://commons.wikimedia.org:8443/wiki/Special:FilePath/Lake.jpg",
            "http://commons.wikimedia.org/wiki/Special:FilePath/Lake.jpg",
            "https://user:pw@commons.wikimedia.org/wiki/Special:FilePath/Lake.jpg",
            "https://live.staticflickr.com/4459/37504444722_f8220066f5_b.jpg",
        ] {
            assert_eq!(
                route(&link(url)).unwrap(),
                Via::Elsewhere(parsed(url), Accept::Visual),
                "{url}"
            );
            assert_eq!(
                route(&openverse(url)).unwrap(),
                Via::Elsewhere(parsed(url), Accept::Image),
                "{url}"
            );
        }
        let commons = FetchFrom::Commons {
            title: "File:Lake.jpg".to_string(),
        };
        assert_eq!(route(&commons).unwrap(), Via::Commons("File:Lake.jpg"));
        assert_refused(&route(&link("not a link")).unwrap_err(), NOT_A_LINK);
    }

    #[tokio::test]
    async fn a_fetched_name_hides_no_reordering_characters() {
        let server = start(vec![file("/files/%E2%80%AEgnp.exe", "image/png", png(300))]).await;
        let root = tempfile::tempdir().unwrap();
        let ran = fetch(
            root.path(),
            &sources(&server),
            &FetchState::default(),
            "m1",
            &link(&server, "/files/%E2%80%AEgnp.exe"),
        )
        .await;
        let fetched = ran.result.unwrap();
        assert_eq!(fetched.name, "gnp.exe");
        assert!(!fetched.name.contains('\u{202e}'));
        assert_eq!(fetched.file, "m1.png");
        // Zero-width and isolate characters are left out too.
        assert_eq!(
            display_name(
                &FetchFrom::Link {
                    url: "https://example.com/a%E2%80%8Bb%E2%81%A6c%EF%BB%BF.png".to_string()
                },
                FileKind::Png
            ),
            "abc.png"
        );
    }

    #[tokio::test]
    async fn run_stores_a_fetched_image() {
        let server = start(vec![file("/files/card.png", "image/png", png(3000))]).await;
        let root = tempfile::tempdir().unwrap();
        let state = FetchState::default();
        let ran = fetch(
            root.path(),
            &sources(&server),
            &state,
            "m1",
            &link(&server, "/files/card.png"),
        )
        .await;
        assert_eq!(
            ran.result.unwrap(),
            FetchedMedia {
                file: "m1.png".to_string(),
                name: "card.png".to_string(),
                kind: "image",
                size_bytes: 3000,
            }
        );
        let folder = root.path().join("media").join("p1");
        assert_eq!(names_in(&folder), ["m1.png"]);
        assert_eq!(fs::read(folder.join("m1.png")).unwrap(), png(3000));
        assert_eq!(
            ran.progress.last(),
            Some(&FetchProgress {
                received: 3000,
                total: Some(3000)
            })
        );
        assert!(!is_running(&state));
        // A link is fetched with the short user agent.
        let request = server.requests_for("/files/card.png").pop().unwrap();
        let user_agent = format!("\r\nuser-agent: {FETCH_USER_AGENT}\r\n").to_ascii_lowercase();
        assert!(
            request.to_ascii_lowercase().contains(&user_agent),
            "{request}"
        );
    }

    #[tokio::test]
    async fn run_stores_a_fetched_video() {
        let server = start(vec![file("/files/clip.mp4", "video/mp4", mp4(5000))]).await;
        let root = tempfile::tempdir().unwrap();
        let ran = fetch(
            root.path(),
            &sources(&server),
            &FetchState::default(),
            "m1",
            &link(&server, "/files/clip.mp4"),
        )
        .await;
        let fetched = ran.result.unwrap();
        assert_eq!(fetched.kind, "video");
        assert_eq!(fetched.file, "m1.mp4");
        assert_eq!(fetched.name, "clip.mp4");
        let folder = root.path().join("media").join("p1");
        assert_eq!(fs::read(folder.join("m1.mp4")).unwrap(), mp4(5000));
    }

    #[tokio::test]
    async fn run_leaves_nothing_behind_when_refused() {
        let page = b"<!DOCTYPE html><html><body>A gallery page</body></html>".to_vec();
        let server = start(vec![
            file("/files/page.html", "text/html", page),
            // A body that ends short of the length it declared, after the import began.
            Route {
                path: "/files/cut.png",
                status: 200,
                headers: vec![("Content-Length", "1000".to_string())],
                body: Body::Pieces(vec![png(100)], Duration::ZERO),
            },
        ])
        .await;
        let root = tempfile::tempdir().unwrap();
        let sources = sources(&server);
        let state = FetchState::default();
        let ran = fetch(
            root.path(),
            &sources,
            &state,
            "m1",
            &link(&server, "/files/page.html"),
        )
        .await;
        assert_refused(
            &ran.result.unwrap_err(),
            "This link is a web page or another kind of file, not a video or image. Download the file yourself, then use From file.",
        );
        let folder = root.path().join("media").join("p1");
        assert!(names_in(&folder).is_empty());
        assert!(!is_running(&state));

        let ran = fetch(
            root.path(),
            &sources,
            &state,
            "m2",
            &link(&server, "/files/cut.png"),
        )
        .await;
        assert_eq!(ran.result.unwrap_err().code, ErrorCode::Network);
        assert!(names_in(&folder).is_empty(), "{:?}", names_in(&folder));
        assert!(!is_running(&state));
    }

    #[tokio::test]
    async fn run_leaves_nothing_behind_when_cancelled() {
        let server = start(vec![streamed("/files/slow.png", Body::Hang(png(100)))]).await;
        let root = tempfile::tempdir().unwrap();
        let sources = sources(&server);
        let state = FetchState::default();
        let folder = root.path().join("media").join("p1");
        let from = link(&server, "/files/slow.png");
        let started = Instant::now();
        let (ran, ()) = tokio::join!(fetch(root.path(), &sources, &state, "m1", &from), async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            // The partial file is there while the fetch runs.
            assert_eq!(names_in(&folder), ["m1.png.part"]);
            state.cancel("p1", "m1").unwrap();
        });
        let error = ran.result.unwrap_err();
        assert_eq!(error.code, ErrorCode::Cancelled);
        assert!(started.elapsed() < Duration::from_secs(1));
        assert!(names_in(&folder).is_empty(), "{:?}", names_in(&folder));
        assert!(!is_running(&state));
        // Cancelling a fetch that is not running is not an error; a bad id is.
        state.cancel("p1", "m1").unwrap();
        assert_eq!(
            state.cancel("../p", "m1").unwrap_err().code,
            ErrorCode::InvalidId
        );
    }

    #[test]
    fn the_sink_writes_many_small_chunks_in_few_appends() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("media").join("p1");
        let body = png(3 * 1_048_576 + 5000);
        let mut sink = MediaSink::new(root.path(), "p1", "m1");
        sink.begin(FileKind::Png).unwrap();
        for chunk in body.chunks(1000) {
            sink.write(chunk).unwrap();
        }
        // An append each time a mebibyte is held.
        assert_eq!(sink.appends, 3);
        let finished = sink.finish().unwrap();
        // And one for the rest.
        assert_eq!(sink.appends, 4);
        assert_eq!(finished.size_bytes, body.len() as u64);
        assert_eq!(names_in(&folder), ["m1.png"]);
        assert_eq!(fs::read(folder.join("m1.png")).unwrap(), body);
    }

    #[tokio::test]
    async fn a_body_over_the_cap_is_refused_without_its_excess_written() {
        let pieces = png(3000).chunks(100).map(<[u8]>::to_vec).collect();
        let server = start(vec![streamed(
            "/files/big.png",
            Body::Pieces(pieces, Duration::from_millis(1)),
        )])
        .await;
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("media").join("p1");
        let sources = sources(&server);
        let config = sources.config();
        let client = config.client(FETCH_USER_AGENT).unwrap();
        let url = server.origin.join("/files/big.png").unwrap();
        let limits = Limits {
            image_bytes: 1024,
            video_bytes: 4096,
        };
        let mut sink = MediaSink::new(root.path(), "p1", "m1");
        let error = download(
            &client,
            config,
            &url,
            Accept::Visual,
            limits,
            &mut sink,
            &|_, _| {},
            &Cancel::new(),
        )
        .await
        .unwrap_err();
        assert_refused(&error, "This image is larger than 40 MB.");
        // Refused at the byte that went over, as before: the sink never held more than the cap.
        assert!(sink.written + sink.buffer.len() as u64 <= 1024);
        drop(sink);
        assert!(names_in(&folder).is_empty(), "{:?}", names_in(&folder));
    }

    #[tokio::test]
    async fn run_leaves_nothing_behind_when_cancelled_after_bytes_were_written() {
        let server = start(vec![streamed("/files/big.png", Body::Hang(png(1_500_000)))]).await;
        let root = tempfile::tempdir().unwrap();
        let sources = sources(&server);
        let state = FetchState::default();
        let folder = root.path().join("media").join("p1");
        let from = link(&server, "/files/big.png");
        let part = folder.join("m1.png.part");
        let (ran, ()) = tokio::join!(fetch(root.path(), &sources, &state, "m1", &from), async {
            // Wait for the first mebibyte to reach the partial file.
            let waited = Instant::now();
            while fs::metadata(&part).map_or(0, |m| m.len()) < 1_048_576 {
                assert!(waited.elapsed() < Duration::from_secs(5), "nothing written");
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            state.cancel("p1", "m1").unwrap();
        });
        assert_eq!(ran.result.unwrap_err().code, ErrorCode::Cancelled);
        assert!(names_in(&folder).is_empty(), "{:?}", names_in(&folder));
        assert!(!is_running(&state));
    }

    #[tokio::test]
    async fn run_stops_while_asking_commons_when_cancelled() {
        // The API answers nothing at all, so only the cancel can end the fetch in time.
        let server = start(vec![streamed("/commons/w/api.php", Body::Hang(Vec::new()))]).await;
        let root = tempfile::tempdir().unwrap();
        let sources = sources(&server);
        let state = FetchState::default();
        let from = FetchFrom::Commons {
            title: "File:Lake.jpg".to_string(),
        };
        let started = Instant::now();
        let (ran, ()) = tokio::join!(fetch(root.path(), &sources, &state, "m1", &from), async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            state.cancel("p1", "m1").unwrap();
        });
        assert_eq!(ran.result.unwrap_err().code, ErrorCode::Cancelled);
        assert!(started.elapsed() < Duration::from_secs(1));
        assert!(!is_running(&state));
    }

    #[tokio::test]
    async fn run_checks_ids_before_asking_anything() {
        let server = start(vec![file("/files/card.png", "image/png", png(300))]).await;
        let root = tempfile::tempdir().unwrap();
        let sources = sources(&server);
        let state = FetchState::default();
        let from = link(&server, "/files/card.png");
        let ignore = |_: FetchProgress| {};
        for (project, media) in [("../x", "m1"), ("p1", "m1.png"), ("", "m1"), ("p1", "")] {
            let error = run(
                root.path(),
                &sources,
                &state,
                project,
                media,
                &from,
                &ignore,
            )
            .await
            .unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidId, "{project} {media}");
        }
        assert!(server.log.lock().unwrap().is_empty());
        assert!(names_in(root.path()).is_empty());
    }

    #[tokio::test]
    async fn run_refuses_a_link_it_cannot_read() {
        let server = start(Vec::new()).await;
        let root = tempfile::tempdir().unwrap();
        let sources = sources(&server);
        let state = FetchState::default();
        for from in [
            FetchFrom::Link {
                url: "not a link".to_string(),
            },
            FetchFrom::Openverse {
                url: "https://".to_string(),
            },
        ] {
            let ran = fetch(root.path(), &sources, &state, "m1", &from).await;
            assert_refused(&ran.result.unwrap_err(), NOT_A_LINK);
        }
        // A link that is not https goes through the same checks as any other.
        let ran = fetch(
            root.path(),
            &sources,
            &state,
            "m1",
            &FetchFrom::Link {
                url: "http://example.com/a.png".to_string(),
            },
        )
        .await;
        assert_refused(
            &ran.result.unwrap_err(),
            "Only links that start with https:// can be fetched.",
        );
        assert!(server.log.lock().unwrap().is_empty());
        assert!(!is_running(&state));
    }

    #[tokio::test]
    async fn an_openverse_pick_must_be_an_image() {
        let server = start(vec![
            file("/files/clip.mp4", "video/mp4", mp4(500)),
            file("/files/photo.jpg", "image/jpeg", jpeg(500)),
        ])
        .await;
        let root = tempfile::tempdir().unwrap();
        let sources = sources(&server);
        let state = FetchState::default();
        let openverse = |path: &str| FetchFrom::Openverse {
            url: server.origin.join(path).unwrap().to_string(),
        };
        let ran = fetch(
            root.path(),
            &sources,
            &state,
            "m1",
            &openverse("/files/clip.mp4"),
        )
        .await;
        assert_refused(
            &ran.result.unwrap_err(),
            "This link is a video, not an image.",
        );
        let ran = fetch(
            root.path(),
            &sources,
            &state,
            "m1",
            &openverse("/files/photo.jpg"),
        )
        .await;
        let fetched = ran.result.unwrap();
        assert_eq!((fetched.file.as_str(), fetched.kind), ("m1.jpg", "image"));
        assert_eq!(fetched.name, "photo.jpg");
        // Openverse's files live on other sites, so they get the short user agent.
        let request = server.requests_for("/files/photo.jpg").pop().unwrap();
        assert!(!request.contains("github.com"), "{request}");
    }

    /// A Commons API answer that gives `file` as the file's link.
    fn commons_answer(file: &str) -> Vec<u8> {
        format!(
            r#"{{"query": {{"pages": [{{"title": "File:Lake.jpg", "imageinfo": [{{"thumburl": "{file}"}}]}}]}}}}"#
        )
        .into_bytes()
    }

    #[tokio::test]
    async fn run_resolves_a_commons_title_first() {
        let server = start_with(|origin| {
            let lake = origin.join("/commons/files/lake.jpg").unwrap();
            vec![
                file(
                    "/commons/w/api.php",
                    "application/json",
                    commons_answer(lake.as_str()),
                ),
                file("/commons/files/lake.jpg", "image/jpeg", jpeg(800)),
            ]
        })
        .await;
        let root = tempfile::tempdir().unwrap();
        let from = FetchFrom::Commons {
            title: "File:Lake.jpg".to_string(),
        };
        let ran = fetch(
            root.path(),
            &sources(&server),
            &FetchState::default(),
            "m1",
            &from,
        )
        .await;
        assert_eq!(
            ran.result.unwrap(),
            FetchedMedia {
                file: "m1.jpg".to_string(),
                name: "Lake.jpg".to_string(),
                kind: "image",
                size_bytes: 800,
            }
        );
        let folder = root.path().join("media").join("p1");
        assert_eq!(fs::read(folder.join("m1.jpg")).unwrap(), jpeg(800));
        let api = server.requests_for("/commons/w/api.php");
        assert_eq!(api.len(), 1);
        assert!(api[0].contains("titles=File%3ALake.jpg&"), "{}", api[0]);
        // The file comes from Wikimedia with the user agent that carries a contact address.
        let request = server
            .requests_for("/commons/files/lake.jpg")
            .pop()
            .unwrap();
        let user_agent = format!("\r\nuser-agent: {API_USER_AGENT}\r\n").to_ascii_lowercase();
        assert!(
            request.to_ascii_lowercase().contains(&user_agent),
            "{request}"
        );
    }

    #[tokio::test]
    async fn a_busy_commons_file_leaves_wikimedia_alone() {
        let server = start_with(|origin| {
            let lake = origin.join("/commons/files/lake.jpg").unwrap();
            vec![
                file(
                    "/commons/w/api.php",
                    "application/json",
                    commons_answer(lake.as_str()),
                ),
                status(
                    "/commons/files/lake.jpg",
                    429,
                    vec![("Retry-After", "120".to_string())],
                ),
            ]
        })
        .await;
        let root = tempfile::tempdir().unwrap();
        let sources = sources(&server);
        let state = FetchState::default();
        let from = FetchFrom::Commons {
            title: "File:Lake.jpg".to_string(),
        };
        let error = fetch(root.path(), &sources, &state, "m1", &from)
            .await
            .result
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Busy);
        // Two minutes is more than a minute or so.
        assert_eq!(error.message, "Wikimedia Commons is busy. Try again later.");
        // Within the wait, not even the API is asked again.
        let error = fetch(root.path(), &sources, &state, "m1", &from)
            .await
            .result
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Busy);
        assert_eq!(server.requests_to("/commons/w/api.php"), 1);
        assert_eq!(server.requests_to("/commons/files/lake.jpg"), 1);
    }

    #[tokio::test]
    async fn a_second_fetch_of_the_same_media_is_refused() {
        let server = start(vec![
            streamed("/files/slow.png", Body::Hang(png(100))),
            file("/files/card.png", "image/png", png(300)),
        ])
        .await;
        let root = tempfile::tempdir().unwrap();
        let sources = sources(&server);
        let state = FetchState::default();
        let folder = root.path().join("media").join("p1");
        let slow = link(&server, "/files/slow.png");
        let card = link(&server, "/files/card.png");
        let (first, ()) = tokio::join!(fetch(root.path(), &sources, &state, "m1", &slow), async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let second = fetch(root.path(), &sources, &state, "m1", &card).await;
            assert_refused(
                &second.result.unwrap_err(),
                "This file is already being fetched.",
            );
            // The refusal left the first fetch's partial file alone, and asked nothing.
            assert_eq!(names_in(&folder), ["m1.png.part"]);
            assert_eq!(server.requests_to("/files/card.png"), 0);
            // Another media id of the same project is fetched meanwhile.
            let other = fetch(root.path(), &sources, &state, "m2", &card).await;
            assert_eq!(other.result.unwrap().file, "m2.png");
            state.cancel("p1", "m1").unwrap();
        });
        assert_eq!(first.result.unwrap_err().code, ErrorCode::Cancelled);
        assert_eq!(names_in(&folder), ["m2.png"]);
        // Once the first has ended, the same media id can be fetched again.
        let again = fetch(root.path(), &sources, &state, "m1", &card).await;
        assert_eq!(again.result.unwrap().file, "m1.png");
    }

    #[tokio::test]
    async fn progress_is_sent_at_most_ten_times_a_second() {
        let pieces = png(3000).chunks(100).map(<[u8]>::to_vec).collect();
        let server = start(vec![streamed(
            "/files/card.png",
            Body::Pieces(pieces, Duration::from_millis(20)),
        )])
        .await;
        let root = tempfile::tempdir().unwrap();
        let started = Instant::now();
        let ran = fetch(
            root.path(),
            &sources(&server),
            &FetchState::default(),
            "m1",
            &link(&server, "/files/card.png"),
        )
        .await;
        let took = started.elapsed();
        assert_eq!(ran.result.unwrap().size_bytes, 3000);
        // One report per started tenth of a second, plus the last.
        let most = (took.as_millis() / 100) as usize + 2;
        assert!(
            (2..=most).contains(&ran.progress.len()),
            "{} reports in {took:?}",
            ran.progress.len()
        );
        // The site gave no length, so the last report has no total.
        assert_eq!(
            ran.progress.last(),
            Some(&FetchProgress {
                received: 3000,
                total: None
            })
        );
    }

    #[test]
    fn fetched_media_and_progress_serialise_to_the_interfaces_shape() {
        let fetched = FetchedMedia {
            file: "m1.png".to_string(),
            name: "card.png".to_string(),
            kind: "image",
            size_bytes: 3000,
        };
        assert_eq!(
            serde_json::to_value(&fetched).unwrap(),
            serde_json::json!({"file": "m1.png", "name": "card.png", "kind": "image", "sizeBytes": 3000})
        );
        let progress = FetchProgress {
            received: 10,
            total: None,
        };
        assert_eq!(
            serde_json::to_value(progress).unwrap(),
            serde_json::json!({"received": 10, "total": null})
        );
    }
}
