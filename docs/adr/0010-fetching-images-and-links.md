# 10. Fetching images and links

Status: Accepted, 2026-12-14.

## Context

Milestone 3 lets a person bring a picture or a clip into a short without saving
it on the device first: search two image libraries, fetch a file from a link,
or paste or drop one onto the editor. [ADR 0004](0004-image-sources.md) chose
the image sources and said that every request to another site is made by the
Rust core. Before this milestone the app made no such request at all.

A link the person pastes has been checked by nobody. It can point at a device on
their own network, redirect somewhere else, serve a web page instead of a file,
never finish, or be very large. Image catalogues hold text written by many
people, some of it HTML. The two image services ask their clients to keep to
their limits and to say who they are.

## Decision

### The core fetches; the interface never does

- Every request to another site is made by the Rust core. The page's content
  security policy (`src-tauri/tauri.conf.json`) lets the web view connect only
  to the app itself, its commands and the asset protocol, and this milestone
  does not loosen it. Search results and thumbnails reach the page as the
  answers of commands (`image_search`, `image_thumbnail`). A fetched file is
  written to the project's media folder and read through the asset protocol,
  like any other stored file.
- One guarded way to fetch, the `net` module (`src-tauri/src/net/`), serves the
  searches, the thumbnails and the files.

### The guards

Every request is checked the same way (`src-tauri/src/net/mod.rs`,
`address.rs`, `download.rs`, `sniff.rs`):

- **`https` only**, with no user name or password in the link. Otherwise: "Only
  links that start with https:// can be fetched." or "This is not a link the app
  can read."
- **Public addresses only.** A host written as an address must be public. A
  host name is resolved by the app's own resolver, which keeps the answer only
  when every address in it is public and hands the connection exactly those
  addresses, so a name cannot pass the check and then connect somewhere else.
  Loopback, private, link-local, carrier-shared, multicast, broadcast,
  documentation, benchmarking, the old 6to4 relay range (`192.88.99.0/24`) and
  other reserved IPv4 and IPv6 ranges are refused, and an IPv4 address carried
  inside an IPv6 one is judged as that IPv4 address. One address that is not
  public refuses the resolver's whole answer, however many public ones come
  with it. Otherwise: "This link points to a private network address, which
  the app does not fetch."
- **At most 5 redirects**, each checked by the same rules; a sixth is refused
  with "This link redirects too many times." The two image services' clients
  go further (`NetConfig::client_for_hosts`): they follow a redirect only to
  that service's own hosts, over `https` on the default port. Those are
  `api.openverse.org` for Openverse, and `commons.wikimedia.org`,
  `upload.wikimedia.org` and `thumb.wikimedia.org` for Wikimedia. A redirect
  anywhere else is refused, so a service's user agent never reaches another
  host.
- **Nothing extra leaves with a request.** No `Referer` is sent (a link may
  carry tokens in its query), no cookies are kept, and the system's proxy
  settings are ignored, because a proxy would resolve the host out of the
  resolver's sight.
- **Size caps.** An image may be 40 MiB (41,943,040 bytes), a video 2 GiB
  (2,147,483,648 bytes), a thumbnail and an API answer 2 MiB (2,097,152 bytes)
  each. A declared length over the cap is refused before anything is written,
  and a body that grows past it is cut off: "This image is larger than 40 MB."
  or "This video is larger than 2 GB."
- **The kind comes from the bytes.** The file's first 16 bytes decide whether it
  is a PNG, JPEG or WebP image, or an MP4, MOV or WebM video; the server's
  `Content-Type` and the link's extension are never trusted. A file in the MP4
  container whose `ftyp` brand marks a still picture or audio (the HEIF and
  HEIC, AVIF and M4A, M4B and M4P brands) is not taken as video. A classic
  QuickTime file, written before the `ftyp` box existed, is recognised by its
  first atom (`moov`, `mdat`, `wide`, `free` or `skip` in bytes 4 to 8) and
  taken as MOV; the page's own probe still refuses one it cannot decode, and
  the refused file is removed. Anything else,
  a GIF or a web page among them, is refused before a byte is stored: "This link
  is a web page or another kind of file, not a video or image. Download the file
  yourself, then use From file." Where only an image is wanted (a search
  result), a video is refused: "This link is a video, not an image."
