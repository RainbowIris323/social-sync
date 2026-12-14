//! Image search over Openverse and Wikimedia Commons.
//!
//! Each service's answer becomes the same [`ImageResult`], with its credit and attribution worked
//! out here by the rules in [`text`], so the interface only shows what it is given. [`Sources`]
//! asks both services at once, fetches the thumbnails, and keeps to each service's limits: a few
//! requests at a time, and none while a service has asked the app to wait.

mod commons;
mod json;
mod openverse;
mod text;
mod throttle;

use crate::net::download::{Accept, Cancel, Downloaded, Limits, Sink, download, get_bytes};
use crate::net::sniff::{FileKind, sniff};
use crate::net::{API_USER_AGENT, MAX_API_BYTES, MAX_THUMBNAIL_BYTES, NetConfig};
use crate::storage::{ErrorCode, Result, StorageError};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::Instant;
pub(crate) use text::is_hidden;
use throttle::{Clock, Gate, OPENVERSE_SLOTS, WIKIMEDIA_SLOTS};

/// How many results each service is asked for per page.
pub const PAGE_SIZE: u32 = 20;

/// The longest query searched, in characters.
pub const MAX_QUERY_CHARS: usize = 200;

/// The most characters of a creator's name a short credit shows.
pub const MAX_CREDIT_CREATOR_CHARS: usize = 40;

/// The most characters of a result's title kept; a longer one is cut with `…`.
pub const MAX_TITLE_CHARS: usize = 300;

/// The most characters of a creator's name kept; a longer one is cut with `…`.
pub const MAX_CREATOR_CHARS: usize = 300;

/// The most characters of a licence's name kept; a longer Commons one is cut with `…`.
pub const MAX_LICENCE_CHARS: usize = 80;

/// The most characters of an Openverse licence code or version believed; a longer one makes the
/// licence `See source`.
pub const MAX_LICENCE_CODE_CHARS: usize = 20;

/// The most characters of a link kept from a record, as written out; a longer one counts as
/// missing.
pub const MAX_LINK_CHARS: usize = 2048;

/// The most records read from one service's answer; any after them are left out.
pub const MAX_RECORDS: usize = PAGE_SIZE as usize * 2;

/// The width, in pixels, of the Commons rendering fetched when a result is picked.
pub const COMMONS_PICK_WIDTH: u32 = 1920;

/// The width, in pixels, of the Commons thumbnails shown in the results.
pub const COMMONS_THUMB_WIDTH: u32 = 330;

/// The service a result comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// Openverse, `api.openverse.org`.
    Openverse,
    /// Wikimedia Commons, `commons.wikimedia.org`.
    Commons,
}

impl Source {
    /// The service's name, as a person reads it.
    pub fn name(self) -> &'static str {
        match self {
            Self::Openverse => "Openverse",
            Self::Commons => "Wikimedia Commons",
        }
    }
}

/// Where the file for a picked result, or a pasted link, is fetched from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum FetchFrom {
    /// A direct link to a file that the person gave.
    Link {
        /// The link.
        url: String,
    },
    /// The file of an Openverse result, at the link Openverse gave.
    Openverse {
        /// The link to the full-size file.
        url: String,
    },
    /// A file on Wikimedia Commons, whose link is asked for when it is fetched.
    Commons {
        /// The file's page title, `File:…`.
        title: String,
    },
}

/// One image found by a search, ready to show and to credit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageResult {
    /// The service it comes from.
    pub source: Source,
    /// Its id at that service: an Openverse id, or a Commons page title.
    pub id: String,
    /// Its title, as plain text.
    pub title: String,
    /// Who made it, as plain text, when the record says.
    pub creator: Option<String>,
    /// Its licence's short name, such as `CC BY 2.0`.
    pub licence: String,
    /// The short credit shown under it, such as `Ann Example · CC BY 2.0`.
    pub credit: String,
    /// The full attribution kept with it in the project.
    pub attribution: String,
    /// The page that describes it.
    pub landing_url: String,
    /// The thumbnail shown in the results, fetched through [`Sources::thumbnail`].
    pub thumbnail_url: String,
    /// Its width in pixels, or 0 when the record does not say.
    pub width: u32,
    /// Its height in pixels, or 0 when the record does not say.
    pub height: u32,
    /// Where its file is fetched from when it is picked.
    pub pick: FetchFrom,
}

/// One page of search results from both services.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPage {
    /// The results, taking turns between the services, Openverse first.
    pub results: Vec<ImageResult>,
    /// Whether either service has another page.
    pub more: bool,
    /// A sentence for each service that could not answer, for showing above the results.
    pub problems: Vec<String>,
}

