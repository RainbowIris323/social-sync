# Architecture

Social Sync is a Tauri 2 app: one TypeScript/React interface and one Rust core,
shipped as a Windows `.exe`, an Android `.apk` and an iOS `.ipa`. See
[the design](superpowers/specs/2026-12-13-social-sync-design.md) for the full
background and the [ADRs](adr/) for the decisions.

## Directory map

```
social-sync/
├─ src/                      TypeScript + React interface
│  ├─ project/               project schema (zod), timeline model, layout maths
│  ├─ engine/                canvas compositor, preview clock, MP4 export
│  ├─ features/
│  │  ├─ home/               the projects home: list, new short, rename, delete
│  │  ├─ editor/             the editor shell, preview, timeline, sheets, autosave
│  │  ├─ export/             the export sheet
│  │  ├─ proof/              the developer export proof
│  │  ├─ dev/                developer screens: storage check, diagnostics
│  │  └─ common/             icons and formatting shared by the screens
│  ├─ styles/                design tokens and base styles, from the approved mockup
│  └─ platform/              thin wrappers over Tauri commands, the Storage interface, error log
├─ src-tauri/                Rust core and app shells (Windows, iOS, Android)
│  └─ src/
│     ├─ storage/            project files, media files and grants, over one root folder
│     ├─ media/              link fetching (yt-dlp on PC)
│     ├─ sources/            ncs.rs, images.rs (Openverse/Wikimedia/Pexels)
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
├─ media/<projectId>/<mediaId>.<ext>  media copied in on phones (.part while copying)
└─ grants.json                     paths of files picked in place on desktop
```

- **Desktop links files in place.** `media_pick` opens the file dialog in Rust,
  records the path in `grants.json` and allows it in the asset protocol, so a
  path never comes from the interface. A linked path that is not in the grants
  is refused.
- **Phones copy files in.** `copyMedia` sends the file in slices (4 MiB, 1 MiB
  on Android) to `media_import_append`; nothing reads a file whole.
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
  or starts within `PREROLL_SECONDS`, and one per video overlay. Its clock
  advances from `performance.now()` and holds while the current clip's video
  seeks or buffers; each animation frame it seeks any video that drifted more
  than `SYNC_TOLERANCE_SECONDS`, plays or pauses it, and paints. Only the
  current clip is heard. `play()` starts the clip's video inside the tap that
  called it; if the autoplay policy refuses it, the preview pauses. A video
  that fails to load or play is painted as missing while the clock runs on.
  The preview pauses when the app or window is hidden and does not resume on
  its own.

## Maintainability rules

1. `src/project` and the layout maths are pure functions with no browser or
   Tauri dependencies, so they are unit-tested directly.
2. The interface never calls the network for third-party sites; the Rust core
   does. This avoids browser cross-origin limits and gives one place to fix
   when a site changes.
3. Every external source (NCS, each image library, link fetching) sits behind
   one interface with its own tests against saved sample responses.