- **Time-outs.** A connection must open within 10 seconds. A site that sends
  nothing for 30 seconds fails with "The site could not be reached. Check the
  link and your connection." The 30 seconds bound the whole wait for the
  answer's headers (from sending the request, redirects included, to the
  status line) as well as each gap in the middle of a body. A download that
  keeps moving has no overall limit; Cancel stops it at any point, also while
  it waits for the site.
- **Answers.** A `429` or a `503`, with or without `Retry-After`, is "busy":
  "The site is busy. Try again in a minute.", or "The site is busy. Try again
  later." when the site asked for a wait of more than 90 seconds. Any other
  status outside 2xx is reported with its number, as in "The site answered with
  an error (404)."

### A fetched file is stored, not linked

`src-tauri/src/fetch.rs` writes a fetched file to
`media/<projectId>/<mediaId>.<ext>`, the extension taken from the kind its
bytes show, through the same `.part`-then-rename steps a copied file uses
([ADR 0006](0006-media-and-project-storage.md)). A fetch that fails or is
cancelled removes its partial file before it returns. The bytes are appended to
the partial file a mebibyte at a time rather than once per network chunk; the
caps still count every byte as it arrives. The interface then probes and checks
the file exactly as it does a picked one, and a file it refuses is removed
again (`media_discard`). Only one fetch of a media id runs at a time, and
progress is reported at most ten times a second.

The file is stored, on a computer as on a phone, because a link can change,
move, vanish or serve something else tomorrow, and a project must open and
export the same way next week and without a connection. The preview and the
export read media by byte range through the asset protocol, which serves files
on the device, and the interface may not reach other sites. The link is kept on
the media entry (`sourceUrl`) as a record of where the file came from.

### The image services

- **Only the documented interfaces**: `GET https://api.openverse.org/v1/images/`
  and the MediaWiki action API at `https://commons.wikimedia.org/w/api.php`. No
  web page of either site is read.
- **One search per press.** A search runs only when the person presses Search
  (or Enter in the field) or More results; nothing searches while they type. Each
  press asks each service for one page of 20 results, both at once, and the
  results take turns, Openverse first.
- **Openverse** is always asked with `license_type=commercial,modification` and
  `mature=false`, beside the query, the page size and the page
  (`src-tauri/src/sources/openverse.rs`). The answer is checked, not trusted: a
  record is kept only when its licence code is `by`, `by-sa`, `cc0` or `pdm`,
  the licences that allow both, and any other is left out as a mature record
  is. Records that come from Wikimedia are left out, because Commons is searched
  directly; so are records marked mature and records without a file link, a
  thumbnail or a landing page that is an `http` or `https` link.
- **Very large Openverse images.** An Openverse pick is the original file, which
  within the 40 MiB cap can still hold 80 to 200 million pixels, hundreds of
  megabytes once decoded on the page. The interface does not fetch an Openverse
  result whose width times height is more than 50,000,000
  (`MAX_PICK_PIXELS` in `src/features/editor/overlay/ImagesPane.tsx`), and
  says "This image is too large to use. Pick a smaller one." where it shows a
  refused fetch; a result whose size is not given is fetched. A Commons result
  is not judged this way, because its width and height describe the original
  while the file fetched is the rendering described below.
- **Wikimedia Commons** is searched over its file namespace for each file's
  link, size, type, a thumbnail 330 pixels wide and four metadata fields (the
  object's name, the artist, the licence's short name and its link)
  (`src-tauri/src/sources/commons.rs`). No licence filter is sent, so a Commons
  result carries whatever licence its file page names. Only JPEG, PNG, WebP,
  SVG and TIFF files are kept. When a Commons result is picked, the app asks
  Commons for that file at 1920 pixels wide (`iiurlwidth=1920`) and fetches the
  link Commons returns for that width: a short is 1080 pixels wide, and an SVG
  or TIFF original arrives as a rendering the app can read.
