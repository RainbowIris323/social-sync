# Milestone 3: Images and Links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The "Add overlay" sheet gains two new ways to bring in a picture or clip: search Openverse and Wikimedia Commons for an image (credit filled in automatically), and fetch a video or image from a direct file link; an image or video can also be pasted or dropped onto the editor.

**Architecture:** Every request to another site is made by the Rust core, never by the interface (the page's content security policy already forbids it). A new `net` module owns one guarded way to fetch (https only, public addresses only, size caps, file type decided from the bytes, cancel and stall time-outs); a `sources` module turns each image service's answer into one `ImageResult` shape; a fetched file lands in the project's media folder through the same `.part` then rename path a copied file uses, and is then probed and judged by the interface exactly as a picked file is. The interface gets two platform seams: `MediaSources` (search, thumbnails) and two new `Storage` methods (`fetchMedia`, `discardMedia`).

**Tech Stack:** Rust (Tauri 2.13 commands, `reqwest` with rustls, `tokio`), TypeScript 6 strict, React 19, zod 4, Vitest 5, Playwright against the built app for the proof.

**Spec:** `docs/superpowers/specs/2026-12-13-social-sync-design.md` (Milestone 3: "Image search plus paste and drag; a clip from a link"), ADR 0004 (image sources) and ADR 0006 (media and project storage). Mockup: `docs/design/mockups/editor.html`, the "Add overlay" sheet.

## Scope decided before this plan

- **In:** image search over Openverse and Wikimedia Commons; a video or image from a direct file link; paste and drop of image and video files; a "Paste an image" button.
- **Out, on purpose:** Pexels (the spec hides it without a key, and Pexels has paused new keys); fetching from video sites with yt-dlp (it needs the maintainer's decision: the standalone program is GPLv3+, it also needs ffmpeg and a JavaScript runtime, and using it on YouTube is against YouTube's terms). A link to a page on a video site is refused with a sentence that says what to do instead.
- **Not in this milestone:** an iOS share extension, search-as-you-type, licence filters in the interface.

## Global Constraints

- Licence: MIT project. **No GPL or LGPL dependency.** Every new crate's licence is checked and added to `THIRD_PARTY_NOTICES.md`.
- **The interface makes no request to another site.** The content security policy in `src-tauri/tauri.conf.json` is not loosened. Thumbnails and files reach the page as bytes from a Tauri command or through the existing asset protocol.
- **No scraping.** Only the documented APIs: `GET https://api.openverse.org/v1/images/` and `https://commons.wikimedia.org/w/api.php`. A search runs only when the person presses Search or "More results". Rate limits are honoured: a `429` or `503` stops requests to that service until its `Retry-After` has passed.
- Automated tests and the proof script make **no request to a real site**. Parsers are tested against the saved responses in `src-tauri/tests/fixtures/sources/`; anything that needs a server uses one on `127.0.0.1` started by the test or the script.
- Storage rules from ADR 0006 hold: a file path never comes from the interface; ids are 1 to 64 characters of `[A-Za-z0-9-]` and are validated in Rust; nothing reads a whole media file into memory (images up to the image cap excepted, as today); a refused file does not stay in the project's folder.
- Fetch rules (exact values): `https` only; every address a host resolves to must be public; at most `5` redirects, each checked the same way; `MAX_IMAGE_BYTES = 41_943_040` (40 MiB); `MAX_VIDEO_BYTES = 2_147_483_648` (2 GiB); `MAX_THUMBNAIL_BYTES = 2_097_152`; `MAX_API_BYTES = 2_097_152`; connect time-out `10 s`; a body that sends nothing for `30 s` fails; the file's kind is decided from its first bytes, never from a header or the link's extension.
- User-Agent: requests to `api.openverse.org`, `commons.wikimedia.org`, `upload.wikimedia.org` and `thumb.wikimedia.org` send `SocialSync/<version> (https://github.com/RainbowIris323/social-sync)` (Wikimedia's policy requires a contact address). Every other host gets `SocialSync/<version>` only.
- Openverse searches always send `license_type=commercial,modification` and `mature=false`.
- Public files and commit messages say "the maintainer", never a person's name; no email address; no machine user-profile or temp paths. The handle appears only in the repository URL and the app identifier.
- Never run `git config`. Never push, merge or force anything; the controller handles the remote.
- Vitest runs from **PowerShell** (`npm test`); it fails from Git Bash. Rust checks: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, all in `src-tauri/`.
- TSDoc on every exported TypeScript item and rustdoc on every public Rust item, in the plain style of the files around them. Interface copy is given in this plan verbatim; use it exactly.
- Project format stays **version 2**: this milestone only adds one optional media field.

## Review Focus

1. **A link to a web page, not a file** (a video site's watch page, a gallery page). Expected: the refusal sentence that says to download the file and use "From file"; nothing is left in the media folder. Pinned in Task 1 (`download_refuses_a_web_page`) and Task 5.
2. **A fetch that is cancelled, stalls, or outlives its sheet.** Expected: Cancel, closing the sheet and leaving the editor each stop it within a second; a silent connection fails after the stall time-out; the `.part` file is removed; the sheet goes back to idle. Pinned in Task 1 (`download_stops_when_cancelled`, `download_fails_when_the_body_stalls`), Task 3 and Task 4.
3. **One image service is down or says "too many requests".** Expected: the other service's results are shown with one plain note; no further request goes to the busy service until `Retry-After` has passed. Pinned in Task 2 (`search_keeps_the_other_source_when_one_fails`, `a_busy_source_is_left_alone_until_retry_after`).
4. **Ragged catalogue records**: no creator, a creator given as HTML, no licence link, a file that is not a picture, a very long creator name. Expected: a sensible credit, never markup on screen, non-pictures left out. Pinned in Task 2's parser tests.
5. **Pasting or dropping the wrong thing**: text, a PDF, several files at once, a drop while a sheet for something else is open. Expected: one plain sentence or nothing at all, never a crash, and the window never navigates to the dropped file. Pinned in Task 7.

## File Structure

```
src-tauri/
  Cargo.toml                         + reqwest, tokio (Task 1)
  src/net/mod.rs                     NetConfig, user agents, limits, client, url checks (Task 1)
  src/net/address.rs                 is_public, the filtering resolver (Task 1)
  src/net/sniff.rs                   file kind from the first bytes (Task 1)
  src/net/download.rs                guarded streaming GET, get_bytes (Task 1)
  src/sources/mod.rs                 ImageResult, FetchFrom, Sources: search, thumbnail, throttle (Task 2)
  src/sources/text.rs                plain_text, credit and attribution lines (Task 2)
  src/sources/openverse.rs           request URL and parser (Task 2)
  src/sources/commons.rs             request URLs and parsers (Task 2)
  src/fetch.rs                       a fetch into a project's media folder (Task 3)
  src/storage/media.rs               + discard (Task 3)
  src/commands.rs, src/lib.rs        + image_search, image_thumbnail, media_fetch, media_fetch_cancel, media_discard
  tests/fixtures/sources/*.json      saved API answers (already committed with this plan)
src/
  project/schema.ts, description.ts  media `attribution`; description lines (Task 4)
  project/links.ts                   parseMediaLink, linkHost (Task 5)
  platform/sources.ts                MediaSources interface and types (Task 4)
  platform/tauriSources.ts, memorySources.ts
  platform/storage.ts, tauriStorage.ts, memoryStorage.ts   + fetchMedia, discardMedia (Task 4)
  features/editor/importFlow.ts      + importFetched; a File in link mode (Task 4)
  features/editor/useMediaFetch.ts   the fetch flow's state (Task 4)
  features/common/Segmented.tsx      the segmented control, shared with the Text sheet (Task 5)
  features/editor/overlay/LinkPane.tsx, ImagesPane.tsx, useThumbnails.ts (Tasks 5, 6)
  features/editor/useIncomingFiles.ts   paste and drop (Task 7)
scripts/lib/stub-sources.mjs, scripts/proof-m3.mjs   (Task 8)
docs/adr/0010-fetching-images-and-links.md, guide, architecture, building, README (Task 9)
```

---

### Task 1: A guarded way to fetch (Rust `net` module)

**Files:**
- Modify: `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs` (`mod net;`), `src-tauri/src/storage/mod.rs` (error codes), `THIRD_PARTY_NOTICES.md`
- Create: `src-tauri/src/net/mod.rs`, `src-tauri/src/net/address.rs`, `src-tauri/src/net/sniff.rs`, `src-tauri/src/net/download.rs` (tests in each file's `#[cfg(test)]` module)

**Interfaces:**
- Consumes: `StorageError`, `ErrorCode`, `Result` from `src-tauri/src/storage/mod.rs`.
- Produces:
  - `ErrorCode::{Refused, Network, Busy, Cancelled}` (serialised `refused`, `network`, `busy`, `cancelled`).
  - `net::AUTOMATION_ORIGIN_VAR: &str = "SOCIAL_SYNC_AUTOMATION_ORIGIN"`, `net::API_USER_AGENT`, `net::FETCH_USER_AGENT`, `net::MAX_REDIRECTS: usize = 5`, `net::MAX_IMAGE_BYTES`, `net::MAX_VIDEO_BYTES`, `net::MAX_THUMBNAIL_BYTES`, `net::MAX_API_BYTES` (values in Global Constraints).
  - `net::parse_automation_origin(value: &str) -> Option<Url>`
  - `net::NetConfig { pub automation_origin: Option<Url>, pub connect_timeout: Duration, pub stall_timeout: Duration }` with `NetConfig::new(automation_origin: Option<&str>) -> Self` (time-outs 10 s and 30 s), `fn check_url(&self, url: &Url) -> Result<()>`, `fn is_automation(&self, url: &Url) -> bool`, `fn client(&self, user_agent: &str) -> Result<reqwest::Client>`.
  - `net::address::is_public(ip: IpAddr) -> bool`
  - `net::sniff::FileKind { Png, Jpeg, Webp, Mp4, Mov, Webm }` with `fn extension(self) -> &'static str` (`png`, `jpg`, `webp`, `mp4`, `mov`, `webm`) and `fn is_image(self) -> bool`; `net::sniff::SNIFF_BYTES: usize = 16`; `net::sniff::sniff(head: &[u8]) -> Option<FileKind>`.
  - `net::download::Accept { Image, Visual }`, `net::download::Limits { pub image_bytes: u64, pub video_bytes: u64 }` with `Default` = the two caps, `net::download::Cancel` (`Clone`; `new()`, `cancel(&self)`, `is_cancelled(&self) -> bool`).
  - `trait net::download::Sink: Send { fn begin(&mut self, kind: FileKind) -> Result<()>; fn write(&mut self, bytes: &[u8]) -> Result<()>; }`
  - `async fn net::download::download(client: &reqwest::Client, config: &NetConfig, url: &Url, accept: Accept, limits: Limits, sink: &mut dyn Sink, progress: &(dyn Fn(u64, Option<u64>) + Send + Sync), cancel: &Cancel) -> Result<Downloaded>` where `Downloaded { pub kind: FileKind, pub bytes: u64 }`.
  - `async fn net::download::get_bytes(client: &reqwest::Client, config: &NetConfig, url: &Url, max_bytes: u64) -> Result<Vec<u8>>`

**Behaviour the tests pin (exact sentences):**

| Condition | Code | Message |
|---|---|---|
| scheme is not `https` (and the URL is not the automation origin) | `refused` | `Only links that start with https:// can be fetched.` |
| URL has a user name or password, or no host | `refused` | `This is not a link the app can read.` |
| host is, or resolves to, a non-public address | `refused` | `This link points to a private network address, which the app does not fetch.` |
| more than 5 redirects | `refused` | `This link redirects too many times.` |
| status is not 2xx | `network` | `The site answered with an error (404).` (the status in brackets) |
| status 429, or 503 with `Retry-After` | `busy` | `The site is busy. Try again in a minute.` |
| first bytes are none of the six kinds | `refused` | `This link is a web page or another kind of file, not a video or image. Download the file yourself, then use From file.` |
| `Accept::Image` and the bytes are a video | `refused` | `This link is a video, not an image.` |
| image larger than `limits.image_bytes` | `refused` | `This image is larger than 40 MB.` |
| video larger than `limits.video_bytes` | `refused` | `This video is larger than 2 GB.` |
| connect failure, DNS failure, time-out, stalled body | `network` | `The site could not be reached. Check the link and your connection.` |
| cancelled | `cancelled` | `The fetch was cancelled.` |

The size sentences name the real caps even when a test passes smaller `Limits`.

- [ ] **Step 1: Add the dependencies and check their licences**

Add `reqwest` with `default-features = false` and only the features needed for rustls with bundled web roots and JSON-free streaming (`Response::chunk` needs no extra feature), and `tokio` with `net`, `sync`, `time`, `macros`, `rt` (Tauri already brings tokio in). Look the current feature names up on docs.rs instead of guessing; prefer the `ring` crypto provider, because `aws-lc-rs` needs CMake and NASM on Windows and may not build for iOS in CI. Do not enable a native-TLS or platform-verifier feature.

Run: `cargo tree -e normal --prefix none -f "{p} {l}" | sort -u` in `src-tauri/` and read the licence column for every crate this step added.
Expected: no `GPL` and no `LGPL` anywhere in the list. Add the new direct crates and any transitive crate whose licence is not MIT or Apache-2.0 (for example ISC, BSD-3-Clause, CDLA-Permissive-2.0, Unicode-3.0, MPL-2.0) to `THIRD_PARTY_NOTICES.md` in the file's existing format.

- [ ] **Step 2: Write the failing tests for `address`, `sniff` and the URL checks**

```rust
#[test]
fn is_public_refuses_private_loopback_and_link_local() {
    for ip in ["127.0.0.1", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.1.1",
               "0.0.0.0", "100.64.0.1", "224.0.0.1", "255.255.255.255", "::1", "::", "fc00::1",
               "fe80::1", "::ffff:127.0.0.1", "::ffff:192.168.1.1", "ff02::1"] {
        assert!(!is_public(ip.parse().unwrap()), "{ip}");
    }
    for ip in ["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700::1111"] {
        assert!(is_public(ip.parse().unwrap()), "{ip}");
    }
}

#[test]
fn sniff_tells_the_six_kinds_and_nothing_else() {
    assert_eq!(sniff(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"), Some(FileKind::Png));
    assert_eq!(sniff(b"\xff\xd8\xff\xe0\0\x10JFIF\0\x01\x01\0\0\x01"), Some(FileKind::Jpeg));
    assert_eq!(sniff(b"RIFF\x24\0\0\0WEBPVP8 "), Some(FileKind::Webp));
    assert_eq!(sniff(b"\0\0\0\x20ftypisom\0\0\x02\0"), Some(FileKind::Mp4));
    assert_eq!(sniff(b"\0\0\0\x14ftypqt  \0\0\0\0"), Some(FileKind::Mov));
    assert_eq!(sniff(b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\xf7\x81\x01\x42\xf2\x81"), Some(FileKind::Webm));
    assert_eq!(sniff(b"<!DOCTYPE html><html>"), None);
    assert_eq!(sniff(b"RIFF\x24\0\0\0WAVEfmt "), None);
    assert_eq!(sniff(b"GIF89a\x01\0\x01\0\0\0\0\0\0\0"), None);
    assert_eq!(sniff(b"\x89PN"), None);
}

#[test]
fn parse_automation_origin_takes_only_a_loopback_origin_with_a_port() {
    assert!(parse_automation_origin("http://127.0.0.1:8123").is_some());
    for bad in ["http://localhost:8123", "https://127.0.0.1:8123", "http://127.0.0.1",
                "http://127.0.0.1:8123/x", "http://127.0.0.1:8123/?a=1", "http://192.168.0.2:80", ""] {
        assert!(parse_automation_origin(bad).is_none(), "{bad}");
    }
}

#[test]
fn check_url_refuses_what_is_not_a_public_https_link() {
    let config = NetConfig::new(None);
    let refused = |url: &str| config.check_url(&Url::parse(url).unwrap()).unwrap_err();
    assert_eq!(refused("http://example.com/a.png").message, "Only links that start with https:// can be fetched.");
    assert_eq!(refused("ftp://example.com/a.png").message, "Only links that start with https:// can be fetched.");
    assert_eq!(refused("https://user:pw@example.com/a.png").message, "This is not a link the app can read.");
    for private in ["https://127.0.0.1/a.png", "https://[::1]/a.png", "https://192.168.1.5/a.png"] {
        let error = refused(private);
        assert_eq!(error.code, ErrorCode::Refused);
        assert_eq!(error.message, "This link points to a private network address, which the app does not fetch.");
    }
    assert!(config.check_url(&Url::parse("https://example.com/a.png").unwrap()).is_ok());
}

#[test]
fn check_url_lets_the_automation_origin_through_and_only_it() {
    let config = NetConfig::new(Some("http://127.0.0.1:8123"));
    assert!(config.check_url(&Url::parse("http://127.0.0.1:8123/files/card.png").unwrap()).is_ok());
    assert!(config.check_url(&Url::parse("http://127.0.0.1:8124/files/card.png").unwrap()).is_err());
    assert!(config.check_url(&Url::parse("http://example.com/a.png").unwrap()).is_err());
}
```

- [ ] **Step 3: Run them to see them fail**

Run: `cargo test net::` in `src-tauri/`
Expected: compile errors for the missing items.

- [ ] **Step 4: Implement `address.rs`, `sniff.rs` and the `NetConfig` checks**

`is_public` unwraps IPv4-mapped IPv6 addresses before judging. `Mov` is an `ftyp` box whose brand is `qt  `; any other `ftyp` brand is `Mp4`. `check_url` judges only what the URL itself shows (scheme, credentials, an IP-literal host); names are judged when they are resolved, by the client in Step 6.

- [ ] **Step 5: Write the failing download tests against a server on `127.0.0.1`**

Write one small test helper in `download.rs`'s test module: `serve(routes) -> Url` binds `127.0.0.1:0` with tokio, answers each path with a scripted status, headers and body (a body may be given as chunks with a pause between them, or may never finish), and returns its origin. Each test builds `NetConfig::new(Some(origin))` with `stall_timeout` of 300 ms, a `Vec`-backed `Sink` that records `begin` and the bytes, and `Limits { image_bytes: 1024, video_bytes: 4096 }`.

```rust
#[tokio::test] async fn download_hands_an_image_to_the_sink()            // PNG body of 300 bytes: Downloaded { kind: Png, bytes: 300 }; sink began once with Png and holds the same 300 bytes; the last progress call is (300, Some(300))
#[tokio::test] async fn download_follows_a_redirect_to_the_same_origin() // 302 -> /card.png: ok
#[tokio::test] async fn download_refuses_a_redirect_to_another_scheme_or_host() // 302 -> http://example.com/x.png: code Refused, "Only links that start with https:// can be fetched."
#[tokio::test] async fn download_refuses_a_sixth_redirect()              // /r1 -> /r2 ... -> /r6 -> /card.png: Refused, "This link redirects too many times."
#[tokio::test] async fn download_refuses_a_web_page()                    // text/html body: Refused, the web-page sentence; sink.begin never called
#[tokio::test] async fn download_trusts_the_bytes_not_the_header()       // HTML served as image/png: Refused; PNG served as text/html: ok
#[tokio::test] async fn download_refuses_a_video_when_only_images_are_wanted() // Accept::Image + ftyp body: "This link is a video, not an image."
#[tokio::test] async fn download_refuses_a_declared_size_over_the_cap()  // Content-Length 2000 for a PNG: "This image is larger than 40 MB."; the server saw the request end before sending 2000 bytes
#[tokio::test] async fn download_refuses_a_body_that_grows_over_the_cap() // chunked PNG of 2000 bytes, no length: same sentence
#[tokio::test] async fn download_reports_a_status()                      // 404: Network, "The site answered with an error (404)."
#[tokio::test] async fn download_reports_a_busy_site()                   // 429: Busy, "The site is busy. Try again in a minute."
#[tokio::test] async fn download_stops_when_cancelled()                  // body pauses forever after 100 bytes; cancel() after 50 ms: Cancelled within 1 s
#[tokio::test] async fn download_fails_when_the_body_stalls()            // same body, no cancel: Network "The site could not be reached..." after about 300 ms
#[tokio::test] async fn get_bytes_returns_a_small_body_and_refuses_a_large_one() // 100 bytes with max 1000: ok; 2000 bytes with max 1000: Refused
#[tokio::test] async fn a_name_that_resolves_to_a_private_address_is_refused() // the resolver given "localhost" (no automation origin): the private-address sentence
```

- [ ] **Step 6: Implement `NetConfig::client`, `download` and `get_bytes`**

The client: the given user agent, the connect time-out, no cookies, redirects through a custom policy that stops after `MAX_REDIRECTS` and runs `check_url` on every hop, and a DNS resolver that resolves normally and then fails with the private-address error unless every address `is_public` (the automation origin's host and port are exempt). `download` reads with `Response::chunk()`, holds back bytes until it has `SNIFF_BYTES` (or the body ends), decides the kind, picks the cap from the kind, calls `sink.begin(kind)` and then `sink.write` for everything read, and between chunks races the read against the cancel signal and the stall time-out. The error a redirect policy or resolver raises must reach the caller as the right `StorageError`, not as a generic network failure: keep the original error where the mapping code can find it.

- [ ] **Step 7: Run the whole Rust check**

Run: `cargo fmt --check; cargo clippy --all-targets -- -D warnings; cargo test` in `src-tauri/`
Expected: no warnings; every test passes, including the ones that existed before.

- [ ] **Step 8: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/src/net src-tauri/src/lib.rs src-tauri/src/storage/mod.rs THIRD_PARTY_NOTICES.md
git commit -m "feat(core): add a guarded way to fetch files from links"
```

---

### Task 2: Image search sources (Rust `sources` module)

**Files:**
- Create: `src-tauri/src/sources/mod.rs`, `src-tauri/src/sources/text.rs`, `src-tauri/src/sources/openverse.rs`, `src-tauri/src/sources/commons.rs`
- Modify: `src-tauri/src/lib.rs` (`mod sources;`, manage `Sources`, register commands), `src-tauri/src/commands.rs`
- Read (already committed): `src-tauri/tests/fixtures/sources/openverse-search.json`, `commons-search.json`, `commons-file.json`. Load them with `include_bytes!`. They are real answers saved on 2026-12-14 and trimmed; do not edit them. Add ragged cases as small JSON strings inside the tests.

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces:
  - `sources::Source { Openverse, Commons }` (serialised `openverse`, `commons`).
  - `sources::FetchFrom`, `#[serde(tag = "kind", rename_all = "kebab-case")]`: `Link { url: String }`, `Openverse { url: String }`, `Commons { title: String }`. Derives `Serialize`, `Deserialize`, `Clone`, `Debug`, `PartialEq`.
  - `sources::ImageResult` (`#[serde(rename_all = "camelCase")]`): `source: Source`, `id: String`, `title: String`, `creator: Option<String>`, `licence: String`, `credit: String`, `attribution: String`, `landing_url: String`, `thumbnail_url: String`, `width: u32`, `height: u32`, `pick: FetchFrom`.
  - `sources::SearchPage { results: Vec<ImageResult>, more: bool, problems: Vec<String> }`
  - `sources::PAGE_SIZE: u32 = 20`, `sources::MAX_QUERY_CHARS: usize = 200`, `sources::MAX_CREDIT_CREATOR_CHARS: usize = 40`, `sources::COMMONS_PICK_WIDTH: u32 = 1920`, `sources::COMMONS_THUMB_WIDTH: u32 = 330`.
  - `sources::Sources::new(config: NetConfig) -> Result<Sources>`; `async fn search(&self, query: &str, page: u32) -> Result<SearchPage>`; `async fn thumbnail(&self, url: &str) -> Result<Vec<u8>>`; `async fn commons_file_url(&self, title: &str) -> Result<Url>`; `fn config(&self) -> &NetConfig`.
  - Commands: `image_search(sources: State<'_, Sources>, query: String, page: u32) -> Result<SearchPage, StorageError>` and `image_thumbnail(sources: State<'_, Sources>, url: String) -> Result<tauri::ipc::Response, StorageError>` (the bytes as the raw body).

**Request forms (confirmed against the live services on 2026-12-14; build them with `Url::query_pairs_mut`, never by joining strings):**
- Openverse: `<base>/v1/images/?q=<query>&license_type=commercial,modification&page_size=20&page=<page>&mature=false`, base `https://api.openverse.org`, or `<automation origin>/openverse`.
- Commons search: `<api>?action=query&format=json&formatversion=2&generator=search&gsrsearch=<query>&gsrnamespace=6&gsrlimit=20&gsroffset=<(page-1)*20>&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=330&iiextmetadatafilter=ObjectName|Artist|LicenseShortName|LicenseUrl`, api `https://commons.wikimedia.org/w/api.php`, or `<automation origin>/commons/w/api.php`.
- Commons file: `<api>?action=query&format=json&formatversion=2&titles=<title>&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1920`; the answer's `query.pages[0].imageinfo[0].thumburl` is the file to fetch.

**Text rules (exact):**
- `plain_text(html)`: drop every `<...>` tag, decode `&amp; &lt; &gt; &quot; &#39; &nbsp;` and numeric references, collapse runs of white space to one space, trim.
- `openverse_licence(code, version)`: `pdm` → `Public domain`; `cc0` → `CC0 <version>`; anything else → `CC <CODE IN CAPITALS> <version>` (`by-sa`, `3.0` → `CC BY-SA 3.0`). A missing version leaves the number out.
- `credit_line(creator, source, licence)`: `<creator> · <licence>`; the creator cut to 40 characters with `…` in place of the rest; with no creator, `Openverse · <licence>` or `Wikimedia Commons · <licence>`.
- `attribution_line(title, creator, licence, licence_url, landing_url)`: `"<title>" by <creator>. Licence: <licence> (<licence_url>). Source: <landing_url>`; with no creator the ` by <creator>` part is left out; with no licence link, `Licence: <licence>.` The creator is never cut here.
- Openverse parser: leaves out a result whose `source` is `wikimedia` (Commons is searched directly), whose `mature` is true, or that lacks `id`, `url` or `thumbnail`; `title` falls back to `Untitled`; a blank `creator` counts as none. `more` is `page < page_count`. `pick` is `Openverse { url }`.
- Commons parser: sorts pages by `index`; keeps only `mime` `image/jpeg`, `image/png`, `image/webp`, `image/svg+xml`, `image/tiff`; `id` and `pick.title` are the page `title` (`File:…`); `title` is `ObjectName` through `plain_text`, falling back to the page title without `File:` and its extension; `creator` is `Artist` through `plain_text` (none when blank); `licence` is `LicenseShortName`, falling back to `See source`; `landing_url` is `descriptionurl`; `thumbnail_url` is `thumburl`; a page without `imageinfo` is left out. `more` is whether the answer has `continue.gsroffset`.
- `Sources::search`: trims the query; an empty one or one over 200 characters is `refused` with `Type what to look for, in at most 200 characters.`; `page` below 1 is treated as 1. Both services are asked at the same time; results are interleaved Openverse, Commons, Openverse, …; `more` is true when either has more. When one fails its results are simply absent and `problems` gains `Openverse could not be reached. Showing Wikimedia Commons only.` (or the mirror sentence), or for a busy service `Openverse is busy. Try again in a minute.`; when both fail the search itself fails with the first error.
- Throttle: after a `busy` answer from a service, no request is sent to it until `Retry-After` seconds have passed (clamped to 5..=600; 60 when the header is missing or not a number); a search in that time gets the busy problem for that service without a request. At most 3 requests to Wikimedia hosts and 4 to Openverse are in flight at once (thumbnails included).
- `Sources::thumbnail(url)`: the host must be `api.openverse.org`, `upload.wikimedia.org` or `thumb.wikimedia.org` over https (or the automation origin); anything else is `refused` with `This is not a link the app can read.`. Fetched with `get_bytes` capped at `MAX_THUMBNAIL_BYTES`; the bytes must `sniff` as an image or the answer is `refused` with `The picture could not be shown.`
- `commons_file_url(title)`: the title must start with `File:` and be at most 255 characters; the returned URL must be on `upload.wikimedia.org` or `thumb.wikimedia.org` (or the automation origin).

- [ ] **Step 1: Write the failing tests for `text.rs` and the two parsers**

```rust
#[test] fn plain_text_strips_markup_and_entities() {
    assert_eq!(plain_text("<a href=\"//commons.wikimedia.org/wiki/User:Gorgo\" title=\"User:Gorgo\">Gorgo</a>"), "Gorgo");
    assert_eq!(plain_text("Jerrye &amp; Roy  Klotz,\n MD"), "Jerrye & Roy Klotz, MD");
    assert_eq!(plain_text("<span>A</span>&nbsp;&#66;&#x43; <br/>"), "A BC");
    assert_eq!(plain_text("<script>"), "");
}
#[test] fn openverse_licence_names() {
    assert_eq!(openverse_licence("by", Some("2.0")), "CC BY 2.0");
    assert_eq!(openverse_licence("by-sa", Some("3.0")), "CC BY-SA 3.0");
    assert_eq!(openverse_licence("cc0", Some("1.0")), "CC0 1.0");
    assert_eq!(openverse_licence("pdm", Some("1.0")), "Public domain");
    assert_eq!(openverse_licence("by", None), "CC BY");
}
#[test] fn credit_and_attribution_lines() {
    assert_eq!(credit_line(Some("Kenny Muir"), Source::Commons, "CC BY 2.0"), "Kenny Muir · CC BY 2.0");
    assert_eq!(credit_line(None, Source::Commons, "CC BY-SA 3.0"), "Wikimedia Commons · CC BY-SA 3.0");
    assert_eq!(credit_line(None, Source::Openverse, "CC0 1.0"), "Openverse · CC0 1.0");
    assert_eq!(credit_line(Some("Onasill - Bill Badzo - 149 Million Views - Thank Y"), Source::Openverse, "Public domain"),
               "Onasill - Bill Badzo - 149 Million Views… · Public domain");
    assert_eq!(attribution_line("Jokulsarlon lake, Iceland", Some("Kenny Muir"), "CC BY 2.0",
                   Some("https://creativecommons.org/licenses/by/2.0"), "https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg"),
               "\"Jokulsarlon lake, Iceland\" by Kenny Muir. Licence: CC BY 2.0 (https://creativecommons.org/licenses/by/2.0). Source: https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg");
    assert_eq!(attribution_line("RAM n", None, "Public domain", None, "https://example.org/x"),
               "\"RAM n\". Licence: Public domain. Source: https://example.org/x");
}
```

Openverse parser, on `openverse-search.json` (four records; the second has `source` `wikimedia`):

```rust
#[test] fn openverse_parses_the_saved_answer() {
    let (results, more) = openverse::parse_search(FIXTURE).unwrap();
    assert!(more);                                   // page 1 of 12
    assert_eq!(results.len(), 3);                    // the wikimedia record is left out
    let dawn = &results[1];
    assert_eq!(dawn.source, Source::Openverse);
    assert_eq!(dawn.id, "f9812900-83f8-49a6-9d86-f2185f64e142");
    assert_eq!(dawn.title, "Dawn on a mountain lake — Morskie Oko, Poland");
    assert_eq!(dawn.creator.as_deref(), Some("Gael Varoquaux"));
    assert_eq!(dawn.licence, "CC BY 2.0");
    assert_eq!(dawn.credit, "Gael Varoquaux · CC BY 2.0");
    assert_eq!(dawn.attribution, "\"Dawn on a mountain lake — Morskie Oko, Poland\" by Gael Varoquaux. Licence: CC BY 2.0 (https://creativecommons.org/licenses/by/2.0/). Source: https://www.flickr.com/photos/66885349@N03/37504444722");
    assert_eq!(dawn.thumbnail_url, "https://api.openverse.org/v1/images/f9812900-83f8-49a6-9d86-f2185f64e142/thumb/");
    assert_eq!((dawn.width, dawn.height), (1024, 683));
    assert_eq!(dawn.pick, FetchFrom::Openverse { url: "https://live.staticflickr.com/4459/37504444722_f8220066f5_b.jpg".into() });
    assert_eq!(results[0].licence, "Public domain");
}
#[test] fn openverse_survives_ragged_records()   // inline JSON: one record with creator null and title null -> title "Untitled", credit "Openverse · CC BY 4.0"; one with mature true -> left out; one without url -> left out; page 3 of 3 -> more false
#[test] fn openverse_rejects_what_is_not_the_expected_json() // b"<html>" -> Err with code Network and message "Openverse sent an answer the app could not read."
```

Commons parser, on `commons-search.json` (five pages with `index` 15, 13, 14, 18, 19 in that file order):

```rust
#[test] fn commons_parses_the_saved_answer() {
    let (results, more) = commons::parse_search(FIXTURE).unwrap();
    assert!(more);                                                    // continue.gsroffset is 20
    assert_eq!(results.iter().map(|r| r.title.as_str()).collect::<Vec<_>>(),
        ["Jokulsarlon lake, Iceland", "Lake Tenaya in Yosemite NP", "Moraine Lake 17092005", "Lake Kinney mit Mount Whitehorn", "RAM n"]);
    let first = &results[0];
    assert_eq!(first.source, Source::Commons);
    assert_eq!(first.id, "File:Jokulsarlon lake, Iceland.jpg");
    assert_eq!(first.creator.as_deref(), Some("Kenny Muir"));
    assert_eq!(first.credit, "Kenny Muir · CC BY 2.0");
    assert_eq!(first.landing_url, "https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg");
    assert!(first.thumbnail_url.starts_with("https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a5/"));
    assert_eq!((first.width, first.height), (2921, 1931));
    assert_eq!(first.pick, FetchFrom::Commons { title: "File:Jokulsarlon lake, Iceland.jpg".into() });
    assert_eq!(results[2].licence, "Public domain");
    assert!(results[2].attribution.contains("Licence: Public domain. Source:"));   // no licence link in the record
    assert_eq!(results[4].creator, None);
    assert_eq!(results[4].credit, "Wikimedia Commons · CC BY-SA 3.0");
}
#[test] fn commons_survives_ragged_records()  // inline JSON: mime "application/pdf" -> left out; mime "image/gif" -> left out; no imageinfo -> left out; no extmetadata at all -> title from the page title ("File:Old map.svg" -> "Old map"), licence "See source"; no "continue" -> more false; {"batchcomplete":true} with no query -> empty list, more false
#[test] fn commons_file_url_comes_from_the_saved_answer() {
    assert_eq!(commons::parse_file(FILE_FIXTURE).unwrap().as_str(),
        "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/97/LTO-3_cartridge_memory_chip.jpg/1920px-LTO-3_cartridge_memory_chip.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail");
}
#[test] fn request_urls_carry_the_documented_parameters() // openverse::search_url(base, "mountain lake", 2): path "/v1/images/", pairs q="mountain lake", license_type="commercial,modification", page_size="20", page="2", mature="false"; commons::search_url(api, "a&b", 3): gsrsearch="a&b", gsroffset="40", gsrlimit="20", gsrnamespace="6", iiurlwidth="330", iiprop="url|size|mime|extmetadata"; commons::file_url(api, "File:A b.jpg"): titles="File:A b.jpg", iiurlwidth="1920"
```

- [ ] **Step 2: Run them to see them fail**

Run: `cargo test sources::` in `src-tauri/`. Expected: compile errors for the missing items.

- [ ] **Step 3: Implement `text.rs`, `openverse.rs`, `commons.rs` and the types in `mod.rs`**

Parse with `serde_json` into private structs whose fields are all optional, so a missing field drops one record and never fails the page.

- [ ] **Step 4: Write the failing tests for `Sources` against a server on `127.0.0.1`**

Reuse Task 1's test server helper (move it to a `#[cfg(test)]` module both can use). The server answers `/openverse/v1/images/` and `/commons/w/api.php` with the fixtures, and counts requests per path.

```rust
#[tokio::test] async fn search_interleaves_both_sources()                 // 3 + 5 results -> order O, C, O, C, O, C, C, C; more true; problems empty; both requests carried API_USER_AGENT
#[tokio::test] async fn search_refuses_an_empty_or_overlong_query()       // "  " and 201 characters: Refused, "Type what to look for, in at most 200 characters."; no request made
#[tokio::test] async fn search_keeps_the_other_source_when_one_fails()    // Openverse answers 500: 5 results, problems == ["Openverse could not be reached. Showing Wikimedia Commons only."]
#[tokio::test] async fn search_fails_when_both_sources_fail()             // both 500: Err, code Network
#[tokio::test] async fn a_busy_source_is_left_alone_until_retry_after()   // Openverse answers 429 with Retry-After: 120: problems == ["Openverse is busy. Try again in a minute."]; a second search adds no request to the Openverse path and reports the same problem
#[tokio::test] async fn thumbnail_takes_only_the_services_hosts()         // "https://example.com/t.jpg": Refused "This is not a link the app can read."; the stub's own /thumb.jpg (JPEG bytes): the bytes; the stub's /page.html: Refused "The picture could not be shown."
#[tokio::test] async fn commons_file_url_takes_only_file_titles_and_wikimedia_hosts()
// "Main Page": Refused, no request made; "File:LTO-3 cartridge memory chip.jpg" with the stub serving commons-file.json: Ok, host "thumb.wikimedia.org";
// the stub serving an inline answer whose thumburl is "https://example.com/x.jpg": Refused "This is not a link the app can read."
```

- [ ] **Step 5: Implement `Sources`, then the two commands, and register them**

In `lib.rs` `setup`, build `NetConfig::new(std::env::var(net::AUTOMATION_ORIGIN_VAR).ok().as_deref())` and `app.manage(Sources::new(config)?)`. Add `image_search` and `image_thumbnail` to `generate_handler!`.

- [ ] **Step 6: Run the whole Rust check**

Run: `cargo fmt --check; cargo clippy --all-targets -- -D warnings; cargo test` in `src-tauri/`. Expected: clean, all passing.

- [ ] **Step 7: Commit**

```bash
git add src-tauri/src/sources src-tauri/src/net src-tauri/src/lib.rs src-tauri/src/commands.rs
git commit -m "feat(core): search Openverse and Wikimedia Commons for images"
```

---

### Task 3: Fetch into a project's media folder (Rust)

**Files:**
- Create: `src-tauri/src/fetch.rs`
- Modify: `src-tauri/src/storage/media.rs` (`discard`), `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: Task 1 (`download`, `Sink`, `Cancel`, `Accept`, `Limits`, `FileKind`, `NetConfig`), Task 2 (`FetchFrom`, `Sources`), and `media::import_begin`, `import_append`, `import_finish`, `import_cancel`, `validate_id`.
- Produces:
  - `media::discard(root: &Path, project_id: &str, file: &str) -> Result<()>`: removes one stored file from `media/<projectId>/` (the name checked with `validate_stored_name`); removing a file that is not there is not an error.
  - `fetch::FetchedMedia` (`#[serde(rename_all = "camelCase")]`): `file: String`, `name: String`, `kind: &'static str` (`image` or `video`), `size_bytes: u64`.
  - `fetch::FetchProgress` (`camelCase`): `received: u64`, `total: Option<u64>`.
  - `fetch::FetchState` (`Default`): the cancel handle of each fetch in progress, keyed by project id and media id.
  - `async fn fetch::run(root: &Path, sources: &Sources, state: &FetchState, project_id: &str, media_id: &str, from: &FetchFrom, progress: &(dyn Fn(FetchProgress) + Send + Sync)) -> Result<FetchedMedia>`
  - `fn fetch::display_name(from: &FetchFrom, kind: FileKind) -> String`
  - Commands: `media_fetch(state: State<'_, StorageState>, sources: State<'_, Sources>, fetches: State<'_, FetchState>, project_id: String, media_id: String, from: FetchFrom, on_progress: tauri::ipc::Channel<FetchProgress>) -> Result<FetchedMedia, StorageError>`, `media_fetch_cancel(fetches: State<'_, FetchState>, project_id: String, media_id: String) -> Result<(), StorageError>`, `media_discard(state: State<'_, StorageState>, project_id: String, file: String) -> Result<(), StorageError>`.

**Rules:**
- `run` validates both ids before any request. `Link` → `Accept::Visual`, `FETCH_USER_AGENT`; `Openverse` → `Accept::Image`, `FETCH_USER_AGENT` (its files live on other sites); `Commons` → `sources.commons_file_url(title)` first, then `Accept::Image`, `API_USER_AGENT`. Every URL goes through `check_url`; a `Link` or `Openverse` URL that does not parse is `refused` with `This is not a link the app can read.`
- The sink starts the import when the kind is known (`import_begin` with `<media_id>.<kind extension>` as the file name), appends each chunk, and `run` ends with `import_finish`. On any failure or a cancel after `begin`, `import_cancel` removes the `.part` file before the error is returned.
- `display_name`: for a link or an Openverse URL, the last path segment, percent-decoded, without query; when that is empty or longer than 120 characters, `fetched.<ext>`; when it has no extension, the kind's extension is added. For Commons, the title without `File:`.
- Progress is sent at most ten times a second, plus once at the end.
- A second `media_fetch` for the same project and media id while one runs is `refused` with `This file is already being fetched.` `media_fetch_cancel` for a fetch that is not running is not an error. The state entry is removed when `run` ends, whatever the outcome.

- [ ] **Step 1: Write the failing tests** (a temp-dir root and Task 1's server helper)

```rust
#[test] fn display_name_comes_from_the_link_or_the_title()
// Link "https://example.com/clips/My%20clip.mp4?x=1" + Mp4 -> "My clip.mp4"; Link "https://example.com/" + Png -> "fetched.png";
// Link "https://example.com/download" + Jpeg -> "download.jpg"; Commons "File:Lake Tenaya in Yosemite NP.jpg" + Jpeg -> "Lake Tenaya in Yosemite NP.jpg"
#[test] fn discard_removes_one_stored_file_and_nothing_else()
// media/<p>/a.png and b.png exist: discard(root, p, "a.png") leaves only b.png; again -> Ok; discard(root, p, "../x.png") and discard(root, "bad id", "a.png") -> Err InvalidId
#[tokio::test] async fn run_stores_a_fetched_image()
// stub /files/card.png: FetchedMedia { file: "<media>.png", name: "card.png", kind: "image", size_bytes } ; media/<p>/<media>.png holds the bytes; no .part file; the last progress has received == size
#[tokio::test] async fn run_stores_a_fetched_video()            // ftyp body at /files/clip.mp4 -> kind "video", file "<media>.mp4"
#[tokio::test] async fn run_leaves_nothing_behind_when_refused() // /files/page.html -> Refused; media/<p>/ has no file for the media id
#[tokio::test] async fn run_leaves_nothing_behind_when_cancelled() // slow body; cancel through FetchState after 50 ms -> Cancelled within 1 s; no .part file; the state has no entry afterwards
#[tokio::test] async fn run_checks_ids_before_asking_anything()  // project id "../x" -> InvalidId and the stub saw no request
#[tokio::test] async fn run_resolves_a_commons_title_first()     // stub answers the file query with a thumburl on the stub; the image is stored; name "Lake.jpg" for title "File:Lake.jpg"
#[tokio::test] async fn a_second_fetch_of_the_same_media_is_refused() // while the first hangs: Refused "This file is already being fetched."
```

- [ ] **Step 2: Run them to see them fail.** Run: `cargo test fetch::` and `cargo test storage::media::`. Expected: compile errors.

- [ ] **Step 3: Implement `media::discard`, `fetch.rs` and the three commands; register them and `app.manage(FetchState::default())`.**

- [ ] **Step 4: Run the whole Rust check.** Run: `cargo fmt --check; cargo clippy --all-targets -- -D warnings; cargo test`. Expected: clean, all passing.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/fetch.rs src-tauri/src/storage/media.rs src-tauri/src/commands.rs src-tauri/src/lib.rs
git commit -m "feat(core): fetch a linked file into a project's media folder"
```

---

### Task 4: Interface plumbing: model, platform seams, import flow

**Files:**
- Modify: `src/project/schema.ts`, `src/project/description.ts`, `src/platform/storage.ts`, `src/platform/tauriStorage.ts`, `src/platform/memoryStorage.ts`, `src/features/editor/importFlow.ts`, `src/features/editor/useMediaImport.ts`, `src/features/editor/EditorContext.ts`, `src/features/editor/useEditor.ts` (or wherever the context value is built), `src/features/editor/EditorScreen.tsx`, `src/App.tsx`, and the test helpers that build an editor context
- Create: `src/platform/sources.ts`, `src/platform/tauriSources.ts`, `src/platform/memorySources.ts`, `src/features/editor/useMediaFetch.ts`
- Test: the `.test.ts(x)` file beside each

**Interfaces:**
- Consumes: the Rust commands of Tasks 2 and 3 (names and argument names exactly as there; Tauri turns `project_id` into `projectId`).
- Produces:

```ts
// src/project/schema.ts — one more optional media field, no version change
attribution: z.string().optional(),   // the full credit line for the description

// src/platform/sources.ts
export type ImageSource = 'openverse' | 'commons';
export type FetchFrom =
  | { kind: 'link'; url: string }
  | { kind: 'openverse'; url: string }
  | { kind: 'commons'; title: string };
export interface ImageResult {
  source: ImageSource; id: string; title: string; creator: string | null; licence: string;
  credit: string; attribution: string; landingUrl: string; thumbnailUrl: string;
  width: number; height: number; pick: FetchFrom;
}
export interface ImageSearchPage { results: ImageResult[]; more: boolean; problems: string[] }
export interface MediaSources {
  searchImages(query: string, page: number): Promise<ImageSearchPage>;
  thumbnail(url: string): Promise<Blob>;
}
// src/platform/tauriSources.ts
export function createTauriSources(): MediaSources;
// src/platform/memorySources.ts
export function createMemorySources(options?: {
  pages?: readonly ImageSearchPage[];   // page n answers with pages[n - 1]; past the end: no results
  thumbnail?: Blob;                     // every thumbnail; a 1 by 1 PNG by default
  fail?: string;                        // every search rejects with this message
}): MediaSources & { searches: { query: string; page: number }[] };

// src/platform/storage.ts
export interface FetchedFile extends ImportedFile { kind: 'image' | 'video' }
export interface FetchOptions { onProgress?: (fraction: number | null) => void; signal?: AbortSignal }
// two more methods on Storage:
fetchMedia(projectId: string, mediaId: string, from: FetchFrom, options?: FetchOptions): Promise<FetchedFile>;
discardMedia(projectId: string, storage: MediaStorage): Promise<void>;   // removes a stored file; does nothing for a linked one

// src/platform/memoryStorage.ts — one more option
fetches?: Readonly<Record<string, File | Error>>;   // what fetchMedia answers, by link URL or Commons title

// src/features/editor/importFlow.ts
export async function importFetched(args: {
  storage: Storage; projectId: string; from: FetchFrom;
  extra?: { sourceUrl?: string; attribution?: string };
  onProgress?: (fraction: number | null) => void; signal?: AbortSignal;
}): Promise<ImportOutcome>;

// src/features/editor/useMediaImport.ts — one more action on MediaImport
/** Imports a file the person pasted or dropped; ignored while another import runs. */
importFile: (file: File) => void;

// src/features/editor/useMediaFetch.ts
export interface MediaFetch {
  fetching: { fraction: number | null } | null;
  problem: string | null;
  start: (from: FetchFrom, extra?: { sourceUrl?: string; attribution?: string }, then?: (media: MediaEntry) => void) => void;
  cancel: () => void;
  dismiss: () => void;
}
export function useMediaFetch(options: { onImported: (media: MediaEntry, warnings: ImportWarning[]) => void }): MediaFetch;

// EditorContext: one more field
sources: MediaSources;
```

**Rules:**
- `fetchMedia` (Tauri): `invoke('media_fetch', { projectId, mediaId, from, onProgress: channel })` with a `Channel` from `@tauri-apps/api/core`; the fraction is `received / total`, or `null` when there is no total; an aborted signal calls `media_fetch_cancel` and the promise rejects with `abortError()`; a `cancelled` error from the core also becomes `abortError()`. Other failures are `StorageError`s as elsewhere in the file. Returns `{ storage: { kind: 'stored', file }, name, kind }`.
- `fetchMedia` (memory): looks `from.url` or `from.title` up in `options.fetches`; a `File` is stored as a copy would be and its kind is `image` when its type starts with `image/`; an `Error` is thrown; an unknown key throws `StorageError('network', 'The site could not be reached. Check the link and your connection.')`. It honours `signal`.
- `importFetched`: `fetchMedia` → `accessMedia` → probe (`probeImage(await readMediaBlob(access))` for kind `image`, the video probe otherwise) → `checkImportable(probe, 'overlay')`. A refusal, a probe that throws, or an abort after the file is stored calls `discardMedia` before returning. The entry's `name` is the fetched name, and `sourceUrl` and `attribution` come from `extra`. An abort is `{ ok: 'cancelled' }`.
- `importMedia`: when a `file` is given it is probed and copied whatever `storage.mode` is (a pasted or dropped file has no path to link to). Without a file nothing changes.
- `buildDescription`: under `Clips used:`, an overlay whose media has an `attribution` contributes that line (even when its on-screen credit was cleared); any other overlay contributes its credit as today. Order and the dropping of blanks and repeats are unchanged.
- `useMediaFetch` mirrors `useMediaImport`: one fetch at a time, the fetch is aborted when the component goes away, nothing is handed over after that or after Cancel.
- `App.tsx` creates the sources next to the storage (`createTauriSources()`), and they travel the same way the storage does to `EditorContext`.

- [ ] **Step 1: Write the failing tests**

```ts
// description.test.ts
it('uses the full credit line of a searched image, and the credit of anything else', () => {
  // overlays: A (start 0) on media with attribution '"Lake" by Ann. Licence: CC BY 2.0 (https://x). Source: https://y', credit 'Ann · CC BY 2.0'
  //           B (start 2) on media without attribution, credit 'Channel Name'
  //           C (start 4) on the same media as A, credit '' (cleared)
  expect(buildDescription(project)).toBe(
    'My short\n\nClips used:\n"Lake" by Ann. Licence: CC BY 2.0 (https://x). Source: https://y\nChannel Name');
});
// schema.test.ts
it('keeps a media entry\'s attribution through parse, and reads a file without one', ...)
// tauriStorage.test.ts (the file's existing invoke mock)
it('fetches through media_fetch and maps progress to a fraction', ...)      // channel messages {received: 50, total: 200} -> 0.25; {received: 10, total: null} -> null
it('cancels the fetch in the core when the signal aborts', ...)             // invoke('media_fetch_cancel', {projectId, mediaId}) called; rejects with an AbortError
it('turns a cancelled answer into an AbortError', ...)
it('discards a stored file and leaves a linked one alone', ...)             // stored -> invoke('media_discard', {projectId, file}); linked -> no invoke
// importFlow.test.ts (memory storage)
it('imports a fetched image with its source and attribution', ...)          // fetches: { 'https://example.com/card.png': pngFile } -> ok, media.kind 'image', sourceUrl, attribution, storage.kind 'stored'
it('discards a fetched file that cannot be decoded', ...)                   // a text File named x.png typed image/png -> { ok: false, message: 'The image could not be decoded. Use a PNG, JPEG or WebP file.' } and the storage holds no file for it
it('reports a refused fetch as its sentence', ...)                          // fetches: { url: new StorageError('refused', 'This link is a web page ...') } -> { ok: false, message: that sentence }
it('is cancelled by its signal', ...)                                       // -> { ok: 'cancelled' }
it('copies a given file in link mode', ...)                                 // createMemoryStorage({ mode: 'link' }) + file -> ok, storage.kind 'stored'; pickMedia not called
// useMediaFetch.test.tsx
it('hands the fetched media over once, and not after cancel or unmount', ...)
```

- [ ] **Step 2: Run them to see them fail.** Run (PowerShell): `npm test -- description schema tauriStorage importFlow useMediaFetch`. Expected: failures for the missing items.

- [ ] **Step 3: Implement the model field, the description rule, the platform modules, `importFetched`, the link-mode file path, `importFile` and `useMediaFetch`; thread `sources` to the context.**

- [ ] **Step 4: Run everything.** Run (PowerShell): `npm run lint; npm run typecheck; npm test`. Expected: clean; all tests pass, including every editor test that builds a context.

- [ ] **Step 5: Commit**

```bash
git add src
git commit -m "feat: fetch media through the core and carry its credit into the description"
```

---

### Task 5: The sheet's three ways in, and "From link"

**Files:**
- Create: `src/features/common/Segmented.tsx` (+ test), `src/project/links.ts` (+ test), `src/features/editor/overlay/LinkPane.tsx` (+ test)
- Modify: `src/features/editor/overlay/OverlaySheet.tsx`, `OverlaySheet.css`, `OverlaySheet.test.tsx` (its assertion that "From link" and "Images" are absent is replaced), `src/features/editor/text/TextSheet.tsx` (uses `Segmented`), `src/features/home/HomeParts.tsx` (`ImportStatus` words)

**Interfaces:**
- Consumes: `useMediaFetch`, `FetchFrom` (Task 4); the `seg` styles the Text sheet already uses.
- Produces:

```ts
// src/features/common/Segmented.tsx
export function Segmented<T extends string>(props: {
  label: string;                                   // the group's accessible name
  options: readonly { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}): JSX.Element;                                   // a group of buttons with aria-pressed

// src/project/links.ts
export const MAX_LINK_CHARS = 2048;
export function parseMediaLink(text: string): { ok: true; url: string } | { ok: false; message: string };
export function linkHost(url: string): string;     // the host without a leading "www."

// src/features/editor/overlay/LinkPane.tsx
export function LinkPane(props: { fetcher: MediaFetch; onFetched: (media: MediaEntry, credit: string) => void }): JSX.Element;

// OverlaySheet: makeDraft gains a second parameter
const makeDraft = (media: MediaEntry, credit = ''): void
// ImportStatus: one more optional prop
doing?: string;   // replaces "Copying your video" / "Opening your video", for example "Fetching the file"
```

**Copy and rules:**
- The control, shown only when adding: options `From file` (icon `file`), `From link` (icon `link`), `Images` (icon `image`); group label `Where the overlay comes from`. It is disabled while an import or a fetch runs. The chosen pane is state in the sheet; `Images` renders nothing until Task 6.
- Link pane: a field labelled `Link to a video or image file` (`type="url"`, `inputMode="url"`, placeholder `https://`, `maxLength` 2048), a button `Fetch`, and under them the line `A direct link to an MP4, MOV, WebM, JPG, PNG or WebP file. A page on a video site is not a file: download the video there, then use From file.` Enter in the field presses Fetch. While fetching, `ImportStatus` shows `Fetching the file` with the percentage when known and its Cancel; a problem shows as the import refusals do.
- `parseMediaLink`: trims; empty → `Paste a link first.`; over 2048 characters or not a URL → `This is not a link the app can read.`; a scheme other than `https:` → `Only links that start with https:// can be fetched.`; otherwise the normalised `href`.
- A fetched file becomes the draft through `makeDraft(media, linkHost(url))`, with `extra.sourceUrl` the link. The part to use, crop and credit rows then appear as they do for a file.
- The draft's credit is set on the overlay before `addOverlay` is dispatched, so adding with a credit is still one undo step.

- [ ] **Step 1: Write the failing tests**

```ts
// links.test.ts
it.each([
  ['', 'Paste a link first.'], ['   ', 'Paste a link first.'], ['not a link', 'This is not a link the app can read.'],
  ['http://example.com/a.mp4', 'Only links that start with https:// can be fetched.'],
  ['file:///C:/a.mp4', 'Only links that start with https:// can be fetched.'],
  ['https://' + 'a'.repeat(2050), 'This is not a link the app can read.'],
])('refuses %j', (text, message) => { expect(parseMediaLink(text)).toEqual({ ok: false, message }); });
it('accepts and tidies an https link', () => { expect(parseMediaLink('  https://Example.com/a b.mp4 ')).toEqual({ ok: true, url: 'https://example.com/a%20b.mp4' }); });
it('names the host without www', () => { expect(linkHost('https://www.example.com/x')).toBe('example.com'); expect(linkHost('https://cdn.example.org:8443/x')).toBe('cdn.example.org'); });
// Segmented.test.tsx
it('marks the chosen option as pressed and reports a change', ...)   // aria-pressed true on one button only; click another -> onChange(value); disabled -> no call
// LinkPane.test.tsx and OverlaySheet.test.tsx (memory storage with `fetches`)
it('shows the three ways in when adding, and none when editing', ...)
it('fetches a link and makes a draft credited to its host', ...)     // type https://www.example.com/clip.mp4, press Fetch -> the credit field holds "example.com"; "Add to slot" adds one overlay; one undo removes it
it('shows a refusal from the link and keeps the sheet usable', ...)  // the web-page sentence is shown; Fetch can be pressed again
it('refuses a bad link without asking the core', ...)                // "http://..." -> the https sentence; storage.fetchMedia not called
it('cancels a fetch when the sheet closes', ...)                     // a fetch that never ends; Cancel (the sheet's) -> the fetch's signal is aborted; the project has no new media
it('cannot switch pane while a fetch runs', ...)
```

- [ ] **Step 2: Run them to see them fail.** Run (PowerShell): `npm test -- links Segmented LinkPane OverlaySheet`.

- [ ] **Step 3: Implement `Segmented` (and use it in the Text sheet with no change to what that sheet shows), `links.ts`, `LinkPane`, the sheet's control and `makeDraft`'s credit.**

- [ ] **Step 4: Run everything.** Run (PowerShell): `npm run lint; npm run typecheck; npm test`. Expected: clean, all passing.

- [ ] **Step 5: Commit**

```bash
git add src
git commit -m "feat(editor): add an overlay from a direct file link"
```

---

### Task 6: The Images pane

**Files:**
- Create: `src/features/editor/overlay/ImagesPane.tsx`, `ImagesPane.css`, `ImagesPane.test.tsx`, `src/features/editor/overlay/useThumbnails.ts` (+ test)
- Modify: `src/features/editor/overlay/OverlaySheet.tsx` (renders the pane), `OverlaySheet.test.tsx`

**Interfaces:**
- Consumes: `MediaSources`, `ImageResult` (Task 4), `useMediaFetch`, `makeDraft(media, credit)` (Task 5), `Icon` name `search`.
- Produces:

```ts
// useThumbnails.ts
export const THUMBNAILS_AT_ONCE = 3;
/** Object URLs of the results' thumbnails as they arrive, by result id; `null` marks one that failed. */
export function useThumbnails(sources: MediaSources, results: readonly ImageResult[]): ReadonlyMap<string, string | null>;

// ImagesPane.tsx
export function ImagesPane(props: { fetcher: MediaFetch; onFetched: (media: MediaEntry, credit: string) => void }): JSX.Element;
```

**Copy and rules:**
- A search field (`type="search"`, label `Search for an image`, `maxLength` 200, the `search` icon) and a button `Search`; Enter presses it. Nothing is asked until then. While a search runs the button is disabled and a status line reads `Searching…`.
- Results are a grid (the mockup's `.igrid`: three columns on a phone, more when the sheet is wide) of buttons. Each holds the thumbnail (`alt` the title; a grey tile until it arrives; the `image` icon when it failed) and one line under it: the result's `credit`. The button's accessible name is `<title>, <credit>`.
- Pressing a result fetches it (`fetcher.start(result.pick, { sourceUrl: result.landingUrl, attribution: result.attribution })`) and hands the media over with `result.credit`. While that runs the status reads `Fetching the image` with Cancel, and the grid's buttons are disabled.
- `More results` (shown when the last page said `more`) asks for the next page and appends it; ids already shown are not added again.
- Each sentence in `problems` is shown above the grid. No results and no problems: `No images found for “<query>”.` A search that fails outright shows its message in the same place the import refusals appear.
- Under the grid, always, small: `Images come from Openverse and Wikimedia Commons, which do not endorse this app. Each has its own licence: check it before you post.`
- `useThumbnails` asks for at most 3 thumbnails at a time, in result order, skips ids it already has, and revokes every object URL it made when the results are replaced or the pane goes away. A thumbnail that fails is `null` and is not asked for again.
- A new search replaces the results; an answer to an older search that arrives late is ignored.

- [ ] **Step 1: Write the failing tests** (memory sources with two pages of made-up results; memory storage `fetches` keyed by the picks)

```ts
// useThumbnails.test.tsx
it('asks for at most three thumbnails at a time, in order', ...)       // 7 results, thumbnail() held open: 3 calls; resolve one -> a 4th
it('marks a failed thumbnail and does not ask again', ...)
it('revokes its object URLs when the results change and on unmount', ...)   // spy on URL.revokeObjectURL
// ImagesPane.test.tsx
it('asks nothing until Search is pressed', ...)                        // typing alone: sources.searches is empty
it('shows results with their credit and accessible name', ...)         // button named 'Lake at dawn, Ann Lee · CC BY 2.0'
it('adds a picked image as a draft with its credit, source and attribution', ...) // credit field holds 'Ann Lee · CC BY 2.0'; after "Add to slot" the project's new media has sourceUrl and attribution
it('appends the next page and hides More results at the end', ...)     // searches == [{query:'lake',page:1},{query:'lake',page:2}]
it('shows a note when one service is missing', ...)                    // problems: ['Openverse could not be reached. Showing Wikimedia Commons only.']
it('says when nothing was found', ...)                                 // 'No images found for “zzz”.'
it('shows why a search failed', ...)                                   // createMemorySources({ fail: 'Type what to look for, in at most 200 characters.' })
it('ignores the answer to an older search', ...)
it('always shows the line about Openverse and Wikimedia Commons', ...)
it('shows a refusal when the picked image cannot be fetched and lets another be picked', ...)
```

- [ ] **Step 2: Run them to see them fail.** Run (PowerShell): `npm test -- useThumbnails ImagesPane`.

- [ ] **Step 3: Implement `useThumbnails`, `ImagesPane` and its styles (from the mockup's `.igrid`), and render the pane in the sheet.**

- [ ] **Step 4: Run everything.** Run (PowerShell): `npm run lint; npm run typecheck; npm test`. Expected: clean, all passing.

- [ ] **Step 5: Commit**

```bash
git add src
git commit -m "feat(editor): search Openverse and Wikimedia Commons from the overlay sheet"
```

---

### Task 7: Paste and drop

**Files:**
- Create: `src/features/editor/useIncomingFiles.ts` (+ test)
- Modify: `src/features/editor/useEditor.ts` and `EditorContext.ts` (a held incoming file), `src/features/editor/EditorScreen.tsx`, `src/features/editor/overlay/OverlaySheet.tsx`, `src/features/editor/overlay/FilePicker.tsx`, their tests, `src-tauri/tauri.conf.json`

**Interfaces:**
- Consumes: `MediaImport.importFile` (Task 4), the sheet's pane state (Task 5).
- Produces:

```ts
// useIncomingFiles.ts
/** What a paste or a drop carried: the one usable file, a sentence to show, or nothing worth mentioning. */
export type Incoming = { kind: 'file'; file: File } | { kind: 'refused'; message: string } | { kind: 'nothing' };
export function incomingFrom(data: DataTransfer | null): Incoming;
/** Listens on the window for paste and drop while the editor is open. */
export function useIncomingFiles(onFile: (file: File) => void, onRefused: (message: string) => void): void;

// EditorContext: two more members
incoming: File | null;                     // a pasted or dropped file waiting for the overlay sheet
takeIncoming: () => File | null;           // hands it over once
```

**Rules:**
- `incomingFrom`: no files → `nothing` (pasted text is left to whatever field has the focus); more than one file → `refused` with `Add one file at a time.`; one file whose type starts with `image/` or `video/` → `file`; any other single file → `refused` with `Only a video or an image can be added this way.`
- `useIncomingFiles`: on `paste`, when the data has files, the default is prevented and the result acted on; a paste of text is left alone. On `dragover` and `drop` anywhere in the window the default is always prevented (so the window never navigates to a dropped file); a drop's files are acted on. Listeners are removed when the editor closes.
- In the editor: a usable file is held as `incoming`, and the overlay sheet is opened if it is not open. If another sheet is open, or the overlay sheet is editing an existing overlay, the file is not held and a toast says `Close this panel first, then paste or drop again.` A refusal is shown as a toast.
- The overlay sheet, when adding: on opening and whenever `incoming` changes, it takes the file, switches to `From file`, and imports it with `fileImport.importFile(file)`; the usual progress, refusals and draft follow. While an import or fetch runs, a new incoming file is dropped with the toast `Wait for the current file to finish.`
- "From file" pane gains a second button under the chooser, shown only when `navigator.clipboard?.read` exists: `Paste an image`. It reads the clipboard, takes the first item with an `image/png`, `image/jpeg` or `image/webp` type, and imports it as `pasted-image.<ext>`. No image there: `There is no image to paste.` Permission refused or any other failure: `The clipboard could not be read. Copy the image again, or use the file chooser.`
- `tauri.conf.json`: the window gets `"dragDropEnabled": false`, so dropped files reach the page as files (with it on, Tauri takes drops itself and the page gets nothing on Windows). Nothing in the app uses Tauri's own drop events.

- [ ] **Step 1: Write the failing tests**

```ts
// useIncomingFiles.test.ts
it.each([
  [[], { kind: 'nothing' }],
  [[png, jpg], { kind: 'refused', message: 'Add one file at a time.' }],
  [[pdf], { kind: 'refused', message: 'Only a video or an image can be added this way.' }],
])('judges what arrived', ...)
it('takes one image or one video', ...)
it('leaves a paste of text to the focused field', ...)             // paste event with text only: defaultPrevented false, no callback
it('always prevents the default of dragover and drop', ...)        // even for a refused drop
it('stops listening when the editor closes', ...)
// EditorScreen.test.tsx / OverlaySheet.test.tsx
it('opens the overlay sheet with a pasted image as the draft', ...)   // paste a PNG -> the sheet is open on "From file" and the crop row is shown
it('adds a dropped video the same way', ...)
it('asks to close another panel first', ...)                          // the Text sheet is open -> toast 'Close this panel first, then paste or drop again.'; no media added
it('shows a refusal for a dropped PDF as a toast', ...)
it('pastes an image from the button', ...)                            // navigator.clipboard.read mocked with one image/png item -> a draft
it('says when the clipboard has no image, and when it cannot be read', ...)
it('hides the paste button where the clipboard cannot be read', ...)
```

- [ ] **Step 2: Run them to see them fail.** Run (PowerShell): `npm test -- useIncomingFiles EditorScreen OverlaySheet FilePicker`.

- [ ] **Step 3: Implement the hook, the held file, the sheet's take-over, the paste button, and the config change.**

- [ ] **Step 4: Run everything.** Run (PowerShell): `npm run lint; npm run typecheck; npm test; npm run test:export`. Expected: clean, all passing (the browser suite has one known flaky test, `mediaSource.browser.test.ts > probes a video by URL using only range requests`: re-run once if only it fails).

- [ ] **Step 5: Commit**

```bash
git add src src-tauri/tauri.conf.json
git commit -m "feat(editor): paste or drop an image or video to add it as an overlay"
```

---

### Task 8: Proof against the built app

**Files:**
- Create: `scripts/lib/stub-sources.mjs`, `scripts/proof-m3.mjs`, `docs/proofs/2026-12-milestone-3-images-and-links.md`
- Modify: `package.json` (a `proof:m3` script beside the existing proof scripts, if they have entries there), `scripts/lib/app-driver.mjs` only if a helper is missing

**Interfaces:**
- Consumes: `scripts/lib/app-driver.mjs` (how `proof-m2.mjs` launches the built app, connects over the WebView2 debugging port and drives it), `SOCIAL_SYNC_AUTOMATION_PICKS`, `SOCIAL_SYNC_AUTOMATION_ORIGIN`, the fixtures in `src-tauri/tests/fixtures/sources/` and `tests/fixtures/`.
- Produces: `startStubSources(options) -> Promise<{ origin: string, requests: { path: string, userAgent: string }[], close(): Promise<void> }>` and a proof script that exits non-zero on any failed check.

**The stub (`127.0.0.1`, a free port, Node's `http` only):**
- `/openverse/v1/images/` → `openverse-search.json` with every `thumbnail` and `url` rewritten to `<origin>/files/card.png`.
- `/commons/w/api.php` → for a `generator=search` request, `commons-search.json` with every `thumburl` rewritten to `<origin>/files/card.png`; for a `titles=` request, `commons-file.json` with `thumburl` rewritten the same way.
- `/files/card.png` → `tests/fixtures/card.png`; `/files/clip.mp4` → `tests/fixtures/landscape.mp4`; `/files/page.html` → a small HTML page; `/files/slow.mp4` → the first 64 KiB of the video, then nothing until the client goes away.
- It records every request's path and `User-Agent`.

**Checks, in order (each printed as a pass or fail line, as `proof-m2.mjs` does):**
1. The app starts with the stub's origin in `SOCIAL_SYNC_AUTOMATION_ORIGIN`; a project is made from a base video through an automated pick.
2. Add overlay → Images → search `mountain lake`: at least six result buttons appear; within 10 s every thumbnail `img` has a natural width above 0; the Openverse-and-Commons line is on screen.
3. The stub saw exactly one request to each search path, each with a `User-Agent` matching `^SocialSync/\d+\.\d+\.\d+ \(https://github\.com/.+\)$`.
4. Pick the first result: a draft appears; the credit field holds that result's credit; press "Add to slot"; the timeline has one overlay.
5. Add overlay → From link → `<origin>/files/clip.mp4` → Fetch: a draft with the part-to-use row appears; the credit field holds `127.0.0.1`; add it.
6. From link → `<origin>/files/page.html`: the web-page sentence is shown; no draft; the project's media folder has no new file.
7. From link → `<origin>/files/slow.mp4`, then Cancel after progress shows: the status goes away within 2 s; no draft; no `.part` file is left in the project's media folder.
8. From link → `http://example.com/a.mp4`: the https sentence is shown and the stub's request count has not changed.
9. Paste: in the page, build a `ClipboardEvent('paste')` whose `clipboardData` holds the PNG as a `File` and dispatch it on the window with the editor idle: the overlay sheet opens with a draft; add it.
10. Drop: the same with a `DragEvent('drop')`; then a drop of a text file shows the toast `Only a video or an image can be added this way.`
11. Export: the file is 1080 by 1920 H.264 with AAC (checked as `proof-m2.mjs` checks it); the description shown on the export sheet contains the picked result's full attribution line and a line `127.0.0.1`.
12. No diagnostics were recorded, and the stub saw no request it does not serve.

The script never deletes a project and never contacts a real site. It writes its screenshots (Images pane with results at 1280 px and at 390 px wide, the link pane fetching, the link refusal) to the output folder given on its command line.

- [ ] **Step 1: Write the stub and the script.**
- [ ] **Step 2: Build the app** (`npm run tauri build`, as `docs/building.md` says) **and run the proof.** Run: `node scripts/proof-m3.mjs <output folder outside the repository>`. Expected: every check passes. A failure caused by the app is a finding to report, not something to hide by weakening the check.
- [ ] **Step 3: Re-run the earlier proofs** (`scripts/proof-m1.mjs`, `scripts/proof-m2.mjs`) on the same build. Expected: the counts their records give.
- [ ] **Step 4: Write the proof record** `docs/proofs/2026-12-milestone-3-images-and-links.md` in the form of the Milestone 2 record: what was run, the script's own output, what is **not** covered (no request to the real services was made by any automated check; nothing was run on a phone), and a short hand checklist for the maintainer: one real search on Windows; one real direct link; paste from a browser's "Copy image"; drop from Explorer; on the iPhone: search, pick, "Paste an image", a link.
- [ ] **Step 5: Commit**

```bash
git add scripts docs/proofs package.json
git commit -m "test(proof): drive image search, links, paste and drop in the built app"
```

---

### Task 9: Documents

**Files:**
- Create: `docs/adr/0010-fetching-images-and-links.md`
- Modify: `docs/adr/0004-image-sources.md` (a dated note at the end, the body unchanged), `docs/using-the-editor.md`, `docs/architecture.md`, `docs/building.md`, `README.md`, `THIRD_PARTY_NOTICES.md` (only if Task 1 left something out)

**What each must say (plain English, the style of ADR 0008 and 0009, nothing that is not true of the code on this branch; read the code before writing about it):**
- **ADR 0010:** the decision that the core fetches and the interface never does; the guards and their exact values (https, public addresses, redirects, the caps, kind from the bytes, time-outs); why a fetched file is stored and not linked; how the two image services are used (the documented endpoints, one search per press, the licence filter sent to Openverse, the 1920-pixel rendering asked of Commons, the throttle, the two User-Agent strings and why Wikimedia's carries the repository address); what the credit and the description line contain and that they are a convenience, not legal advice; what is left out and why: Pexels (no key, new keys paused), video sites and yt-dlp (GPLv3+ standalone program, ffmpeg and a JavaScript runtime needed, YouTube's terms bar downloading; the decision is the maintainer's and is open); the automation origin variable and why it can only be `127.0.0.1`.
- **ADR 0004 note:** "2026-12: Milestone 3 built Openverse and Wikimedia Commons search, paste and drop. Pexels and share-in are not built; see ADR 0010."
- **Guide:** how to add an overlay from a link (what counts as a direct link, what to do with a video-site page), from image search (what the credit means, that licences differ and are the poster's responsibility), by paste and by drop (and the "Paste an image" button on a phone); where the full credit line appears (the description).
- **Architecture:** the `net`, `sources` and `fetch` modules and the two interface seams, in the document's existing shape.
- **Building:** `SOCIAL_SYNC_AUTOMATION_ORIGIN` beside the existing automation variable; how to run `proof-m3`.
- **README:** the feature list and the "not built yet" list brought up to date; the line that the app uses Openverse and Wikimedia Commons and is endorsed by neither.

- [ ] **Step 1: Write the documents.**
- [ ] **Step 2: Check them.** Run (PowerShell): `npm run lint` (Prettier checks Markdown). Search the changed documents for a person's name, an email address, and a user-profile or temp path: there must be none. Check every number and sentence quoted from the code against the code.
- [ ] **Step 3: Commit**

```bash
git add docs README.md THIRD_PARTY_NOTICES.md
git commit -m "docs: describe fetching images and links"
```