/// Openverse's API.
const OPENVERSE_API: &str = "https://api.openverse.org/";

/// The Wikimedia Commons action API.
const COMMONS_API: &str = "https://commons.wikimedia.org/w/api.php";

/// The host of Openverse's API and thumbnails.
const OPENVERSE_HOST: &str = "api.openverse.org";

/// The host of the Commons site and its API.
const COMMONS_HOST: &str = "commons.wikimedia.org";

/// The hosts of Wikimedia's files and thumbnails.
const WIKIMEDIA_FILE_HOSTS: [&str; 2] = ["upload.wikimedia.org", "thumb.wikimedia.org"];

/// The hosts Openverse's client follows a redirect to.
const OPENVERSE_HOSTS: &[&str] = &[OPENVERSE_HOST];

/// The hosts Wikimedia's client follows a redirect to: the Commons site, whose `Special:FilePath`
/// links redirect to a file, and the file hosts.
const WIKIMEDIA_HOSTS: &[&str] = &[COMMONS_HOST, "upload.wikimedia.org", "thumb.wikimedia.org"];

/// The longest Commons page title asked for, in characters.
const MAX_FILE_TITLE_CHARS: usize = 255;

const BAD_QUERY: &str = "Type what to look for, in at most 200 characters.";
const NOT_A_LINK: &str = "This is not a link the app can read.";
const NOT_A_PICTURE: &str = "The picture could not be shown.";

/// A `refused` error with a sentence.
fn refused(message: &str) -> StorageError {
    StorageError::new(ErrorCode::Refused, message)
}

/// The error for a service address that cannot be built, which only a broken automation origin
/// could cause.
fn setup_failed(error: impl std::fmt::Display) -> StorageError {
    StorageError::new(
        ErrorCode::Network,
        format!("The app could not set up its connections: {error}"),
    )
}

/// Whether a link is plain `https` on the default port, with no user name or password.
fn is_plain_https(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}

/// Whether a link is on one of Wikimedia's file hosts, `upload.wikimedia.org` or
/// `thumb.wikimedia.org`, over plain `https` on the default port. Such a file is fetched with
/// Wikimedia's client and within its limits, whoever gave the link.
pub fn is_wikimedia_file(url: &Url) -> bool {
    is_plain_https(url)
        && url
            .host_str()
            .is_some_and(|host| WIKIMEDIA_FILE_HOSTS.contains(&host))
}

/// Whether a link the person gave, or an Openverse file's link, is fetched with Wikimedia's client
/// and within its limits: a link on `commons.wikimedia.org` (such as a `Special:FilePath` link,
/// which redirects to `upload.wikimedia.org`) or one for which [`is_wikimedia_file`] holds, over
/// plain `https` on the default port. Unlike [`is_wikimedia_file`], which judges thumbnails and
/// the file a Commons pick is given, this takes the Commons site itself.
pub fn is_wikimedia_link(url: &Url) -> bool {
    is_wikimedia_file(url) || (is_plain_https(url) && url.host_str() == Some(COMMONS_HOST))
}

/// Whether a link is an Openverse thumbnail, `/v1/images/<id>/thumb/` with an id of letters,
/// digits and hyphens, so the thumbnail command cannot be used to run other API requests.
fn is_openverse_thumbnail(url: &Url) -> bool {
    let Some(segments) = url.path_segments() else {
        return false;
    };
    let segments: Vec<_> = segments.collect();
    matches!(
        segments.as_slice(),
        ["v1", "images", id, "thumb", ""]
            if !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    )
}

/// A search's results from one service, and whether it has another page.
type Found = (Vec<ImageResult>, bool);

/// One service: its limits, and a client whose redirects stay on the service's own hosts.
struct Service {
    gate: Gate,
    client: reqwest::Client,
}

/// The image services: search, thumbnails and the link of a Commons file, with each service's
/// limits kept. One is shared by every command.
pub struct Sources {
    config: NetConfig,
    openverse_api: Url,
    commons_api: Url,
    openverse: Service,
    wikimedia: Service,
    now: Clock,
}

