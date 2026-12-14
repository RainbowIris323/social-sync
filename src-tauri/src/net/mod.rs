//! The one guarded way the app fetches from other sites.
//!
//! Every request goes through a client from [`NetConfig::client`] and is checked the same way: the
//! link must be `https`, every address its host resolves to must be public, each redirect is
//! checked again and at most [`MAX_REDIRECTS`] are followed. [`download`] adds the size caps, the
//! file kind decided from the first bytes, cancelling and the stall time-out.
//!
//! Scripts that drive the built app can name one loopback origin in [`AUTOMATION_ORIGIN_VAR`];
//! links to exactly that origin skip the checks, so a local test server can stand in for the
//! internet.

pub mod address;
pub mod download;
pub mod sniff;
#[cfg(test)]
pub(crate) mod testing;

use crate::storage::{ErrorCode, Result, StorageError};
use address::{PublicResolver, is_public};
use reqwest::Url;
use reqwest::redirect::Policy;
use std::net::IpAddr;
use std::sync::Arc;
use std::time::Duration;

/// The environment variable that names the automation origin, `http://127.0.0.1:<port>`.
pub const AUTOMATION_ORIGIN_VAR: &str = "SOCIAL_SYNC_AUTOMATION_ORIGIN";

/// The user agent sent to the image services' APIs and their file hosts, with the contact address
/// Wikimedia's policy asks for.
pub const API_USER_AGENT: &str = concat!(
    "SocialSync/",
    env!("CARGO_PKG_VERSION"),
    " (https://github.com/RainbowIris323/social-sync)"
);

/// The user agent sent to every other host.
pub const FETCH_USER_AGENT: &str = concat!("SocialSync/", env!("CARGO_PKG_VERSION"));

/// The most redirects one request follows.
pub const MAX_REDIRECTS: usize = 5;

/// The largest image fetched, in bytes (40 MiB).
pub const MAX_IMAGE_BYTES: u64 = 41_943_040;

/// The largest video fetched, in bytes (2 GiB).
pub const MAX_VIDEO_BYTES: u64 = 2_147_483_648;

/// The largest search-result thumbnail fetched, in bytes.
pub const MAX_THUMBNAIL_BYTES: u64 = 2_097_152;

/// The largest API answer read, in bytes.
pub const MAX_API_BYTES: u64 = 2_097_152;

const NOT_HTTPS: &str = "Only links that start with https:// can be fetched.";
const NOT_A_LINK: &str = "This is not a link the app can read.";
const PRIVATE_ADDRESS: &str =
    "This link points to a private network address, which the app does not fetch.";
const TOO_MANY_REDIRECTS: &str = "This link redirects too many times.";
const UNREACHABLE: &str = "The site could not be reached. Check the link and your connection.";

/// A `refused` error with a sentence.
fn refused(message: &str) -> StorageError {
    StorageError::new(ErrorCode::Refused, message)
}

/// The refusal for a host that is, or resolves to, a non-public address.
fn private_address() -> StorageError {
    refused(PRIVATE_ADDRESS)
}

/// The `network` error for a site that could not be reached or stopped sending.
fn unreachable() -> StorageError {
    StorageError::new(ErrorCode::Network, UNREACHABLE)
}

