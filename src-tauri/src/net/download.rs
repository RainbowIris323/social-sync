//! A guarded streaming GET of a file from a link, and a small GET for API answers and thumbnails.
//!
//! Both check the link with [`NetConfig::check_url`] before sending anything, stop when the site
//! sends nothing for the stall time-out, and never hold more than their cap. [`download`] passes
//! the bytes on to a [`Sink`] as they arrive, so a video never sits in memory whole.

use super::sniff::{FileKind, SNIFF_BYTES, sniff};
use super::{MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, NetConfig, from_reqwest, refused, unreachable};
use crate::storage::{ErrorCode, Result, StorageError};
use reqwest::header::RETRY_AFTER;
use reqwest::{Response, StatusCode, Url};
use std::sync::Arc;
use tokio::sync::watch;

const WEB_PAGE: &str = "This link is a web page or another kind of file, not a video or image. Download the file yourself, then use From file.";
const VIDEO_NOT_IMAGE: &str = "This link is a video, not an image.";
const IMAGE_TOO_LARGE: &str = "This image is larger than 40 MB.";
const VIDEO_TOO_LARGE: &str = "This video is larger than 2 GB.";
const ANSWER_TOO_LARGE: &str = "The site's answer is larger than the app accepts.";
const BUSY: &str = "The site is busy. Try again in a minute.";
const CANCELLED: &str = "The fetch was cancelled.";

/// Which kinds of file a download takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Accept {
    /// Images only.
    Image,
    /// Images and videos.
    Visual,
}

/// The size caps of a download, in bytes. A refusal names the app's real caps whatever these are,
/// so tests can pass smaller ones.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// The largest image taken.
    pub image_bytes: u64,
    /// The largest video taken.
    pub video_bytes: u64,
}

impl Default for Limits {
    /// The app's caps, [`MAX_IMAGE_BYTES`] and [`MAX_VIDEO_BYTES`].
    fn default() -> Self {
        Self {
            image_bytes: MAX_IMAGE_BYTES,
            video_bytes: MAX_VIDEO_BYTES,
        }
    }
}

/// A switch that stops a download. Clones share it, so one can be kept to cancel the download
/// another was handed to.
#[derive(Debug, Clone)]
pub struct Cancel(Arc<watch::Sender<bool>>);

impl Cancel {
    /// Creates a switch that is not yet cancelled.
    pub fn new() -> Self {
        Self(Arc::new(watch::Sender::new(false)))
    }

    /// Cancels every download holding this switch or a clone of it. A download it reaches stops
    /// with a `cancelled` error at once, even while it waits for the site.
    pub fn cancel(&self) {
        self.0.send_replace(true);
    }

    /// Whether [`Self::cancel`] has been called.
    pub fn is_cancelled(&self) -> bool {
        *self.0.borrow()
    }

    /// Finishes once the switch is cancelled.
    async fn cancelled(&self) {
        // The sender lives as long as `self`, so waiting cannot fail.
        let _ = self.0.subscribe().wait_for(|cancelled| *cancelled).await;
    }
}

impl Default for Cancel {
    fn default() -> Self {
        Self::new()
    }
}

/// Where a download's bytes go, for example a `.part` file in a project's media folder.
pub trait Sink: Send {
    /// Called once, when the file's kind is known and before any bytes are written.
    fn begin(&mut self, kind: FileKind) -> Result<()>;
    /// Called with the file's bytes in order. An error stops the download and is returned.
    fn write(&mut self, bytes: &[u8]) -> Result<()>;
}

/// A finished download.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Downloaded {
    /// The file's kind, from its first bytes.
    pub kind: FileKind,
    /// How many bytes were written to the sink.
    pub bytes: u64,
}

/// A `cancelled` error.
fn cancelled() -> StorageError {
    StorageError::new(ErrorCode::Cancelled, CANCELLED)
}

/// Waits for one step of a request, but no longer than the stall time-out and only until the
/// switch is cancelled.
async fn guarded<T>(
    step: impl Future<Output = reqwest::Result<T>>,
    config: &NetConfig,
    cancel: &Cancel,
) -> Result<T> {
    tokio::select! {
        biased;
        () = cancel.cancelled() => Err(cancelled()),
        result = step => result.map_err(|error| from_reqwest(&error)),
        () = tokio::time::sleep(config.stall_timeout) => Err(unreachable()),
    }
}