impl Sources {
    /// Creates the services over `config`, with a client for each that sends [`API_USER_AGENT`]
    /// and follows redirects only to that service's hosts (`api.openverse.org`, or
    /// `commons.wikimedia.org`, `upload.wikimedia.org` and `thumb.wikimedia.org`). With an
    /// automation origin, Openverse is asked at `<origin>/openverse` and Commons at
    /// `<origin>/commons/w/api.php`.
    pub fn new(config: NetConfig) -> Result<Self> {
        let openverse = Service {
            gate: Gate::new(Source::Openverse, OPENVERSE_SLOTS),
            client: config.client_for_hosts(API_USER_AGENT, OPENVERSE_HOSTS)?,
        };
        let wikimedia = Service {
            gate: Gate::new(Source::Commons, WIKIMEDIA_SLOTS),
            client: config.client_for_hosts(API_USER_AGENT, WIKIMEDIA_HOSTS)?,
        };
        let (openverse_api, commons_api) = match &config.automation_origin {
            Some(origin) => (origin.join("openverse"), origin.join("commons/w/api.php")),
            None => (Url::parse(OPENVERSE_API), Url::parse(COMMONS_API)),
        };
        Ok(Self {
            openverse_api: openverse_api.map_err(setup_failed)?,
            commons_api: commons_api.map_err(setup_failed)?,
            config,
            openverse,
            wikimedia,
            now: Arc::new(Instant::now),
        })
    }

    /// The configuration every request uses.
    pub fn config(&self) -> &NetConfig {
        &self.config
    }

    /// Searches both services for one page of results, `page` counting from 1 (0 is taken as 1).
    ///
    /// The query is trimmed; an empty one or one over [`MAX_QUERY_CHARS`] characters is
    /// `refused`. Both services are asked at the same time and their results take turns,
    /// Openverse first. When one service fails, its results are left out and `problems` says so;
    /// when both fail, the search fails with Openverse's error.
    pub async fn search(&self, query: &str, page: u32) -> Result<SearchPage> {
        let query = query.trim();
        if query.is_empty() || query.chars().count() > MAX_QUERY_CHARS {
            return Err(refused(BAD_QUERY));
        }
        let page = page.max(1);
        let openverse_url = openverse::search_url(&self.openverse_api, query, page);
        let commons_url = commons::search_url(&self.commons_api, query, page);
        let (openverse, commons) = tokio::join!(
            async {
                let answer = self
                    .ask(&self.openverse, &openverse_url, MAX_API_BYTES)
                    .await?;
                openverse::parse_search(&answer)
            },
            async {
                let answer = self
                    .ask(&self.wikimedia, &commons_url, MAX_API_BYTES)
                    .await?;
                commons::parse_search(&answer)
            },
        );
        combine(openverse, commons)
    }

    /// Fetches a result's thumbnail. The link must be an Openverse thumbnail
    /// (`https://api.openverse.org/v1/images/<id>/thumb/`) or on `upload.wikimedia.org` or
    /// `thumb.wikimedia.org` over `https` (or on the automation origin), and the bytes must be a
    /// picture; anything else is `refused`. It is fetched with the client of the service it
    /// belongs to.
    pub async fn thumbnail(&self, url: &str) -> Result<Vec<u8>> {
        let url = Url::parse(url.trim()).map_err(|_| refused(NOT_A_LINK))?;
        let service = self.service_for(&url).ok_or_else(|| refused(NOT_A_LINK))?;
        let bytes = self.ask(service, &url, MAX_THUMBNAIL_BYTES).await?;
        if sniff(&bytes).is_some_and(FileKind::is_image) {
            Ok(bytes)
        } else {
            Err(refused(NOT_A_PICTURE))
        }
    }

    /// Asks Commons for the link of a file's rendering at [`COMMONS_PICK_WIDTH`] pixels. The title
    /// must be a `File:` title of at most 255 characters, and the link must be on
    /// `upload.wikimedia.org` or `thumb.wikimedia.org` (or on the automation origin); anything
    /// else is `refused`.
    pub async fn commons_file_url(&self, title: &str) -> Result<Url> {
        let valid = title
            .strip_prefix("File:")
            .is_some_and(|name| !name.trim().is_empty())
            && title.chars().count() <= MAX_FILE_TITLE_CHARS
            // `|` would ask for more than one title.
            && !title.contains('|')
            && !title.chars().any(char::is_control);
        if !valid {
            return Err(refused(NOT_A_LINK));
        }
        let request = commons::file_url(&self.commons_api, title);
        let answer = self.ask(&self.wikimedia, &request, MAX_API_BYTES).await?;
        let file = commons::parse_file(&answer)?;
        if self.config.is_automation(&file) || is_wikimedia_file(&file) {
            Ok(file)
        } else {
            Err(refused(NOT_A_LINK))
        }
    }

