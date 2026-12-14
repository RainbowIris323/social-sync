# Social Sync — short-form video maker: design

## Context

The maintainer wants an open-source app, for personal use, that builds finished vertical
short-form videos on any of their devices, which they then post by hand to
YouTube, TikTok, Instagram, Facebook and X. It was inspired by the closed iOS
app Heavy Influence, but **automatic posting is out of scope** (the maintainer's decision
on 2026-12-13, after seeing that TikTok blocks personal posting tools, X charges
per post, and every platform needs a developer account).

The target look is the commentary-short style in the reference screenshot:
the speaker at the bottom, a clip or image above their head, a bold title
banner, and burned-in word captions.

The repository is empty and not yet a git repository. It will be open source,
so documentation and code standards are part of the work from the first commit.

## Decisions made by the maintainer

- Ships as a Windows `.exe`, an iOS app installable through SideStore, and an
  Android app.
- The **full editor works on every device**, not a reduced phone version.
- No automatic posting. The app produces the video; they post it manually.
- Wanted features:
  - Clips placed above the speaker's head, with text captions.
  - A clip taken from a video link **or** a local video by choosing a time
    range and cropping a region, with the source name shown at the bottom left
    as credit.
  - Images added the same way.
  - Music from NCS (https://ncs.io/).
  - Turning 16:9 PC recordings into vertical shorts.
  - Auto captions, and cutting silences and filler words.

## Approach and builder's calls (approved with the design on 2026-12-13)

1. **Build approach: Tauri 2** — one TypeScript/React interface and one Rust
   core in all three apps. Reasons: the editor is written once; Rust and Node
   are already installed; licences stay permissive.
   - Rejected: Flutter (its maintained FFmpeg bundle forces GPL-3.0, Windows
     editing support is weaker, preview and export are separate code).
   - Rejected: three native apps (three editors to write and maintain).
2. **Rendering:** one canvas compositor used for both preview and export;
   export encodes with the device's built-in encoders (WebCodecs) and writes
   MP4 with Mediabunny (MPL-2.0). This is unproven on phones, so it is tested
   first (Milestone 0 gate).
3. **Images:** Google's image-search service is closed to new users and shuts
   down on 1 Jan 2027. Instead: built-in search of Openverse, Wikimedia Commons
   and Pexels (credit filled in automatically), plus paste, drag or share in
   any image or image link found in a browser.
4. **NCS (revised 2026-12-14):** the app does not read ncs.io. NCS's terms,
   as read on that date, forbid scraping and downloading by automated means,
   so the person downloads a track in their browser (the app opens the site),
   chooses the file in the app, and pastes the credit NCS writes for it. The
   description then carries that credit. An in-app library would need NCS's
   written permission or an official interface. See ADR 0009.
5. **Clips from links:** dependable on PC using yt-dlp, fetched on first use.
   On phones it is best-effort and labelled experimental, because yt-dlp cannot
   run on iOS; local files and direct video links always work.
6. **Export sheet for manual posting:** after export the app shows the video
   file plus a ready-to-copy description (source credits, the NCS credit text
   their policy requires, hashtags), and a share button on phones / "show in
   folder" on PC.
7. **Dropped with posting:** scheduling, image/text posts, account connection.
8. **Not in this plan:** an in-app camera recorder, project sync between
   devices, video effects/transitions.
9. **Licence:** MIT.
10. **Working name:** "Social Sync" (the folder name). Easy to rename before
    the first release.

Note for the README: showing a source credit is good practice but is not the
same as permission to reuse a clip; what gets published is the user's call.

## What the user sees

Project canvas is 1080×1920 at 30 fps.

```
┌───────────────────────┐
│  overlay clip / image │  <- "above head" slot; crop + time range
│  src: Channel Name    │  <- credit, bottom-left of the overlay
├─ TITLE BANNER ────────┤  <- optional bold title text
│                       │
│   base video          │  <- talking head, or a reframed 16:9 recording
│   word captions       │  <- burned-in, timed to speech
└───────────────────────┘
 [timeline: base | overlays | text | captions | music]
```

- **Base video:** one or more local videos played in series. Each clip gets
  its own reframe choice: crop to fill (with a movable crop window), fit with
  blurred background, or stacked (recording on top, second crop or blur
  below). Clips can be added, trimmed, split, reordered and deleted.
  (Several videos in series: maintainer decision, 2026-12-13.)
- **Overlays:** add from a local file, a link, or image search. Pick the time
  range, choose the area to show by moving and zooming a crop window (as in
  the approved mockup, `docs/design/mockups/editor.html`), type or accept the
  source name. Drag and resize on the canvas; defaults to the "above head"
  slot. Several overlays can be on screen at once: each sits on a layer,
  higher layers are drawn on top, and an overlay can be moved forward or
  backward. (Layers: maintainer decision, 2026-12-13.)
- **Text:** title banner and free text, with a few styles.
- **Captions:** generated from speech, editable word by word.
- **Music:** add music files from the device, NCS downloads included, to a
  music row; a volume each for the voice, overlay clips and music; automatic
  lowering under speech; the music credit in the description.
- **Cut silences and fillers:** one action that proposes cuts on the timeline;
  the user accepts or undoes.
- **Export:** H.264/AAC MP4, then the export sheet (call 6).

## Architecture

```
social-sync/
├─ src/                      TypeScript + React interface
│  ├─ project/               project schema (zod), timeline model, layout maths
│  ├─ engine/                canvas compositor, preview clock, MP4 export
│  ├─ features/              editor, overlays, captions, music, images, export
│  └─ platform/              thin wrappers over Tauri commands
├─ src-tauri/                Rust core and app shells (Windows, iOS, Android)
│  └─ src/
│     ├─ media/              probing, file access, link fetching (yt-dlp on PC)
│     ├─ sources/            ncs.rs, images.rs (Openverse/Wikimedia/Pexels)
│     ├─ speech/             on-device speech-to-text (whisper.cpp)
│     └─ commands.rs         the command surface the interface calls
├─ docs/                     architecture, building, SideStore install, ADRs
└─ .github/workflows/        lint, test, build .exe / .apk / unsigned .ipa
```

Rules that keep it maintainable:

- `src/project` and the layout maths are pure functions with no browser or
  Tauri dependencies, so they are unit-tested directly.
- The interface never calls the network for third-party sites; the Rust core
  does (avoids browser cross-origin limits, one place to fix when a site
  changes).
- Every external source (NCS, each image library, link fetching) sits behind
  one interface with its own tests against saved sample responses.

## Standards and documentation (set up in Milestone 0)

- TypeScript strict, ESLint, Prettier, Vitest; rustfmt, clippy, `cargo test`.
- TSDoc / rustdoc on every exported function and command.
- Conventional Commits; CI must pass lint, tests and all three builds.
- `README.md`, `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
  issue and pull-request templates.
- `docs/architecture.md`, `docs/building.md`, `docs/install-sidestore.md`,
  `docs/adr/` (one short record per decision in "My calls").

## Milestones

Each milestone ends with something the maintainer can run. Milestones 1 to 5 each get
their own detailed task plan when reached.

### Milestone 0 — Foundation and proof (do first)

1. `git init`; save this design to
   `docs/superpowers/specs/2026-12-13-social-sync-design.md`; have a fresh
   reviewer read it as a builder and fold in answers; commit.
2. Write the detailed task plan for this milestone (superpowers:writing-plans).
3. Scaffold the Tauri 2 app (React + TypeScript + Vite), standards, docs
   skeleton and CI.
4. CI builds: Windows installer `.exe`, Android `.apk`, and an unsigned `.ipa`
   on a GitHub macOS runner (free for public repositories).
5. **Proof gate:** a hidden test screen composites a local video, an image and
   an audio track on the canvas for 5 seconds and exports an MP4. It must play
   correctly from Windows, an Android device or emulator, and the maintainer's iPhone via
   SideStore.
   - If audio encoding is missing (iOS 17/18), add Mediabunny's AAC encoder
     add-on.
   - The gate also includes a 60-second stress run using real footage from
     each device (a phone-shot video on the phones, a long 16:9 PC recording
     on Windows), recording export time and checking audio stays in sync. A
     5-second clip alone can pass while real footage fails.
   - An emulator does not prove hardware encoding; Android counts as proven
     only on a real device.
   - If export fails on a platform, stop and choose a fallback for that
     platform (native FFmpeg in the Rust core) before Milestone 1.

Needs installing on the PC: Android Studio (SDK, NDK, JDK). iOS builds come
only from CI, so iOS testing is build, download, install through SideStore.

### Milestone 1 — Core editor, all devices

Project save/load; import local videos and play several in series; 16:9 to
vertical reframe modes per clip; trim, split and reorder; overlays from local
video and image files with time range, crop and source credit, several at once
on layers; title and text; preview; export; export sheet. The interface
follows the approved mockup in `docs/design/mockups/editor.html`.

### Milestone 2 — Sound and music

One mix for preview and export: voice, overlay sound and music, each with a
volume, and music lowering under speech. Music files on a music row, the NCS
hand-off (call 4) and the music credit in the description. (Reordered on
2026-12-14: the maintainer asked for sound and NCS first.)

### Milestone 3 — Images and clips from links

Image search plus paste and drag; a clip from a link (PC dependable, phones
experimental).

### Milestone 4 — Speech features

On-device captions with word timing and an editor; cut silences and filler
words as proposed timeline cuts.

### Milestone 5 — Polish and first public release

Layout templates (clip above head, stacked screen recording), caption styles,
a way to save the finished video on phones that cannot share files, release
notes, tagged release with all three downloads.

## Design review answers (builder's calls unless marked)

- **Reference layout:** the reference screenshot (not stored in the
  repository) shows the speaker's video filling the whole 1080×1920 frame, a
  16:9 clip laid over the top portion with small side margins, a bold red
  title banner overlapping the clip's lower edge, and two-line white captions
  with a dark outline over the speaker's chest. So: the base video fills the
  canvas and overlays sit on top of it; the canvas is not split into regions.
- **Native fallback licence:** if a platform needs the native fallback, it
  must be an LGPL build of FFmpeg using only the platform's hardware encoders
  (Media Foundation, VideoToolbox, MediaCodec), or those encoders directly. No
  GPL component (such as x264) is acceptable.
- **Link clipping on phones:** an extractor library inside the Rust core, or
  direct media links only. No third-party extraction service. On PC the
  required site is YouTube; anything else yt-dlp supports is a bonus.
- **Getting images in on iOS:** paste and the file/photo picker only. No iOS
  share extension (Tauri does not scaffold one, and it would use up one of the
  free Apple ID's app IDs).
- **"Stacked" reframe:** the lower region is a second crop of the same
  recording or a blurred fill. Syncing a separate facecam file is out of scope
  until asked for.
- **Pexels key:** each user enters their own free key in settings; Pexels
  search stays hidden until a key is present. Openverse and Wikimedia Commons
  need no key.
- **Caption language (maintainer's answer):** English only. English model first,
  with the speech model downloaded on first use so a multilingual model can be
  chosen later. Filler detection must not rely on the transcript alone, since
  speech models often omit fillers.

- **Test devices (maintainer's answer):** an iPhone with SideStore; no Android
  phone. Android is built and smoke-checked only, and stays marked "not proven
  on real hardware" until someone tests it on a device.
- **Repository (maintainer's answer):** public on GitHub from the start.

## Known risks

- Phone export through the web engine is unproven (Milestone 0 gate).
- Building an unsigned `.ipa` from a Tauri project in CI is community practice
  without an official guide; proven or replaced in Milestone 0.
- SideStore with a free Apple ID: apps expire after 7 days unless refreshed,
  and only 3 apps can be active.
- Link fetching depends on sites that can change without notice.

## Verification

- Unit tests: `npm test` (project model, layout maths, caption timing) and
  `cargo test` (NCS and image parsers against saved samples).
- Lint: `npm run lint`, `cargo clippy -- -D warnings`.
- End to end on each device: build a short from a 16:9 recording with one
  overlay clip (cropped, credited), a title, captions and an NCS track; export;
  confirm the MP4 is 1080×1920 H.264/AAC with `ffprobe` (already installed) and
  plays with sound in the phone's gallery; confirm the export sheet's
  description contains the source and NCS credits.
- CI green on lint, tests and all three builds before each milestone is
  called done.
