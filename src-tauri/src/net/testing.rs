//! A scripted HTTP server on `127.0.0.1` for tests, so no test ever reaches a real site.
//!
//! Each [`Route`] answers one path, whatever its query. The server keeps the head of every request
//! it receives and the most requests it was answering at the same time.

use reqwest::Url;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// How a scripted route sends its body.
pub(crate) enum Body {
    /// All at once, with a `Content-Length`.
    Whole(Vec<u8>),
    /// Piece by piece with a pause after each, with no length; the connection then closes.
    Pieces(Vec<Vec<u8>>, Duration),
    /// These bytes with no length, then nothing more while the connection stays open.
    Hang(Vec<u8>),
}

/// One path the test server answers.
pub(crate) struct Route {
    /// The path, without a query.
    pub path: &'static str,
    /// The status sent.
    pub status: u16,
    /// The headers sent, besides `Connection` and `Content-Length`.
    pub headers: Vec<(&'static str, String)>,
    /// The body sent.
    pub body: Body,
}

/// A `200` answer with a content type and a whole body.
pub(crate) fn file(path: &'static str, content_type: &str, body: Vec<u8>) -> Route {
    Route {
        path,
        status: 200,
        headers: vec![("Content-Type", content_type.to_string())],
        body: Body::Whole(body),
    }
}

/// A `302` to `to`.
pub(crate) fn redirect(path: &'static str, to: &str) -> Route {
    Route {
        path,
        status: 302,
        headers: vec![("Location", to.to_string())],
        body: Body::Whole(Vec::new()),
    }
}

/// An answer with a status, headers and a short body.
pub(crate) fn status(
    path: &'static str,
    status: u16,
    headers: Vec<(&'static str, String)>,
) -> Route {
    Route {
        path,
        status,
        headers,
        body: Body::Whole(b"no".to_vec()),
    }
}

/// A `200` PNG answer whose body is sent as `body` says.
pub(crate) fn streamed(path: &'static str, body: Body) -> Route {
    Route {
        path,
        status: 200,
        headers: vec![("Content-Type", "image/png".to_string())],
        body,
    }
}

/// The head of every request a test server received, in order.
pub(crate) type RequestLog = Arc<Mutex<Vec<String>>>;

/// A running test server.
pub(crate) struct Server {
    /// Its origin, `http://127.0.0.1:<port>`.
    pub origin: Url,
    /// The requests it received.
    pub log: RequestLog,
    /// How many requests it is answering now, and the most at any one time.
    in_flight: Arc<(AtomicUsize, AtomicUsize)>,
}

impl Server {
    /// How many requests went to `path`, whatever their query.
    pub fn requests_to(&self, path: &str) -> usize {
        self.log
            .lock()
            .unwrap()
            .iter()
            .filter(|request| request_path(request) == path)
            .count()
    }

    /// The heads of the requests that went to `path`, in order.
    pub fn requests_for(&self, path: &str) -> Vec<String> {
        self.log
            .lock()
            .unwrap()
            .iter()
            .filter(|request| request_path(request) == path)
            .cloned()
            .collect()
    }

    /// The most requests the server was answering at the same time.
    pub fn peak_in_flight(&self) -> usize {
        self.in_flight.1.load(Ordering::SeqCst)
    }
}

/// The path of a request head's target, without its query.
fn request_path(request: &str) -> &str {
    let target = request.split(' ').nth(1).unwrap_or_default();
    target.split('?').next().unwrap_or_default()
}

/// Starts a server on `127.0.0.1` that answers each route's path as scripted (and any other path
/// with 404).
pub(crate) async fn start(routes: Vec<Route>) -> Server {
    start_with(|_| routes).await
}

/// [`start`], with routes made once the server's origin is known, for answers that link back to
/// the server itself.
pub(crate) async fn start_with(routes: impl FnOnce(&Url) -> Vec<Route>) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    let routes = Arc::new(routes(&origin));
    let log = RequestLog::default();
    let in_flight = Arc::new((AtomicUsize::new(0), AtomicUsize::new(0)));
    let (server_log, server_in_flight) = (Arc::clone(&log), Arc::clone(&in_flight));
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            let routes = Arc::clone(&routes);
            let log = Arc::clone(&server_log);
            let in_flight = Arc::clone(&server_in_flight);
            tokio::spawn(async move { answer(socket, &routes, &log, &in_flight).await });
        }
    });
    Server {
        origin,
        log,
        in_flight,
    }
}

/// [`start`], returning only the origin.
pub(crate) async fn serve(routes: Vec<Route>) -> Url {
    start(routes).await.origin
}

/// [`start`], returning the origin and the log of the requests it receives.
pub(crate) async fn serve_logged(routes: Vec<Route>) -> (Url, RequestLog) {
    let server = start(routes).await;
    (server.origin, server.log)
}

/// Counts a request as being answered until it is dropped.
struct Answering<'a>(&'a (AtomicUsize, AtomicUsize));

impl<'a> Answering<'a> {
    fn begin(counts: &'a (AtomicUsize, AtomicUsize)) -> Self {
        let now = counts.0.fetch_add(1, Ordering::SeqCst) + 1;
        counts.1.fetch_max(now, Ordering::SeqCst);
        Self(counts)
    }
}

impl Drop for Answering<'_> {
    fn drop(&mut self) {
        self.0.0.fetch_sub(1, Ordering::SeqCst);
    }
}

async fn answer(
    mut socket: TcpStream,
    routes: &[Route],
    log: &RequestLog,
    in_flight: &(AtomicUsize, AtomicUsize),
) {
    let mut request = Vec::new();
    let mut buffer = [0; 1024];
    while !request.windows(4).any(|window| window == b"\r\n\r\n") {
        match socket.read(&mut buffer).await {
            Ok(0) | Err(_) => return,
            Ok(read) => request.extend_from_slice(&buffer[..read]),
        }
    }
    let _answering = Answering::begin(in_flight);
    let request = String::from_utf8_lossy(&request);
    log.lock().unwrap().push(request.to_string());
    let path = request_path(&request);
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
