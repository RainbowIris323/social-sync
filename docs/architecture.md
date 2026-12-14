# Architecture

Social Sync is a Tauri 2 app: one TypeScript/React interface and one Rust core,
shipped as a Windows `.exe`, an Android `.apk` and an iOS `.ipa`. See
[the design](superpowers/specs/2026-12-13-social-sync-design.md) for the full
background and the [ADRs](adr/) for the decisions.

## Directory map

```
social-sync/
├─ src/                      TypeScript + React interface
│  ├─ project/               project schema (zod), timeline and music model, the mix plan, layout maths, links
│  ├─ engine/                canvas compositor, preview clock, the sound mix, MP4 export
│  ├─ features/
│  │  ├─ home/               the projects home: list, new short, rename, delete
│  │  ├─ editor/             the editor shell, preview, timeline, sheets, autosave
│  │  ├─ export/             the export sheet
│  │  ├─ proof/              the developer export proof
│  │  ├─ dev/                developer screens: storage check, diagnostics
│  │  └─ common/             icons and formatting shared by the screens
│  ├─ styles/                design tokens and base styles, from the approved mockup
│  └─ platform/              thin wrappers over Tauri commands, the Storage and MediaSources interfaces, the drop guard, error log
├─ src-tauri/                Rust core and app shells (Windows, iOS, Android)
│  └─ src/
│     ├─ storage/            project files, media files and grants, over one root folder
│     ├─ net/                the one guarded way to fetch from another site
│     ├─ sources/            image search: Openverse, Wikimedia Commons, credits, the throttle
│     ├─ fetch.rs            a fetch into a project's media folder
│     ├─ speech/             on-device speech-to-text (whisper.cpp)
│     └─ commands.rs         the command surface the interface calls
├─ tests/                    fixtures, and support code for the browser tests
├─ docs/                     architecture, building, SideStore install, ADRs
└─ .github/workflows/        lint, test, build .exe / .apk / unsigned .ipa
```

Not every directory exists yet; they appear as the milestones reach them.
Android and iOS projects under `src-tauri/gen/` are generated in CI and are not
committed.

## Storage

Projects and media sit behind one `Storage` interface (`src/platform/storage.ts`),
decided in [ADR 0006](adr/0006-media-and-project-storage.md). The app uses
`createTauriStorage`, a thin layer over the Rust commands in
`src-tauri/src/commands.rs`, which call plain functions in
`src-tauri/src/storage/` over the app-data folder:

```
<app data>/
├─ projects/<id>.json              one project per file, saved atomically
├─ posters/<id>.jpg                the project's poster
├─ media/<projectId>/<mediaId>.<ext>  media copied in on phones, and files fetched,
│                                     pasted or dropped on any platform (.part while writing)
└─ grants.json                     paths of files picked in place on desktop
```

- **Desktop links files in place.** `media_pick` opens the file dialog in Rust,
  records the path in `grants.json` and allows it in the asset protocol, so a
  path never comes from the interface. A linked path that is not in the grants
  is refused.
- **Phones copy files in.** `copyMedia` sends the file in slices (4 MiB, 1 MiB
  on Android) to `media_import_append`; nothing reads a file whole. A pasted or
  dropped file has no path to link to, so it is copied in the same way on
  desktop too.
- **Fetched files are stored.** `fetchMedia` has the core fetch a file into the
  media folder (see "Images and links" below), and `discardMedia` removes a
  stored file the interface then refused.
- **Media is read by URL.** `accessMedia` returns an asset-protocol URL, which
  `<video>` and Mediabunny's `UrlSource` read by byte range. `media_read` is the
  IPC fallback transport, used by Mediabunny on Android (`transportFor`).
- **Missing files are not errors.** `accessMedia` returns `null` when a file is
  gone, so a project whose media was moved still opens.
- Tests use `createMemoryStorage`; the browser tests serve fixtures through
  `tests/support/assetSim.ts`, which answers like the asset protocol.

The developer storage check (`#storage`, `src/features/dev/`) imports a file,
checks it reads back five ways, and "Check again" repeats the checks after a
restart.

## Rendering

The preview and the export draw the same scene, decided in
[ADR 0007](adr/0007-one-scene-for-preview-and-export.md):

```
project + time ──buildScene──▶ draw ops ──drawScene──▶ canvas
                  (scene.ts)              (paint.ts)     ▲
                                                         │ frames
                       preview: <video> elements ────────┤
                       export:  decoded frames ──────────┘
```

- **`buildScene(project, time)`** (`src/engine/scene.ts`) is pure. It returns a
  black fill, the Video row's clip by its reframe (fill, fit over a blurred or
  dark background, or two stacked windows), the active overlays lowest layer
  first with their credits, and the active text. A time at or past the end
  shows the last frame.
- **`drawScene(ctx, ops, frames)`** (`src/engine/paint.ts`) paints the ops on a
  1080×1920 canvas. Source rectangles are fractions of the upright frame; the
  blur scales down and up instead of using `ctx.filter`; a missing picture
  becomes a "Missing media" placeholder. `textOpBox` gives the unrotated box of
  a text item for hit-testing, and `wrapText`/`textBox` (`textLayout.ts`) lay
  text out.