/// Checks the link, sends the request and checks the answer's status: `429`, or `503` with a
/// `Retry-After`, is `busy`; any other status outside 2xx is a `network` error that names it.
async fn start(
    client: &reqwest::Client,
    config: &NetConfig,
    url: &Url,
    cancel: &Cancel,
) -> Result<Response> {
    config.check_url(url)?;
    let response = guarded(client.get(url.clone()).send(), config, cancel).await?;
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let retry_after = response.headers().get(RETRY_AFTER);
    let busy = status == StatusCode::TOO_MANY_REQUESTS
        || (status == StatusCode::SERVICE_UNAVAILABLE && retry_after.is_some());
    if busy {
        // Only the whole-seconds form is read; a date or anything else leaves the wait unknown.
        let seconds = retry_after
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.trim().parse::<u64>().ok());
        Err(StorageError::new(ErrorCode::Busy, BUSY).with_retry_after(seconds))
    } else {
        Err(StorageError::new(
            ErrorCode::Network,
            format!("The site answered with an error ({}).", status.as_u16()),
        ))
    }
}

/// Fetches an image or video from a link into `sink`.
///
/// The first [`SNIFF_BYTES`] bytes decide the kind; a web page or any other kind of file is
/// refused before `sink` hears of it, and so is a video when `accept` is [`Accept::Image`]. The
/// kind picks the cap from `limits`: a declared length over it is refused before `sink` begins,
/// and a body that grows over it is cut off. `progress` is called after every write with the bytes
/// written so far and the declared length, if any. `cancel` and the stall time-out stop the
/// download between any two reads.
#[allow(clippy::too_many_arguments)] // The shape the fetch commands share.
pub async fn download(
    client: &reqwest::Client,
    config: &NetConfig,
    url: &Url,
    accept: Accept,
    limits: Limits,
    sink: &mut dyn Sink,
    progress: &(dyn Fn(u64, Option<u64>) + Send + Sync),
    cancel: &Cancel,
) -> Result<Downloaded> {
    let mut response = start(client, config, url, cancel).await?;
    let declared = response.content_length();

    // Hold the first bytes back until there are enough to tell the kind, or the body has ended.
    let mut head = Vec::with_capacity(SNIFF_BYTES);
    while head.len() < SNIFF_BYTES {
        match guarded(response.chunk(), config, cancel).await? {
            Some(chunk) => head.extend_from_slice(&chunk),
            None => break,
        }
    }
    let kind = sniff(&head).ok_or_else(|| refused(WEB_PAGE))?;
    if accept == Accept::Image && !kind.is_image() {
        return Err(refused(VIDEO_NOT_IMAGE));
    }
    let (cap, too_large) = if kind.is_image() {
        (limits.image_bytes, IMAGE_TOO_LARGE)
    } else {
        (limits.video_bytes, VIDEO_TOO_LARGE)
    };
    if declared.is_some_and(|length| length > cap) {
        return Err(refused(too_large));
    }

    sink.begin(kind)?;
    let mut written = 0;
    let mut pass_on = |bytes: &[u8]| {
        written += bytes.len() as u64;
        if written > cap {
            return Err(refused(too_large));
        }
        sink.write(bytes)?;
        progress(written, declared);
        Ok(())
    };
    pass_on(&head)?;
    while let Some(chunk) = guarded(response.chunk(), config, cancel).await? {
        pass_on(&chunk)?;
    }
    Ok(Downloaded {
        kind,
        bytes: written,
    })
}