- **Caps on what an answer holds.** At most 40 records (twice the page size)
  are read from one service's answer. A licence name is cut to 80 characters
  with "…"; an Openverse licence version longer than 20 characters makes the
  licence "See source". A landing page or licence link longer than 2,048
  characters, as written out, counts as missing.
- **The throttle** (`src-tauri/src/sources/throttle.rs`). At most 4 requests run
  at once to Openverse and 3 to Wikimedia's hosts, where the API, the thumbnails
  and the file downloads share the 3, and a download holds its place until it
  ends. A busy answer (any `429` or `503`) leaves that service alone for the
  wait it gave in whole seconds, kept between 5 seconds and a day (86,400
  seconds), or for 60 seconds when it gave none or gave a date. Meanwhile every
  request to it fails at once, without being sent, with "Openverse is busy. Try
  again in a minute." (or "Wikimedia Commons"), or "… Try again later." while
  more than 90 seconds of the wait are left. A search then shows the other
  service's results with that sentence above them; when both services fail,
  the search fails with Openverse's error.
  The wait is held in memory, so it ends when the app is closed. The interface
  asks for at most 3 thumbnails at a time.
- **Thumbnails** are fetched only from an Openverse thumbnail link
  (`https://api.openverse.org/v1/images/<id>/thumb/`) or from Wikimedia's file
  hosts, and their bytes must be a picture ("The picture could not be shown."
  otherwise).
- **Wikimedia's files go through Wikimedia's client.** A link on
  `commons.wikimedia.org`, `upload.wikimedia.org` or `thumb.wikimedia.org`, over
  `https` on the default port with no user name or password, is fetched with
  Wikimedia's client and within Wikimedia's throttle
  (`Sources::download_wikimedia`), whether the person pasted it into "From link"
  or it is the file of an Openverse result. A `Special:FilePath` link on
  `commons.wikimedia.org` is a common direct link to a file; it redirects to
  `upload.wikimedia.org`, which Wikimedia's client follows, as it follows no
  host outside Wikimedia's three. Thumbnails and the file a Commons pick is
  given must still be on `upload.wikimedia.org` or `thumb.wikimedia.org`.
- **Two User-Agent strings.** Openverse's API and Wikimedia's three hosts get
  `SocialSync/<version> (https://github.com/RainbowIris323/social-sync)`. Every
  other host, such as the site of a pasted link or the site where an Openverse
  image is kept, gets `SocialSync/<version>` only. Wikimedia's User-Agent
  policy, as the maintainer read it in December 2026, asks clients to name
  themselves with a way to reach whoever runs them; the repository address is
  that way. It identifies the project's repository, and through it the
  maintainer's GitHub account; it carries no email address or other detail.
  Other sites have no such need, so they are told only the app's name and
  version.

### The credit and the description line

Catalogue text is cleaned before it is shown or stored
(`src-tauri/src/sources/text.rs`): tags are stripped, the common entities and
numeric references are decoded, control, direction-changing, zero-width and
other invisible characters (the soft hyphen, invisible operators, Hangul
fillers, interlinear annotation marks and tag characters among them) are
dropped, white space is collapsed, a title or creator is cut to 300 characters
with "…", and a licence name to 80. A landing page or licence link is kept only
when it is an `http` or `https` link of at most 2,048 characters. From each
result the core makes two lines:

- **The credit**, `<creator> · <licence>`, the creator cut to 40 characters, or
  the service's name when the record names no creator. It is shown under the
  thumbnail and fills in the overlay's source credit, which is drawn on the
  video.
- **The attribution**,
  `"<title>" by <creator>. Licence: <licence> (<licence link>). Source: <landing page>`;
  the creator part is left out when there is none, and the link when there is
  none. It is kept on the media entry (`attribution`), and the export's
  description lists it under "Clips used:" in place of the overlay's credit,
  even when the person changed or cleared the credit on the video.

The licence is named from Openverse's code and version (such as "CC BY 2.0",
"CC0 1.0" or "Public domain") or from Commons' short name as given, and is "See
source" when the record has none the app can read. A file from a pasted link is
credited with the link's site name, without `www.`.