- **The preview player** (`previewPlayer.ts`) keeps one hidden `<video>` per
  playback target (`previewSync.ts`): one per Video-row media that is playing
  or starts within `PREROLL_SECONDS`, and one per video overlay. With mixed
  sound (the preview audio, below) every `<video>` is muted and gives the
  picture only. `play()`, and a seek while playing, start the sound inside the
  tap; the playhead holds still, the elements paused, until the sound has
  started or could not. The clock is then the time the sound tells, never
  moving back, or `performance.now()` while the sound tells none (it could not
  start, or nothing sounds). While the current clip's video seeks or cannot play
  on, the playhead holds and the started sound is held with it (`hold`,
  `release`). Each animation frame the player seeks any video that drifted more
  than `SYNC_TOLERANCE_SECONDS`, plays or pauses it, and paints. If the device
  refuses to start the current clip's video, the preview pauses and says so.
  A problem with the sound is told through `onSoundError`, and the editor shows
  it in the toast. A video that fails to load or play is painted as missing
  while the clock runs on. The preview pauses when the app or window is hidden
  and does not resume on its own. Without mixed sound (no Web Audio or no
  `AudioDecoder`), the clock is `performance.now()` alone, only the current
  clip's own `<video>` is heard, and `play()` starts it inside the tap; if the
  autoplay policy refuses it, the preview pauses.

## Sound

The preview and the export play the same mix, decided in
[ADR 0008](adr/0008-one-mix-for-preview-and-export.md):

```
project ──mixParts──▶ parts ──createMixer──▶ 48 kHz stereo blocks
          (mix.ts)            (mixer.ts)        │
                       export: the AAC encoder ◀┤
                       preview: Web Audio ◀─────┘
```

- **`mixParts(project, audio)`** (`src/project/mix.ts`) is pure. It lists the
  stretches of sound that play: the Video row's clips (voice), each unmuted
  video overlay and each music item, each cut to what its file can decode and to
  the timeline's length.
- **`createMixer`** (`src/engine/mixer.ts`) decodes each part
  (`partReader.ts`), applies the part's fades and its group's volume, ducks the
  music under the voice and soft-clips the sum (`mixMath.ts`). A timeline time
  `t` is frame `round(t × 48000)`; the mix is exactly as long as the Video row.
- **The export** (`exportSound.ts`, `exportProject.ts`) writes the mixer's blocks
  to the AAC encoder.
- **The preview** (`previewAudio.ts`) keeps about 0.6 s of mixed sound ahead and
  schedules it through an `AudioOutput` (`audioOutput.ts`, over Web Audio). The
  preview player holds its clock still until the sound has started, then follows
  the sound's clock; a start that does not finish in 3 s plays without sound. A
  change of what is heard while playing rebuilds the mix once it has settled for
  0.15 s.
  Without Web Audio or `AudioDecoder` there is no preview audio and the current
  clip's own element is heard (see `useEditor.ts`).
- **The project** (`schema.ts`, version 2) holds audio media, the music items
  (`music.ts`: one row, no overlap, no looping, clamped to the video's length
  but not rippled with it) and the mix settings (`MixSettings`).

### Music and NCS

Music is a file on the device, imported with the `'music'` role of
`src/engine/probe.ts` and chosen with `pickMedia('audio')`. The app does not read
ncs.io ([ADR 0009](adr/0009-ncs-music-by-hand-off.md)): `openExternal`
(`src/platform/openExternal.ts`, over `tauri-plugin-opener` on every platform)
opens `https://ncs.io/free-music` in the system browser, and the capability
`src-tauri/capabilities/default.json` allows only `https://ncs.io/*`. The credit
the person pastes goes into the description (`src/project/description.ts`).

## Images and links

Every request to another site is made by the Rust core, decided in
[ADR 0010](adr/0010-fetching-images-and-links.md); the content security policy
in `src-tauri/tauri.conf.json` keeps the web view on the app's own hosts.

```
ImagesPane ──MediaSources──▶ image_search, image_thumbnail ──▶ sources/ ──┐
                                                                          ├──▶ net/ ──▶ the site
LinkPane, ImagesPane ──Storage.fetchMedia──▶ media_fetch ──▶ fetch.rs ────┘
                                                               │
                                     media/<projectId>/<mediaId>.<ext>
```

In the core (`src-tauri/src/`):

- **`net/`** is the one guarded way to fetch. `NetConfig` (`mod.rs`) holds the
  automation origin and the time-outs (connect 10 s, stall 30 s) and builds the
  clients: `client` for any host, and `client_for_hosts` for a service, whose
  redirects stay on that service's hosts. Every client checks each link and
  redirect (`https`, at most `MAX_REDIRECTS` = 5), resolves names through
  `PublicResolver` (`address.rs`, `is_public`), sends no `Referer`, keeps no
  cookies and uses no proxy. `download.rs` has `download`, a streaming GET into
  a `Sink` with the size caps (`MAX_IMAGE_BYTES`, `MAX_VIDEO_BYTES`), a
  `Cancel` switch and the stall time-out, and `get_bytes` for API answers and
  thumbnails (`MAX_API_BYTES`, `MAX_THUMBNAIL_BYTES`). `sniff.rs` tells the
  file's kind from its first 16 bytes. The two user agents are
  `API_USER_AGENT` and `FETCH_USER_AGENT`.