/// Turns a failed request into a storage error. A refusal raised by the redirect policy or the
/// resolver travels inside reqwest's error as its source, and comes back out unchanged; anything
/// else means the site could not be reached.
fn from_reqwest(error: &reqwest::Error) -> StorageError {
    let mut cause: Option<&(dyn std::error::Error + 'static)> = Some(error);
    while let Some(current) = cause {
        if let Some(refusal) = current.downcast_ref::<StorageError>() {
            return refusal.clone();
        }
        cause = current.source();
    }
    unreachable()
}

/// Reads the automation origin from the value of [`AUTOMATION_ORIGIN_VAR`]. Only an origin of the
/// form `http://127.0.0.1:<port>`, with nothing after it, is taken.
pub fn parse_automation_origin(value: &str) -> Option<Url> {
    let url = Url::parse(value).ok()?;
    let bare = url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none()
        && url.username().is_empty()
        && url.password().is_none();
    let loopback = url.scheme() == "http" && url.host_str() == Some("127.0.0.1");
    (loopback && url.port().is_some() && bare).then_some(url)
}

/// What every request shares: the automation origin and the time-outs.
#[derive(Debug, Clone)]
pub struct NetConfig {
    /// The one loopback origin that skips the checks, for scripts that drive the built app.
    pub automation_origin: Option<Url>,
    /// How long a connection may take to open.
    pub connect_timeout: Duration,
    /// How long a site may send nothing. It bounds the whole wait for the answer's headers (the
    /// request's `send()`, from connecting to the status line, redirects included) as well as each
    /// gap between two pieces of the body; it is not a limit on the whole download.
    pub stall_timeout: Duration,
}

impl NetConfig {
    /// Creates the configuration from the value of [`AUTOMATION_ORIGIN_VAR`], if set, with a
    /// connect time-out of 10 seconds and a stall time-out of 30 seconds (which also covers the
    /// whole wait for the answer's headers; see [`Self::stall_timeout`]). A value that is not a
    /// loopback origin is ignored.
    pub fn new(automation_origin: Option<&str>) -> Self {
        Self {
            automation_origin: automation_origin.and_then(parse_automation_origin),
            connect_timeout: Duration::from_secs(10),
            stall_timeout: Duration::from_secs(30),
        }
    }

    /// Checks what a link shows by itself: an `https` scheme, no user name or password, a host,
    /// and, when the host is written as an address, a public one. A host name is judged later,
    /// when the client resolves it. Links to the automation origin pass.
    pub fn check_url(&self, url: &Url) -> Result<()> {
        if self.is_automation(url) {
            return Ok(());
        }
        if url.scheme() != "https" {
            return Err(refused(NOT_HTTPS));
        }
        if !url.username().is_empty() || url.password().is_some() {
            return Err(refused(NOT_A_LINK));
        }
        let host = url.host_str().ok_or_else(|| refused(NOT_A_LINK))?;
        // An IPv6 host is written in brackets; the URL parser has already turned any other
        // spelling of an address into the plain one.
        let literal = host.trim_start_matches('[').trim_end_matches(']');
        match literal.parse::<IpAddr>() {
            Ok(ip) if !is_public(ip) => Err(private_address()),
            _ => Ok(()),
        }
    }

    /// Whether a link is on the automation origin: the same scheme, host and port, and no user
    /// name or password.
    pub fn is_automation(&self, url: &Url) -> bool {
        self.automation_origin.as_ref().is_some_and(|origin| {
            url.origin() == origin.origin() && url.username().is_empty() && url.password().is_none()
        })
    }

    /// Checks one redirect of a client pinned to `hosts`: the link must be `https` on the default
    /// port, with no user name or password, on one of `hosts`, or be on the automation origin, and
    /// must pass [`Self::check_url`]. Any other link is refused as not a link the app can read.
    pub(crate) fn check_pinned(&self, url: &Url, hosts: &[&str]) -> Result<()> {
        let on_hosts = url.scheme() == "https"
            && url.port().is_none()
            && url.username().is_empty()
            && url.password().is_none()
            && url.host_str().is_some_and(|host| hosts.contains(&host));
        if !on_hosts && !self.is_automation(url) {
            return Err(refused(NOT_A_LINK));
        }
        self.check_url(url)
    }

    /// Builds a client that sends `user_agent`, keeps no cookies and uses no proxy, gives up on a
    /// connection after the connect time-out, follows at most [`MAX_REDIRECTS`] redirects that
    /// each pass [`Self::check_url`] and never send the previous link as `Referer`, and connects
    /// only to public addresses.
    pub fn client(&self, user_agent: &str) -> Result<reqwest::Client> {
        self.build_client(user_agent, None)
    }

    /// Builds a client like [`Self::client`] for one service, whose redirects are followed only
    /// to `hosts` over `https` on the default port (or to the automation origin). A redirect
    /// anywhere else is refused, so the service's user agent never reaches another host.
    pub fn client_for_hosts(
        &self,
        user_agent: &str,
        hosts: &'static [&'static str],
    ) -> Result<reqwest::Client> {
        self.build_client(user_agent, Some(hosts))
    }

    /// Builds a client; with `hosts`, its redirects are pinned to them.
    fn build_client(
        &self,
        user_agent: &str,
        hosts: Option<&'static [&'static str]>,
    ) -> Result<reqwest::Client> {
        let config = self.clone();
        let redirects = Policy::custom(move |attempt| {
            // `previous` holds the first link and every redirect followed so far.
            if attempt.previous().len() > MAX_REDIRECTS {
                return attempt.error(refused(TOO_MANY_REDIRECTS));
            }
            let checked = match hosts {
                Some(hosts) => config.check_pinned(attempt.url(), hosts),
                None => config.check_url(attempt.url()),
            };
            match checked {
                Ok(()) => attempt.follow(),
                Err(refusal) => attempt.error(refusal),
            }
        });
        // A proxy would resolve the host itself, out of the resolver's sight.
        reqwest::Client::builder()
            .user_agent(user_agent)
            .connect_timeout(self.connect_timeout)
            .redirect(redirects)
            // The link may carry tokens in its query; the next site has no need to see it.
            .referer(false)
            .dns_resolver(Arc::new(PublicResolver))
            .no_proxy()
            .build()
            .map_err(|error| {
                StorageError::new(
                    ErrorCode::Network,
                    format!("The app could not set up its connections: {error}"),
                )
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_automation_origin_takes_only_a_loopback_origin_with_a_port() {
        assert!(parse_automation_origin("http://127.0.0.1:8123").is_some());
        for bad in [
            "http://localhost:8123",
            "https://127.0.0.1:8123",
            "http://127.0.0.1",
            "http://127.0.0.1:8123/x",
            "http://127.0.0.1:8123/?a=1",
            "http://192.168.0.2:80",
            "",
        ] {
            assert!(parse_automation_origin(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn check_url_refuses_what_is_not_a_public_https_link() {
        let config = NetConfig::new(None);
        let refused = |url: &str| config.check_url(&Url::parse(url).unwrap()).unwrap_err();
        assert_eq!(
            refused("http://example.com/a.png").message,
            "Only links that start with https:// can be fetched."
        );
        assert_eq!(
            refused("ftp://example.com/a.png").message,
            "Only links that start with https:// can be fetched."
        );
        assert_eq!(
            refused("https://user:pw@example.com/a.png").message,
            "This is not a link the app can read."
        );
        for private in [
            "https://127.0.0.1/a.png",
            "https://[::1]/a.png",
            "https://192.168.1.5/a.png",
        ] {
            let error = refused(private);
            assert_eq!(error.code, ErrorCode::Refused);
            assert_eq!(
                error.message,
                "This link points to a private network address, which the app does not fetch."
            );
        }
        assert!(
            config
                .check_url(&Url::parse("https://example.com/a.png").unwrap())
                .is_ok()
        );
    }

    #[test]
    fn a_pinned_client_follows_only_its_own_hosts() {
        let config = NetConfig::new(Some("http://127.0.0.1:8123"));
        let hosts = &["thumb.wikimedia.org", "upload.wikimedia.org"];
        let hop = |url: &str| config.check_pinned(&Url::parse(url).unwrap(), hosts);
        assert!(hop("https://thumb.wikimedia.org/a.jpg").is_ok());
        assert!(hop("https://upload.wikimedia.org/a.jpg").is_ok());
        assert!(hop("http://127.0.0.1:8123/elsewhere.jpg").is_ok());
        for off in [
            "https://example.com/a.jpg",
            "https://api.openverse.org/v1/images/a/thumb/",
            "https://thumb.wikimedia.org:8443/a.jpg",
            "http://thumb.wikimedia.org/a.jpg",
            "https://user@thumb.wikimedia.org/a.jpg",
            "http://127.0.0.1:8124/a.jpg",
            "https://192.168.1.5/a.jpg",
        ] {
            let error = hop(off).unwrap_err();
            assert_eq!(error.code, ErrorCode::Refused, "{off}");
            assert_eq!(
                error.message, "This is not a link the app can read.",
                "{off}"
            );
        }
        assert!(config.client_for_hosts(API_USER_AGENT, hosts).is_ok());
    }

    #[test]
    fn check_url_lets_the_automation_origin_through_and_only_it() {
        let config = NetConfig::new(Some("http://127.0.0.1:8123"));
        assert!(
            config
                .check_url(&Url::parse("http://127.0.0.1:8123/files/card.png").unwrap())
                .is_ok()
        );
        assert!(
            config
                .check_url(&Url::parse("http://127.0.0.1:8124/files/card.png").unwrap())
                .is_err()
        );
        assert!(
            config
                .check_url(&Url::parse("http://example.com/a.png").unwrap())
                .is_err()
        );
    }
}
