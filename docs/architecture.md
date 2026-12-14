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

Not every directory exists yet; they appear as the milestones reach them.
Android and iOS projects under `src-tauri/gen/` are generated in CI and are not
committed.

## Maintainability rules

1. `src/project` and the layout maths are pure functions with no browser or
   Tauri dependencies, so they are unit-tested directly.
2. The interface never calls the network for third-party sites; the Rust core
   does. This avoids browser cross-origin limits and gives one place to fix
   when a site changes.
3. Every external source (NCS, each image library, link fetching) sits behind
   one interface with its own tests against saved sample responses.