    /// Downloads a file on Wikimedia's hosts into `sink`, taking what `accept` allows: the link
    /// [`Self::commons_file_url`] gave, or any link for which [`is_wikimedia_link`] holds. It is
    /// fetched with Wikimedia's client and within Wikimedia's limits: one of its slots is held for
    /// the whole download, and a busy answer leaves Wikimedia alone for the wait it asked for.
    pub async fn download_wikimedia(
        &self,
        url: &Url,
        accept: Accept,
        sink: &mut dyn Sink,
        progress: &(dyn Fn(u64, Option<u64>) + Send + Sync),
        cancel: &Cancel,
    ) -> Result<Downloaded> {
        let service = &self.wikimedia;
        let _slot = service.gate.enter(&self.now).await?;
        match download(
            &service.client,
            &self.config,
            url,
            accept,
            Limits::default(),
            sink,
            progress,
            cancel,
        )
        .await
        {
            Err(error) if error.code == ErrorCode::Busy => Err(service
                .gate
                .note_busy((self.now)(), error.retry_after_seconds)),
            downloaded => downloaded,
        }
    }

    /// The service a thumbnail link belongs to, or `None` when it is not a thumbnail link of
    /// either service. On the automation origin, paths under `/commons/` belong to Wikimedia and
    /// the rest to Openverse.
    fn service_for(&self, url: &Url) -> Option<&Service> {
        if self.config.is_automation(url) {
            return Some(if url.path().starts_with("/commons/") {
                &self.wikimedia
            } else {
                &self.openverse
            });
        }
        if is_wikimedia_file(url) {
            return Some(&self.wikimedia);
        }
        let openverse = is_plain_https(url)
            && url.host_str() == Some(OPENVERSE_HOST)
            && is_openverse_thumbnail(url);
        openverse.then_some(&self.openverse)
    }

    /// Sends one request to a service with its client, keeping to its limits (see [`Gate`]). A
    /// busy answer leaves the service alone for the wait it asked for.
    async fn ask(&self, service: &Service, url: &Url, max_bytes: u64) -> Result<Vec<u8>> {
        let _slot = service.gate.enter(&self.now).await?;
        match get_bytes(&service.client, &self.config, url, max_bytes).await {
            Err(error) if error.code == ErrorCode::Busy => Err(service
                .gate
                .note_busy((self.now)(), error.retry_after_seconds)),
            answer => answer,
        }
    }
}

/// Puts two services' answers together into one page. A service that failed adds a problem; when
/// both failed, Openverse's error is the search's.
fn combine(openverse: Result<Found>, commons: Result<Found>) -> Result<SearchPage> {
    let mut problems = Vec::new();
    let mut take = |found: Result<Found>, source: Source| {
        found.unwrap_or_else(|error| {
            problems.push(problem(source, &error));
            (Vec::new(), false)
        })
    };
    let (openverse, commons) = match (openverse, commons) {
        (Err(error), Err(_)) => return Err(error),
        (openverse, commons) => (
            take(openverse, Source::Openverse),
            take(commons, Source::Commons),
        ),
    };
    Ok(SearchPage {
        results: interleave(openverse.0, commons.0),
        more: openverse.1 || commons.1,
        problems,
    })
}

/// The sentence shown when a service could not answer a search. A busy service's is the one its
/// gate gave, which names it and says when to try again.
fn problem(source: Source, error: &StorageError) -> String {
    if error.code == ErrorCode::Busy {
        return error.message.clone();
    }
    let other = match source {
        Source::Openverse => Source::Commons,
        Source::Commons => Source::Openverse,
    };
    format!(
        "{} could not be reached. Showing {} only.",
        source.name(),
        other.name()
    )
}