**These lines are a convenience, not legal advice.** They repeat what the
catalogue's record says, and a record can be wrong or incomplete. Licences
differ from image to image and can set conditions of their own. The app does not
check that a use is allowed; what gets posted is the poster's responsibility.
The Images pane says that the two services do not endorse the app and that each
image has its own licence.

### What is left out, and why

- **Pexels.** ADR 0004 has each person enter their own Pexels key and hides
  Pexels until one is present. The app has no key of its own, and when this
  milestone was planned Pexels had, as the maintainer read its pages in
  December 2026, paused giving out new keys, so there was nothing to build or
  test against. It is not built.
- **Video sites and yt-dlp.** A link to a page on a video site is refused with
  the web-page sentence above, which tells the person to download the file and
  use "From file". Fetching from video sites would mean shipping or running
  yt-dlp. As the maintainer read them in December 2026, yt-dlp's standalone
  program is licensed GPLv3 or later and also needs ffmpeg and a JavaScript
  runtime, and YouTube's terms do not allow downloading from it that way.
  Whether the app ever does this is the maintainer's decision, and it is open.
- **Also not built:** sharing into the app from another app on a phone, GIFs
  (the kind check refuses them), search as you type, and a licence filter in the
  interface.

### The automation origin

Scripts that drive the built app need a server that stands in for the image
services and for a file's site. The core reads one environment variable at
start, `SOCIAL_SYNC_AUTOMATION_ORIGIN`, and takes its value only when it is
exactly `http://127.0.0.1:<port>`, with a port and nothing after it (no path,
query, fragment, user name or password). Any other value is ignored. With an
origin taken:

- Openverse is asked at `<origin>/openverse` and Commons at
  `<origin>/commons/w/api.php`;
- a link on exactly that origin passes the `https` and public-address checks,
  and the services' clients may be redirected to it;
- the core reports the origin to the interface through the `automation_origin`
  command, and the link pane then takes an `http` link on that origin too
  (`src/project/links.ts`). Without the variable the pane takes only `https`
  links, and the core checks every link either way.

The variable switches the network guards off for one origin, so it must not be
able to point anywhere but the computer the app runs on. `127.0.0.1` written as
a number reaches only that computer and is never resolved. A name such as
`localhost` would be resolved, and a resolver can be made to answer with any
address; any other address, private or public, would let one environment
variable send the app's requests, with the guards off, to another machine. One
exact form keeps the check a single comparison that tests can pin.

## Consequences

- When a service changes its answers, the fix is in one parser, whose tests run
  against the saved answers in `src-tauri/tests/fixtures/sources/`. No automated
  check and no proof script contacts a real service; whether the real services
  still answer as the saved responses do is a hand check, which the
  [Milestone 3 proof](../proofs/2026-12-milestone-3-images-and-links.md) lists
  and which has not been done yet.
- Some links that open in a browser are refused: a page rather than a file, a
  file that needs a sign-in or cookies, plain `http`, a device on the person's
  own network, a file over the caps, a HEIC or AVIF photo, a GIF. A network that
  only works through a proxy cannot be used for fetching.
- Fetched files take space on the device, on a computer too, up to 2 GiB for a
  video.
- A service that moves its files to a new host needs a code change, since each
  service's client follows redirects only to its known hosts.
- The credit and attribution are only as good as the catalogue's record.

## Alternatives rejected

- **Fetch from the web view.** It would need the content security policy
  loosened for every site, and the page could not check addresses, redirects or
  sizes, or send its own user agent.
- **Link to the file on the web instead of storing it.** The project would
  depend on the site keeping the file, and could not be exported without a
  connection.
- **Trust the `Content-Type` or the link's extension.** A web page served as
  `image/png`, or a link ending in `.mp4` that opens a page, would be stored as
  media.
- **Read the services' web pages instead of their programming interfaces.** It
  is scraping, and it breaks whenever the pages change.
- **Take `localhost`, any loopback address or any address for the automation
  origin.** Each widens the one place where the guards are off.