- **`sources/`** turns each service's answer into one `ImageResult`.
  `openverse.rs` and `commons.rs` build the requests and parse the answers
  (`json.rs` reads them leniently, so one odd record never costs the page);
  `text.rs` cleans catalogue text and builds the credit and attribution lines;
  `throttle.rs` keeps each service's limits (`Gate`: requests at once, and the
  wait after a busy answer, from 5 seconds to a day). `Sources` (`mod.rs`) owns a client and a gate per
  service and offers `search` (both services at once, results interleaved),
  `thumbnail`, `commons_file_url` and `download_wikimedia`.
- **`fetch.rs`** fetches a link, an Openverse result's file or a Commons file
  (`FetchFrom`) into `media/<projectId>/<mediaId>.<ext>` through the storage
  module's `.part`-then-rename steps (`media::import_begin` and after), writing
  in pieces of up to 1 MiB (`APPEND_BYTES`). It routes a file on Wikimedia's
  file hosts, or a link on `commons.wikimedia.org`, through
  `Sources::download_wikimedia`, keeps
  one fetch per media id (`FetchState`), removes the partial file when a fetch
  fails or is cancelled, and names the file for showing (`display_name`).
- **Commands** (`commands.rs`): `image_search`, `image_thumbnail`,
  `automation_origin`, `media_fetch` (progress on a channel),
  `media_fetch_cancel` and `media_discard`. `lib.rs` makes one `Sources` and one
  `FetchState` at start.

In the interface (`src/`):

- **Two seams.** `MediaSources` (`src/platform/sources.ts`) has
  `searchImages`, `thumbnail` and `automationOrigin`; the app uses
  `createTauriSources` (`tauriSources.ts`) and tests use `createMemorySources`
  (`memorySources.ts`). The `Storage` interface gained `fetchMedia` and
  `discardMedia` (`src/platform/storage.ts`, with `tauriStorage.ts` and
  `memoryStorage.ts`); an aborted `fetchMedia` asks the core to stop with
  `media_fetch_cancel`.
- **The flow.** `useMediaFetch` holds one fetch at a time for the overlay
  sheet, and `importFetched` (`importFlow.ts`) fetches, probes and checks the
  file as a picked one is, discarding a refused file. The project keeps a
  fetched file's link (`sourceUrl`) and a search result's full credit line
  (`attribution`) on its media entry (`src/project/schema.ts`, still version 2),
  and `creditedSources` (`description.ts`) prefers the attribution.
- **The panes** (`src/features/editor/overlay/`): `LinkPane` (links read by
  `parseMediaLink` in `src/project/links.ts`, credited with `linkHost`),
  `ImagesPane` (thumbnails three at a time through `useThumbnails`), and
  `FilePicker`, with "Paste an image".
- **Paste and drop.** `useIncomingFiles` listens on the window while the editor
  is open and hands one image or video to the overlay sheet. It leaves a paste
  that also carries text to a text field that has focus, and it ignores a drag
  that began inside the app (`dragBeganInPage`). The web view's own
  drag and drop is off (`"dragDropEnabled": false` in `tauri.conf.json`), and
  `installDropGuard` (`src/platform/dropGuard.ts`), installed once before the
  app renders, keeps a dropped file or link from replacing the app on any
  screen, while text can still be dropped into a text field.

**The automation origin.** When `SOCIAL_SYNC_AUTOMATION_ORIGIN` holds
`http://127.0.0.1:<port>`, `NetConfig` asks that origin in place of Openverse
(`/openverse`) and Commons (`/commons/w/api.php`) and lets links on exactly that
origin through its checks. The interface learns it through `automation_origin`
(`MediaSources.automationOrigin()`), and `parseMediaLink` then also takes an
`http` link on that origin; without it the link pane takes only `https`. The
proof scripts use it; see [building](building.md).

## Maintainability rules

1. `src/project` and the layout maths are pure functions with no browser or
   Tauri dependencies, so they are unit-tested directly.
2. The interface never calls the network for third-party sites; the Rust core
   does, through `net/`, and the content security policy forbids the page to.
   This avoids browser cross-origin limits, keeps the address, size and kind
   checks in one place, and gives one place to fix when a site changes. The one
   thing the interface asks of the system is to open ncs.io in the browser,
   which is not a request by the app.
3. Every external source (each image library, link fetching) sits behind one
   interface with its own tests: the parsers against the saved answers in
   `src-tauri/tests/fixtures/sources/`, and anything that needs a server against
   one on `127.0.0.1` that the test starts. No automated test makes a request
   to a real site. NCS is not a source: the app never reads it
   ([ADR 0009](adr/0009-ncs-music-by-hand-off.md)).
4. One mix: the sound the preview plays and the sound the export writes both
   come from `mixParts` and `createMixer`, with one named exception, the
   preview on a web view with no audio decoder.