/// Fetches a small answer whole, such as an API's JSON or a thumbnail, refusing one that declares
/// or reaches more than `max_bytes`.
pub async fn get_bytes(
    client: &reqwest::Client,
    config: &NetConfig,
    url: &Url,
    max_bytes: u64,
) -> Result<Vec<u8>> {
    let never = Cancel::new();
    let mut response = start(client, config, url, &never).await?;
    if response
        .content_length()
        .is_some_and(|length| length > max_bytes)
    {
        return Err(refused(ANSWER_TOO_LARGE));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = guarded(response.chunk(), config, &never).await? {
        if (bytes.len() + chunk.len()) as u64 > max_bytes {
            return Err(refused(ANSWER_TOO_LARGE));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::{FETCH_USER_AGENT, address};
    use crate::storage::ErrorCode;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    /// How a scripted route sends its body.
    enum Body {
        /// All at once, with a `Content-Length`.
        Whole(Vec<u8>),
        /// Piece by piece with a pause between, with no length; the connection then closes.
        Pieces(Vec<Vec<u8>>, Duration),
        /// These bytes with no length, then nothing more while the connection stays open.
        Hang(Vec<u8>),
    }

    /// One path the test server answers.
    struct Route {
        path: &'static str,
        status: u16,
        headers: Vec<(&'static str, String)>,
        body: Body,
    }

    fn file(path: &'static str, content_type: &str, body: Vec<u8>) -> Route {
        Route {
            path,
            status: 200,
            headers: vec![("Content-Type", content_type.to_string())],
            body: Body::Whole(body),
        }
    }

    fn redirect(path: &'static str, to: &str) -> Route {
        Route {
            path,
            status: 302,
            headers: vec![("Location", to.to_string())],
            body: Body::Whole(Vec::new()),
        }
    }

    fn status(path: &'static str, status: u16, headers: Vec<(&'static str, String)>) -> Route {
        Route {
            path,
            status,
            headers,
            body: Body::Whole(b"no".to_vec()),
        }
    }

    fn streamed(path: &'static str, body: Body) -> Route {
        Route {
            path,
            status: 200,
            headers: vec![("Content-Type", "image/png".to_string())],
            body,
        }
    }

    /// The head of every request a test server received, in order.
    type RequestLog = Arc<Mutex<Vec<String>>>;

    /// Starts a server on `127.0.0.1` that answers each route's path as scripted (and any other
    /// path with 404), and returns its origin.
    async fn serve(routes: Vec<Route>) -> Url {
        serve_logged(routes).await.0
    }

    /// [`serve`], also returning the log of the requests it receives.
    async fn serve_logged(routes: Vec<Route>) -> (Url, RequestLog) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let routes = Arc::new(routes);
        let log = RequestLog::default();
        let server_log = Arc::clone(&log);
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                let routes = Arc::clone(&routes);
                let log = Arc::clone(&server_log);
                tokio::spawn(async move { answer(socket, &routes, &log).await });
            }
        });
        (origin, log)
    }

    async fn answer(mut socket: TcpStream, routes: &[Route], log: &RequestLog) {
        let mut request = Vec::new();
        let mut buffer = [0; 1024];
        while !request.windows(4).any(|window| window == b"\r\n\r\n") {
            match socket.read(&mut buffer).await {
                Ok(0) | Err(_) => return,
                Ok(read) => request.extend_from_slice(&buffer[..read]),
            }
        }
        let request = String::from_utf8_lossy(&request);
        log.lock().unwrap().push(request.to_string());
        let target = request.split(' ').nth(1).unwrap_or_default();
        let path = target.split('?').next().unwrap_or_default();
        let missing = status("", 404, Vec::new());
        let route = routes
            .iter()
            .find(|route| route.path == path)
            .unwrap_or(&missing);
        let mut head = format!(
            "HTTP/1.1 {} Scripted\r\nConnection: close\r\n",
            route.status
        );
        for (name, value) in &route.headers {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
        if let Body::Whole(bytes) = &route.body {
            head.push_str(&format!("Content-Length: {}\r\n", bytes.len()));
        }
        head.push_str("\r\n");
        // The client may hang up at any point; that is what some tests are about.
        if socket.write_all(head.as_bytes()).await.is_err() {
            return;
        }
        match &route.body {
            Body::Whole(bytes) => {
                let _ = socket.write_all(bytes).await;
            }
            Body::Pieces(pieces, pause) => {
                for piece in pieces {
                    if socket.write_all(piece).await.is_err() {
                        return;
                    }
                    tokio::time::sleep(*pause).await;
                }
            }
            Body::Hang(bytes) => {
                let _ = socket.write_all(bytes).await;
                std::future::pending::<()>().await;
            }
        }
    }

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

    const HTML: &[u8] = b"<!DOCTYPE html><html><body>A gallery page</body></html>";

    const LIMITS: Limits = Limits {
        image_bytes: 1024,
        video_bytes: 4096,
    };

    fn config(origin: &Url) -> NetConfig {
        let mut config = NetConfig::new(Some(origin.as_str()));
        config.stall_timeout = Duration::from_millis(300);
        config
    }

    /// A sink that keeps what it is given.
    #[derive(Default)]
    struct VecSink {
        began: Vec<FileKind>,
        bytes: Vec<u8>,
    }

    impl Sink for VecSink {
        fn begin(&mut self, kind: FileKind) -> Result<()> {
            self.began.push(kind);
            Ok(())
        }

        fn write(&mut self, bytes: &[u8]) -> Result<()> {
            self.bytes.extend_from_slice(bytes);
            Ok(())
        }
    }

    /// What one download did.
    struct Fetched {
        result: Result<Downloaded>,
        sink: VecSink,
        progress: Vec<(u64, Option<u64>)>,
    }

    async fn fetch(origin: &Url, path: &str, accept: Accept, cancel: &Cancel) -> Fetched {
        let config = config(origin);
        let client = config.client(FETCH_USER_AGENT).unwrap();
        let mut sink = VecSink::default();
        let progress = Mutex::new(Vec::new());
        let report = |done: u64, total: Option<u64>| progress.lock().unwrap().push((done, total));
        let url = origin.join(path).unwrap();
        let result = download(
            &client, &config, &url, accept, LIMITS, &mut sink, &report, cancel,
        )
        .await;
        Fetched {
            result,
            sink,
            progress: progress.into_inner().unwrap(),
        }
    }

    async fn fetch_visual(origin: &Url, path: &str) -> Fetched {
        fetch(origin, path, Accept::Visual, &Cancel::new()).await
    }

    fn assert_refused(fetched: &Fetched, message: &str) {
        let error = fetched.result.as_ref().unwrap_err();
        assert_eq!(error.code, ErrorCode::Refused, "{}", error.message);
        assert_eq!(error.message, message);
    }

    const WEB_PAGE_SENTENCE: &str = "This link is a web page or another kind of file, not a video or image. Download the file yourself, then use From file.";
    const UNREACHABLE_SENTENCE: &str =
        "The site could not be reached. Check the link and your connection.";

    #[tokio::test]
    async fn download_hands_an_image_to_the_sink() {
        let origin = serve(vec![file("/card.png", "image/png", png(300))]).await;
        let fetched = fetch_visual(&origin, "/card.png").await;
        assert_eq!(
            fetched.result.unwrap(),
            Downloaded {
                kind: FileKind::Png,
                bytes: 300
            }
        );
        assert_eq!(fetched.sink.began, [FileKind::Png]);
        assert_eq!(fetched.sink.bytes, png(300));
        assert_eq!(fetched.progress.last(), Some(&(300, Some(300))));
    }

    #[tokio::test]
    async fn download_follows_a_redirect_to_the_same_origin() {
        let origin = serve(vec![
            redirect("/go", "/card.png"),
            file("/card.png", "image/png", png(300)),
        ])
        .await;
        let fetched = fetch_visual(&origin, "/go").await;
        assert_eq!(fetched.result.unwrap().kind, FileKind::Png);
    }

    #[tokio::test]
    async fn a_redirect_does_not_tell_the_next_site_where_it_came_from() {
        let (origin, log) = serve_logged(vec![
            redirect("/go", "/card.png"),
            file("/card.png", "image/png", png(300)),
        ])
        .await;
        let fetched = fetch_visual(&origin, "/go?token=secret").await;
        assert_eq!(fetched.result.unwrap().kind, FileKind::Png);
        let requests = log.lock().unwrap().clone();
        assert_eq!(requests.len(), 2);
        assert!(requests[1].starts_with("GET /card.png "), "{}", requests[1]);
        for request in &requests {
            assert!(
                !request.to_ascii_lowercase().contains("\r\nreferer:"),
                "{request}"
            );
        }
    }

    #[tokio::test]
    async fn download_refuses_a_redirect_to_another_scheme_or_host() {
        // Both targets are refused by the redirect policy before any connection is opened.
        let origin = serve(vec![
            redirect("/go", "http://example.com/x.png"),
            redirect("/inside", "https://192.168.1.5/x.png"),
        ])
        .await;
        let fetched = fetch_visual(&origin, "/go").await;
        assert_refused(
            &fetched,
            "Only links that start with https:// can be fetched.",
        );
        let fetched = fetch_visual(&origin, "/inside").await;
        assert_refused(
            &fetched,
            "This link points to a private network address, which the app does not fetch.",
        );
    }

    #[tokio::test]
    async fn download_refuses_a_sixth_redirect() {
        let origin = serve(vec![
            redirect("/r1", "/r2"),
            redirect("/r2", "/r3"),
            redirect("/r3", "/r4"),
            redirect("/r4", "/r5"),
            redirect("/r5", "/r6"),
            redirect("/r6", "/card.png"),
            file("/card.png", "image/png", png(300)),
        ])
        .await;
        let fetched = fetch_visual(&origin, "/r1").await;
        assert_refused(&fetched, "This link redirects too many times.");
        // Five redirects are still followed.
        let fetched = fetch_visual(&origin, "/r2").await;
        assert_eq!(fetched.result.unwrap().kind, FileKind::Png);
    }

    #[tokio::test]
    async fn download_refuses_a_web_page() {
        let origin = serve(vec![file("/watch", "text/html", HTML.to_vec())]).await;
        let fetched = fetch_visual(&origin, "/watch").await;
        assert_refused(&fetched, WEB_PAGE_SENTENCE);
        assert!(fetched.sink.began.is_empty());
    }

    #[tokio::test]
    async fn download_trusts_the_bytes_not_the_header() {
        let origin = serve(vec![
            file("/fake.png", "image/png", HTML.to_vec()),
            file("/real", "text/html", png(300)),
        ])
        .await;
        let fetched = fetch_visual(&origin, "/fake.png").await;
        assert_refused(&fetched, WEB_PAGE_SENTENCE);
        assert!(fetched.sink.began.is_empty());
        let fetched = fetch_visual(&origin, "/real").await;
        assert_eq!(fetched.result.unwrap().kind, FileKind::Png);
    }

    #[tokio::test]
    async fn download_refuses_a_video_when_only_images_are_wanted() {
        let origin = serve(vec![file("/clip", "video/mp4", mp4(500))]).await;
        let fetched = fetch(&origin, "/clip", Accept::Image, &Cancel::new()).await;
        assert_refused(&fetched, "This link is a video, not an image.");
        assert!(fetched.sink.began.is_empty());
        let fetched = fetch_visual(&origin, "/clip").await;
        assert_eq!(fetched.result.unwrap().kind, FileKind::Mp4);
    }

    #[tokio::test]
    async fn download_refuses_an_avif_image_as_another_kind_of_file() {
        let mut avif = b"\0\0\0\x20ftypavif\0\0\0\0".to_vec();
        avif.resize(500, 7);
        let origin = serve(vec![file("/photo.avif", "image/avif", avif)]).await;
        let fetched = fetch(&origin, "/photo.avif", Accept::Image, &Cancel::new()).await;
        assert_refused(&fetched, WEB_PAGE_SENTENCE);
        assert!(fetched.sink.began.is_empty());
    }

    #[tokio::test]
    async fn download_refuses_a_declared_size_over_the_cap() {
        let origin = serve(vec![
            file("/big.png", "image/png", png(2000)),
            file("/big.mp4", "video/mp4", mp4(5000)),
        ])
        .await;
        let fetched = fetch_visual(&origin, "/big.png").await;
        assert_refused(&fetched, "This image is larger than 40 MB.");
        assert!(fetched.sink.began.is_empty());
        assert!(fetched.progress.is_empty());
        let fetched = fetch_visual(&origin, "/big.mp4").await;
        assert_refused(&fetched, "This video is larger than 2 GB.");
        assert!(fetched.sink.began.is_empty());
    }

    #[tokio::test]
    async fn download_refuses_a_body_that_grows_over_the_cap() {
        let pieces = png(2000).chunks(500).map(<[u8]>::to_vec).collect();
        let origin = serve(vec![streamed(
            "/big.png",
            Body::Pieces(pieces, Duration::from_millis(10)),
        )])
        .await;
        let fetched = fetch_visual(&origin, "/big.png").await;
        assert_refused(&fetched, "This image is larger than 40 MB.");
        assert!(fetched.sink.bytes.len() <= 1024);
    }

    #[tokio::test]
    async fn download_reports_a_status() {
        let origin = serve(vec![status("/gone.png", 404, Vec::new())]).await;
        let fetched = fetch_visual(&origin, "/gone.png").await;
        let error = fetched.result.unwrap_err();
        assert_eq!(error.code, ErrorCode::Network);
        assert_eq!(error.message, "The site answered with an error (404).");
    }

    #[tokio::test]
    async fn download_reports_a_busy_site() {
        let retry_after = |value: &str| vec![("Retry-After", value.to_string())];
        let origin = serve(vec![
            status("/limited", 429, Vec::new()),
            status("/limited-120", 429, retry_after("120")),
            status(
                "/limited-date",
                429,
                retry_after("Wed, 21 Oct 2026 07:28:00 GMT"),
            ),
            status("/later", 503, retry_after("7")),
            status("/down", 503, Vec::new()),
        ])
        .await;
        for (path, seconds) in [
            ("/limited", None),
            ("/limited-120", Some(120)),
            ("/limited-date", None),
            ("/later", Some(7)),
        ] {
            let error = fetch_visual(&origin, path).await.result.unwrap_err();
            assert_eq!(error.code, ErrorCode::Busy, "{path}");
            assert_eq!(error.message, "The site is busy. Try again in a minute.");
            assert_eq!(error.retry_after_seconds, seconds, "{path}");
        }
        let error = fetch_visual(&origin, "/down").await.result.unwrap_err();
        assert_eq!(error.code, ErrorCode::Network);
        assert_eq!(error.message, "The site answered with an error (503).");
        assert_eq!(error.retry_after_seconds, None);

        // A small GET reports the wait the same way.
        let config = config(&origin);
        let client = config.client(FETCH_USER_AGENT).unwrap();
        let url = origin.join("/limited-120").unwrap();
        let error = get_bytes(&client, &config, &url, 1000).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::Busy);
        assert_eq!(error.retry_after_seconds, Some(120));
    }

    #[tokio::test]
    async fn download_reports_a_site_that_cannot_be_reached() {
        // A port that was just free and is now closed again.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        drop(listener);
        let error = fetch_visual(&origin, "/card.png").await.result.unwrap_err();
        assert_eq!(error.code, ErrorCode::Network);
        assert_eq!(error.message, UNREACHABLE_SENTENCE);
    }

    #[tokio::test]
    async fn download_stops_when_cancelled() {
        let origin = serve(vec![streamed("/slow.png", Body::Hang(png(100)))]).await;
        let cancel = Cancel::new();
        let canceller = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            canceller.cancel();
        });
        let started = Instant::now();
        let fetched = fetch(&origin, "/slow.png", Accept::Visual, &cancel).await;
        let error = fetched.result.unwrap_err();
        assert_eq!(error.code, ErrorCode::Cancelled);
        assert_eq!(error.message, "The fetch was cancelled.");
        assert!(started.elapsed() < Duration::from_secs(1));
        assert!(cancel.is_cancelled());
    }

    #[tokio::test]
    async fn download_fails_when_the_body_stalls() {
        let origin = serve(vec![streamed("/slow.png", Body::Hang(png(100)))]).await;
        let started = Instant::now();
        let fetched = fetch_visual(&origin, "/slow.png").await;
        let error = fetched.result.unwrap_err();
        assert_eq!(error.code, ErrorCode::Network);
        assert_eq!(error.message, UNREACHABLE_SENTENCE);
        let waited = started.elapsed();
        assert!(waited >= Duration::from_millis(300), "{waited:?}");
        assert!(waited < Duration::from_secs(2), "{waited:?}");
        // The bytes that did arrive were passed on before the stall.
        assert_eq!(fetched.sink.bytes, png(100));
    }

    #[tokio::test]
    async fn get_bytes_returns_a_small_body_and_refuses_a_large_one() {
        let pieces = vec![vec![1; 600], vec![2; 600]];
        let origin = serve(vec![
            file("/small", "application/json", vec![5; 100]),
            file("/large", "application/json", vec![5; 2000]),
            streamed("/growing", Body::Pieces(pieces, Duration::from_millis(10))),
        ])
        .await;
        let config = config(&origin);
        let client = config.client(FETCH_USER_AGENT).unwrap();
        let get = |path: &str| {
            let url = origin.join(path).unwrap();
            let (client, config) = (&client, &config);
            async move { get_bytes(client, config, &url, 1000).await }
        };
        assert_eq!(get("/small").await.unwrap(), vec![5; 100]);
        for path in ["/large", "/growing"] {
            assert_eq!(
                get(path).await.unwrap_err().code,
                ErrorCode::Refused,
                "{path}"
            );
        }
    }

    #[tokio::test]
    async fn a_name_that_resolves_to_a_private_address_is_refused() {
        let sentence =
            "This link points to a private network address, which the app does not fetch.";
        let error = address::resolve_public("localhost").await.unwrap_err();
        assert_eq!(error.code, ErrorCode::Refused);
        assert_eq!(error.message, sentence);
        // Through a client, the resolver's refusal reaches the caller unchanged; no connection is
        // opened.
        let config = NetConfig::new(None);
        let client = config.client(FETCH_USER_AGENT).unwrap();
        let url = Url::parse("https://localhost:9/card.png").unwrap();
        let error = get_bytes(&client, &config, &url, 1000).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::Refused);
        assert_eq!(error.message, sentence);
    }
}