/// Takes results in turns, one from `first` then one from `second`, then the rest of the longer.
fn interleave(first: Vec<ImageResult>, second: Vec<ImageResult>) -> Vec<ImageResult> {
    let mut merged = Vec::with_capacity(first.len() + second.len());
    let (mut first, mut second) = (first.into_iter(), second.into_iter());
    loop {
        match (first.next(), second.next()) {
            (None, None) => return merged,
            (one, other) => merged.extend(one.into_iter().chain(other)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::testing::{Body, Route, Server, file, redirect, start, status, streamed};
    use crate::net::{API_USER_AGENT, NetConfig};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    const OPENVERSE: &[u8] = include_bytes!("../../tests/fixtures/sources/openverse-search.json");
    const COMMONS: &[u8] = include_bytes!("../../tests/fixtures/sources/commons-search.json");
    const COMMONS_FILE: &[u8] = include_bytes!("../../tests/fixtures/sources/commons-file.json");
    const OPENVERSE_PATH: &str = "/openverse/v1/images/";
    const COMMONS_PATH: &str = "/commons/w/api.php";

    const QUERY_SENTENCE: &str = "Type what to look for, in at most 200 characters.";
    const NOT_A_LINK: &str = "This is not a link the app can read.";

    fn json(path: &'static str, bytes: &[u8]) -> Route {
        file(path, "application/json", bytes.to_vec())
    }

    fn jpeg() -> Vec<u8> {
        let mut bytes = b"\xff\xd8\xff\xe0\0\x10JFIF\0".to_vec();
        bytes.resize(200, 7);
        bytes
    }

    fn sources(server: &Server) -> Sources {
        let mut config = NetConfig::new(Some(server.origin.as_str()));
        config.stall_timeout = Duration::from_secs(2);
        Sources::new(config).unwrap()
    }

    /// A clock the test moves by hand, and a way to move it.
    fn hand_clock(sources: &mut Sources) -> Arc<Mutex<Duration>> {
        let start = Instant::now();
        let offset = Arc::new(Mutex::new(Duration::ZERO));
        let read = Arc::clone(&offset);
        sources.now = Arc::new(move || start + *read.lock().unwrap());
        offset
    }

    fn assert_refused(error: &StorageError, message: &str) {
        assert_eq!(error.code, ErrorCode::Refused, "{}", error.message);
        assert_eq!(error.message, message);
    }

    #[tokio::test]
    async fn search_interleaves_both_sources() {
        let server = start(vec![
            json(OPENVERSE_PATH, OPENVERSE),
            json(COMMONS_PATH, COMMONS),
        ])
        .await;
        let page = sources(&server)
            .search("  mountain lake ", 0)
            .await
            .unwrap();
        let order: Vec<_> = page.results.iter().map(|result| result.source).collect();
        use Source::{Commons as C, Openverse as O};
        assert_eq!(order, [O, C, O, C, O, C, C, C]);
        assert_eq!(page.results[0].id, "573b07f3-c0ae-4b7b-9f69-426f28422aa8");
        assert_eq!(page.results[1].id, "File:Jokulsarlon lake, Iceland.jpg");
        assert!(page.more);
        assert!(page.problems.is_empty());

        let user_agent = format!(
            "\r\nuser-agent: {}\r\n",
            API_USER_AGENT.to_ascii_lowercase()
        );
        let openverse = server.requests_for(OPENVERSE_PATH);
        let commons = server.requests_for(COMMONS_PATH);
        assert_eq!((openverse.len(), commons.len()), (1, 1));
        for request in [&openverse[0], &commons[0]] {
            assert!(
                request.to_ascii_lowercase().contains(&user_agent),
                "{request}"
            );
        }
        // The query is trimmed and page 0 is page 1.
        assert!(
            openverse[0].contains("q=mountain+lake&"),
            "{}",
            openverse[0]
        );
        assert!(openverse[0].contains("&page=1&"), "{}", openverse[0]);
        assert!(
            commons[0].contains("gsrsearch=mountain+lake&"),
            "{}",
            commons[0]
        );
        assert!(commons[0].contains("&gsroffset=0&"), "{}", commons[0]);
    }

    #[tokio::test]
    async fn search_refuses_an_empty_or_overlong_query() {
        let server = start(vec![
            json(OPENVERSE_PATH, OPENVERSE),
            json(COMMONS_PATH, COMMONS),
        ])
        .await;
        let sources = sources(&server);
        for query in [
            "  ".to_string(),
            "x".repeat(201),
            format!(" {} ", "é".repeat(201)),
        ] {
            let error = sources.search(&query, 1).await.unwrap_err();
            assert_refused(&error, QUERY_SENTENCE);
        }
        assert!(server.log.lock().unwrap().is_empty());
        // Two hundred characters, with spaces around them, are searched.
        let query = format!("  {}  ", "é".repeat(200));
        assert_eq!(sources.search(&query, 1).await.unwrap().results.len(), 8);
    }

    #[tokio::test]
    async fn search_keeps_the_other_source_when_one_fails() {
        let server = start(vec![
            status(OPENVERSE_PATH, 500, Vec::new()),
            json(COMMONS_PATH, COMMONS),
        ])
        .await;
        let page = sources(&server).search("lake", 1).await.unwrap();
        assert_eq!(page.results.len(), 5);
        assert!(
            page.results
                .iter()
                .all(|result| result.source == Source::Commons)
        );
        assert!(page.more);
        assert_eq!(
            page.problems,
            ["Openverse could not be reached. Showing Wikimedia Commons only."]
        );

        // The mirror case, with an answer that cannot be read.
        let server = start(vec![
            json(OPENVERSE_PATH, OPENVERSE),
            file(COMMONS_PATH, "text/html", b"<html>busy</html>".to_vec()),
        ])
        .await;
        let page = sources(&server).search("lake", 1).await.unwrap();
        assert_eq!(page.results.len(), 3);
        assert_eq!(
            page.problems,
            ["Wikimedia Commons could not be reached. Showing Openverse only."]
        );
    }

    #[tokio::test]
    async fn search_fails_when_both_sources_fail() {
        let server = start(vec![
            status(OPENVERSE_PATH, 500, Vec::new()),
            status(COMMONS_PATH, 502, Vec::new()),
        ])
        .await;
        let error = sources(&server).search("lake", 1).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::Network);
        assert_eq!(error.message, "The site answered with an error (500).");
    }

    #[tokio::test]
    async fn a_busy_source_is_left_alone_until_retry_after() {
        let server = start(vec![
            status(
                OPENVERSE_PATH,
                429,
                vec![("Retry-After", "120".to_string())],
            ),
            json(COMMONS_PATH, COMMONS),
        ])
        .await;
        let mut sources = sources(&server);
        let clock = hand_clock(&mut sources);
        let busy = ["Openverse is busy. Try again in a minute."];

        // Two minutes is more than a minute or so.
        let page = sources.search("lake", 1).await.unwrap();
        assert_eq!(page.problems, ["Openverse is busy. Try again later."]);
        assert_eq!(page.results.len(), 5);
        assert_eq!(server.requests_to(OPENVERSE_PATH), 1);

        // Within the wait, no request goes to Openverse; Commons is still asked.
        *clock.lock().unwrap() = Duration::from_secs(119);
        let page = sources.search("lake", 2).await.unwrap();
        assert_eq!(page.problems, busy);
        assert_eq!(page.results.len(), 5);
        assert_eq!(server.requests_to(OPENVERSE_PATH), 1);
        assert_eq!(server.requests_to(COMMONS_PATH), 2);
        // A thumbnail from the busy service waits too.
        let thumbnail = server.origin.join("/thumb.jpg").unwrap();
        let error = sources.thumbnail(thumbnail.as_str()).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::Busy);
        assert_eq!(error.message, busy[0]);
        assert_eq!(server.requests_to("/thumb.jpg"), 0);

        // Once the wait has passed, Openverse is asked again.
        *clock.lock().unwrap() = Duration::from_secs(121);
        sources.search("lake", 1).await.unwrap();
        assert_eq!(server.requests_to(OPENVERSE_PATH), 2);
    }

    #[tokio::test]
    async fn when_both_sources_are_busy_the_search_fails_naming_openverse() {
        let server = start(vec![
            status(OPENVERSE_PATH, 429, Vec::new()),
            status(COMMONS_PATH, 503, vec![("Retry-After", "30".to_string())]),
        ])
        .await;
        let sources = sources(&server);
        let error = sources.search("lake", 1).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::Busy);
        assert_eq!(error.message, "Openverse is busy. Try again in a minute.");
        // Commons alone being busy is a problem, not a failure: here both stay blocked, so the
        // second search fails the same way without a request.
        let error = sources.search("lake", 1).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::Busy);
        assert_eq!(server.requests_to(OPENVERSE_PATH), 1);
        assert_eq!(server.requests_to(COMMONS_PATH), 1);
    }

    #[tokio::test]
    async fn a_redirect_off_the_services_hosts_is_refused() {
        let elsewhere = start(vec![file("/thumb.jpg", "image/jpeg", jpeg())]).await;
        let off_host = elsewhere.origin.join("/thumb.jpg").unwrap();
        let server = start(vec![
            redirect("/go.jpg", off_host.as_str()),
            redirect("/commons/go.jpg", off_host.as_str()),
            redirect("/same.jpg", "/thumb.jpg"),
            file("/thumb.jpg", "image/jpeg", jpeg()),
        ])
        .await;
        let sources = sources(&server);
        for path in ["/go.jpg", "/commons/go.jpg"] {
            let link = server.origin.join(path).unwrap();
            let error = sources.thumbnail(link.as_str()).await.unwrap_err();
            assert_refused(&error, NOT_A_LINK);
        }
        assert_eq!(elsewhere.requests_to("/thumb.jpg"), 0);
        // A redirect within the service's own hosts is followed.
        let same = server.origin.join("/same.jpg").unwrap();
        assert_eq!(sources.thumbnail(same.as_str()).await.unwrap(), jpeg());
    }

    #[test]
    fn an_openverse_thumbnail_link_must_be_a_thumbnail() {
        let sources = Sources::new(NetConfig::new(None)).unwrap();
        let belongs = |link: &str| sources.service_for(&Url::parse(link).unwrap()).is_some();
        assert!(belongs(
            "https://api.openverse.org/v1/images/f9812900-83f8-49a6-9d86-f2185f64e142/thumb/"
        ));
        for link in [
            "https://api.openverse.org/v1/images/?q=lake",
            "https://api.openverse.org/v1/images/abc/",
            "https://api.openverse.org/v1/images/abc/thumb",
            "https://api.openverse.org/v1/images/a/b/thumb/",
            "https://api.openverse.org/v1/images//thumb/",
            "https://api.openverse.org/v1/audio/abc/thumb/",
            "https://api.openverse.org/v1/images/a%2Fb/thumb/",
        ] {
            assert!(!belongs(link), "{link}");
        }
        // Wikimedia's file hosts take any path.
        assert!(belongs(
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a5/x.jpg/330px-x.jpg"
        ));
    }

    #[test]
    fn a_commons_link_goes_through_wikimedia_and_is_followed_to_its_file_hosts_only() {
        let parsed = |url: &str| Url::parse(url).unwrap();
        let special = parsed("https://commons.wikimedia.org/wiki/Special:FilePath/Lake.jpg");
        assert!(is_wikimedia_link(&special));
        // A thumbnail or a Commons pick's file must still be on a file host.
        assert!(!is_wikimedia_file(&special));
        for url in [
            "https://upload.wikimedia.org/a.jpg",
            "https://thumb.wikimedia.org/a.jpg",
        ] {
            assert!(is_wikimedia_link(&parsed(url)), "{url}");
            assert!(is_wikimedia_file(&parsed(url)), "{url}");
        }
        for url in [
            "https://commons.wikimedia.org.example.com/wiki/Special:FilePath/Lake.jpg",
            "https://commons.wikimedia.org:8443/a.jpg",
            "http://commons.wikimedia.org/a.jpg",
            "https://user@commons.wikimedia.org/a.jpg",
            "https://en.wikipedia.org/wiki/Special:FilePath/Lake.jpg",
        ] {
            assert!(!is_wikimedia_link(&parsed(url)), "{url}");
        }

        // Wikimedia's client follows the redirect from commons.wikimedia.org to its file hosts,
        // and to nothing else.
        assert_eq!(
            WIKIMEDIA_HOSTS,
            [
                "commons.wikimedia.org",
                "upload.wikimedia.org",
                "thumb.wikimedia.org"
            ]
        );
        let config = NetConfig::new(None);
        let hop = |url: &str| config.check_pinned(&parsed(url), WIKIMEDIA_HOSTS);
        assert!(hop("https://upload.wikimedia.org/wikipedia/commons/a/a5/Lake.jpg").is_ok());
        for url in [
            "https://example.com/Lake.jpg",
            "https://upload.wikimedia.org.example.com/Lake.jpg",
            "https://api.openverse.org/v1/images/",
            "https://en.wikipedia.org/wiki/Lake.jpg",
            "http://upload.wikimedia.org/Lake.jpg",
        ] {
            assert_refused(&hop(url).unwrap_err(), NOT_A_LINK);
        }
    }

    #[tokio::test]
    async fn thumbnail_takes_only_the_services_hosts() {
        let server = start(vec![
            file("/thumb.jpg", "image/jpeg", jpeg()),
            file(
                "/page.html",
                "image/jpeg",
                b"<!DOCTYPE html><html></html>".to_vec(),
            ),
        ])
        .await;
        let sources = sources(&server);
        for link in [
            "https://example.com/t.jpg",
            "http://api.openverse.org/v1/images/x/thumb/",
            "https://api.openverse.org:8443/v1/images/x/thumb/",
            "https://upload.wikimedia.org.example.com/x.jpg",
            "not a link",
        ] {
            let error = sources.thumbnail(link).await.unwrap_err();
            assert_refused(&error, NOT_A_LINK);
        }
        let thumbnail = server.origin.join("/thumb.jpg").unwrap();
        assert_eq!(sources.thumbnail(thumbnail.as_str()).await.unwrap(), jpeg());
        let page = server.origin.join("/page.html").unwrap();
        let error = sources.thumbnail(page.as_str()).await.unwrap_err();
        assert_refused(&error, "The picture could not be shown.");
    }

    #[tokio::test]
    async fn thumbnails_keep_to_each_services_limit() {
        // Each answer holds its connection open a while after its bytes, so the calls overlap.
        let slow = || Body::Pieces(vec![jpeg()], Duration::from_millis(300));
        // Under the automation origin, paths under /commons/ count as Wikimedia's.
        for (path, limit) in [("/slow.jpg", 4), ("/commons/slow.jpg", 3)] {
            let server = start(vec![streamed(path, slow())]).await;
            let sources = Arc::new(sources(&server));
            let mut calls = tokio::task::JoinSet::new();
            for _ in 0..6 {
                let sources = Arc::clone(&sources);
                let link = server.origin.join(path).unwrap();
                calls.spawn(async move { sources.thumbnail(link.as_str()).await });
            }
            while let Some(call) = calls.join_next().await {
                assert_eq!(call.unwrap().unwrap(), jpeg());
            }
            assert_eq!(server.requests_to(path), 6);
            // At most the limit, and more than one at a time, whatever the machine's speed.
            let peak = server.peak_in_flight();
            assert!((2..=limit).contains(&peak), "{path}: {peak}");
        }
    }

    #[tokio::test]
    async fn commons_file_url_takes_only_file_titles_and_wikimedia_hosts() {
        let server = start(vec![json(COMMONS_PATH, COMMONS_FILE)]).await;
        let sources = sources(&server);
        let too_long = format!("File:{}", "a".repeat(251));
        for title in [
            "Main Page",
            "File:",
            "File:A.jpg|File:B.jpg",
            too_long.as_str(),
        ] {
            let error = sources.commons_file_url(title).await.unwrap_err();
            assert_refused(&error, NOT_A_LINK);
        }
        assert!(server.log.lock().unwrap().is_empty());
        let longest = format!("File:{}", "a".repeat(250));
        assert!(sources.commons_file_url(&longest).await.is_ok());

        let url = sources
            .commons_file_url("File:LTO-3 cartridge memory chip.jpg")
            .await
            .unwrap();
        assert_eq!(url.host_str(), Some("thumb.wikimedia.org"));
        let request = server.requests_for(COMMONS_PATH).pop().unwrap();
        assert!(
            request.contains("titles=File%3ALTO-3+cartridge+memory+chip.jpg&"),
            "{request}"
        );
        assert!(request.contains("&iiurlwidth=1920 "), "{request}");

        let elsewhere = br#"{"query": {"pages": [{"title": "File:X.jpg",
            "imageinfo": [{"thumburl": "https://example.com/x.jpg"}]}]}}"#;
        let server = start(vec![json(COMMONS_PATH, elsewhere)]).await;
        let error = self::sources(&server)
            .commons_file_url("File:X.jpg")
            .await
            .unwrap_err();
        assert_refused(&error, NOT_A_LINK);
    }

    #[test]
    fn results_serialise_to_the_interfaces_shape() {
        let (results, more) = commons::parse_search(COMMONS).unwrap();
        let page = SearchPage {
            results: results.into_iter().take(1).collect(),
            more,
            problems: vec!["Openverse is busy. Try again in a minute.".to_string()],
        };
        let json = serde_json::to_value(&page).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "results": [{
                    "source": "commons",
                    "id": "File:Jokulsarlon lake, Iceland.jpg",
                    "title": "Jokulsarlon lake, Iceland",
                    "creator": "Kenny Muir",
                    "licence": "CC BY 2.0",
                    "credit": "Kenny Muir · CC BY 2.0",
                    "attribution": "\"Jokulsarlon lake, Iceland\" by Kenny Muir. Licence: CC BY 2.0 (https://creativecommons.org/licenses/by/2.0). Source: https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg",
                    "landingUrl": "https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg",
                    "thumbnailUrl": "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a5/Jokulsarlon_lake%2C_Iceland.jpg/330px-Jokulsarlon_lake%2C_Iceland.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
                    "width": 2921,
                    "height": 1931,
                    "pick": {"kind": "commons", "title": "File:Jokulsarlon lake, Iceland.jpg"}
                }],
                "more": true,
                "problems": ["Openverse is busy. Try again in a minute."]
            })
        );
        let (results, _) = openverse::parse_search(OPENVERSE).unwrap();
        let json = serde_json::to_value(&results[1]).unwrap();
        assert_eq!(json["source"], "openverse");
        assert_eq!(
            json["pick"],
            serde_json::json!({"kind": "openverse", "url": "https://live.staticflickr.com/4459/37504444722_f8220066f5_b.jpg"})
        );
        // A creator that is not known is null.
        let ragged = br#"{"results": [{"id": "a", "license": "cc0", "url": "https://e.org/a.jpg", "thumbnail": "https://e.org/t", "foreign_landing_url": "https://e.org/a"}]}"#;
        let (results, _) = openverse::parse_search(ragged).unwrap();
        assert_eq!(
            serde_json::to_value(&results[0]).unwrap()["creator"],
            serde_json::Value::Null
        );
        // A link to fetch travels both ways.
        let link: FetchFrom =
            serde_json::from_str(r#"{"kind": "link", "url": "https://e.org/a.mp4"}"#).unwrap();
        assert_eq!(
            link,
            FetchFrom::Link {
                url: "https://e.org/a.mp4".into()
            }
        );
        assert_eq!(
            serde_json::to_value(&link).unwrap(),
            serde_json::json!({"kind": "link", "url": "https://e.org/a.mp4"})
        );
    }
}
