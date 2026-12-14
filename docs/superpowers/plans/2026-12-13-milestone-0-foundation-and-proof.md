# Milestone 0 — Foundation and Proof: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A documented, linted, CI-built Tauri 2 app for Windows, Android and iOS whose proof screen composites a video, an image and an audio track into a 5-second 1080×1920 MP4 on each device.

**Architecture:** One React/TypeScript interface in `src/` and a thin Rust shell in `src-tauri/`. Pure geometry and timing live in `src/project` and `src/engine` and are unit-tested; the export path draws frames on a canvas and encodes with WebCodecs through Mediabunny. Mobile projects are generated in CI (no local Android or Apple toolchain yet).

**Tech Stack:** Tauri 2.13, Rust 1.100, React 19, Vite 8, TypeScript (newest version typescript-eslint accepts), Vitest 5 (+ browser mode on the `msedge` channel), ESLint 10, Prettier 3, Mediabunny 1.66 + `@mediabunny/aac-encoder`, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-13-social-sync-design.md`

## Global Constraints

- Export canvas is exactly 1080×1920 at 30 fps; the proof clip is 5 seconds, with a 60-second stress run for the gate.
- Output is MP4 with H.264 video and AAC audio.
- Licence is MIT. No GPL dependency may be added.
- TypeScript strict mode; ESLint and Prettier clean; `cargo fmt --check` and `cargo clippy -- -D warnings` clean.
- TSDoc on every exported TypeScript symbol; rustdoc on every public Rust item and every Tauri command.
- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `ci:`, `test:`).
- The interface makes no network requests to third-party sites.
- Public docs refer to "the maintainer", never to a person by name.
- Package manager is npm (pnpm is not installed). App identifier: `io.github.rainbowiris323.socialsync`. Product name: `Social Sync`.

## Review Focus

1. **No AAC encoder (iOS 17/18 WebView):** export must still contain audio, via the add-on encoder. Test in Task 3 (`planExport`).
2. **No H.264 encoder or no WebCodecs:** the user gets a named reason, never a hang or a blank file. Test in Task 3 (`planExport`) and Task 4 (screen shows the reason).
3. **Phone-shot video with rotation metadata:** drawn upright, not sideways. Test in Task 2 (`displaySize`) and Task 3 (browser export of a rotated fixture).
4. **Audio shorter than the clip, or video with no audio track:** export completes; missing audio is silence. Test in Task 2 (`audioWindow`) and Task 3.
5. **Multi-gigabyte source recording:** inputs are streamed, never read whole into memory. Test in Task 3 (input whose `arrayBuffer()` throws).

---

## File Structure

| Path | Responsibility |
|---|---|
| `src/project/geometry.ts` | `Size`, `Rect`, fit/crop/rotation maths (pure) |
| `src/project/layout.ts` | Canvas constants and named slots (pure) |
| `src/engine/timing.ts` | Frame and audio-window arithmetic (pure) |
| `src/engine/capabilities.ts` | Detect encoders; decide the export plan |
| `src/engine/proofExport.ts` | Compose and encode the proof clip; probe an MP4 |
| `src/features/proof/ProofScreen.tsx` | Developer proof screen |
| `src/platform/appInfo.ts`, `src/platform/saveFile.ts` | Wrappers over Tauri commands and plugins |
| `src-tauri/src/commands.rs` | Tauri command surface (`app_info`) |
| `tests/fixtures/` | Tiny generated media fixtures (script-built, committed) |
| `.github/workflows/ci.yml`, `build.yml` | Checks; `.exe` / `.apk` / unsigned `.ipa` artifacts |
| `docs/` | `architecture.md`, `building.md`, `install-sidestore.md`, `adr/`, `proofs/` |

---

### Task 1: Scaffold, standards and repository documents

**Files:**
- Create: Tauri 2 React-TS scaffold at the repository root (`package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/main.tsx`, `src/App.tsx`, `src-tauri/**`)
- Create: `eslint.config.js`, `.prettierrc.json`, `.editorconfig`, `.gitignore` (must ignore `src-tauri/gen/android` and `src-tauri/gen/apple`, which CI generates), `.gitattributes`, `vitest.config.ts`, `src-tauri/rustfmt.toml`
- Create: `LICENSE` (MIT, holder "Social Sync contributors"), `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), `.github/ISSUE_TEMPLATE/bug_report.md`, `.github/ISSUE_TEMPLATE/feature_request.md`, `.github/pull_request_template.md`
- Create: `docs/architecture.md`, `docs/adr/0001-tauri-2.md`, `0002-webcodecs-mediabunny-rendering.md`, `0003-no-automatic-posting.md`, `0004-image-sources.md`, `0005-mit-licence.md`
- Create: `src-tauri/src/commands.rs`, `src/platform/appInfo.ts`
- Test: `src/platform/appInfo.test.ts`, Rust unit test inside `commands.rs`

**Interfaces:**
- Produces (Rust): `#[tauri::command] pub fn app_info() -> AppInfo` where `AppInfo { version: String, platform: String }` (serde camelCase; `platform` is `std::env::consts::OS`).
- Produces (TS): `export interface AppInfo { version: string; platform: string }` and `export async function getAppInfo(): Promise<AppInfo>` in `src/platform/appInfo.ts`.
- Produces (npm scripts): `dev`, `build`, `lint` (eslint + `prettier --check .`), `format`, `typecheck`, `test` (vitest run, node environment), `tauri`.

- [ ] **Step 1:** Scaffold with `npm create tauri-app@latest` (template `react-ts`, npm) into a temp directory and move the result to the repository root, keeping `docs/`. Set identifier and product name from Global Constraints in `src-tauri/tauri.conf.json`. Remove the template's demo greeting, logos and CSS.
- [ ] **Step 2:** Add dev dependencies: eslint, typescript-eslint, eslint-plugin-react-hooks, eslint-plugin-tsdoc, prettier, vitest. If typescript-eslint's peer range rejects the installed TypeScript, pin TypeScript to the newest version it accepts and record that in `docs/adr/0001-tauri-2.md`.
- [ ] **Step 3:** Configure ESLint flat config: `strictTypeChecked` + `stylisticTypeChecked`, `tsdoc/syntax: error`, react-hooks recommended; ignore `dist`, `src-tauri/target`, `src-tauri/gen`. `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`.
- [ ] **Step 4: Write the failing tests.**

```ts
// src/platform/appInfo.test.ts
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => ({ version: '0.1.0', platform: 'windows' })) }));
it('asks the core for app info', async () => {
  expect(await getAppInfo()).toEqual({ version: '0.1.0', platform: 'windows' });
  expect(invoke).toHaveBeenCalledWith('app_info');
});
```

```rust
// in src-tauri/src/commands.rs
#[test] fn app_info_reports_package_version() {
    let info = app_info();
    assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
    assert!(!info.platform.is_empty());
}
```

- [ ] **Step 5:** Run `npm test` and `cargo test --manifest-path src-tauri/Cargo.toml`; both fail (symbols missing).
- [ ] **Step 6:** Implement `app_info` (registered in the `invoke_handler`) and `getAppInfo`. `App.tsx` renders the product name and `v{version} · {platform}`.
- [ ] **Step 7:** Run `npm run lint && npm run typecheck && npm test && cargo fmt --manifest-path src-tauri/Cargo.toml --check && cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings && cargo test --manifest-path src-tauri/Cargo.toml`. Expected: all pass.
- [ ] **Step 8:** Write the repository documents. `README.md`: what it is, status (pre-release), platforms, quick start, the credit-is-not-permission note from the spec, licence. `CONTRIBUTING.md`: prerequisites, the commands in Step 7, Conventional Commits, doc-comment rule. `docs/architecture.md`: the directory map and the three maintainability rules from the spec. Each ADR: context, decision, consequences, in under 30 lines, taken from the spec's "Approach and builder's calls".
- [ ] **Step 9:** Run `npm run tauri build`. Expected: an installer under `src-tauri/target/release/bundle/nsis/`.
- [ ] **Step 10:** Commit: `chore: scaffold Tauri app with standards and project docs`.

### Task 2: Geometry, layout and timing (pure)

**Files:**
- Create: `src/project/geometry.ts`, `src/project/layout.ts`, `src/engine/timing.ts`
- Test: `src/project/geometry.test.ts`, `src/engine/timing.test.ts`

**Interfaces — Produces:**

```ts
// geometry.ts
export interface Size { width: number; height: number }
export interface Rect { x: number; y: number; width: number; height: number }
export type Rotation = 0 | 90 | 180 | 270;
/** Largest rect with content's aspect ratio centred inside frame. */
export function containRect(content: Size, frame: Rect): Rect;
/** Centred region of content (in content pixels) matching targetAspect (width / height). */
export function coverCrop(content: Size, targetAspect: number): Rect;
/** Size as displayed after applying rotation metadata. */
export function displaySize(coded: Size, rotation: Rotation): Size;

// layout.ts
export const CANVAS: Size;            // { width: 1080, height: 1920 }
export const FPS = 30;
export const ABOVE_HEAD_SLOT: Rect;   // { x: 60, y: 120, width: 960, height: 540 }

// timing.ts
export function frameCount(durationSeconds: number, fps: number): number;   // Math.round(duration * fps)
export function frameTime(index: number, fps: number): number;              // index / fps
/** How much source audio to copy and how much silence to append to fill the clip. */
export function audioWindow(sourceSeconds: number, clipSeconds: number): { copySeconds: number; padSeconds: number };
```

- [ ] **Step 1: Write the failing tests** with these assertions:
  - `containRect({1920,1080}, ABOVE_HEAD_SLOT)` → `{ x: 60, y: 120, width: 960, height: 540 }`.
  - `containRect({1080,1920}, ABOVE_HEAD_SLOT)` → `{ x: 388.125, y: 120, width: 303.75, height: 540 }`.
  - `containRect({1000,1000}, {x:0,y:0,width:1000,height:500})` → `{ x: 250, y: 0, width: 500, height: 500 }`.
  - `coverCrop({1920,1080}, 9/16)` → `{ x: 656.25, y: 0, width: 607.5, height: 1080 }`.
  - `coverCrop({1080,1920}, 9/16)` → `{ x: 0, y: 0, width: 1080, height: 1920 }`.
  - `displaySize({1920,1080}, 90)` → `{1080,1920}`; with `180` → `{1920,1080}`.
  - `containRect` and `coverCrop` throw `RangeError` for a zero or negative dimension.
  - `frameCount(5, 30)` → `150`; `frameTime(45, 30)` → `1.5`.
  - `audioWindow(2, 5)` → `{ copySeconds: 2, padSeconds: 3 }`; `audioWindow(8, 5)` → `{ 5, 0 }`; `audioWindow(0, 5)` → `{ 0, 5 }`.
- [ ] **Step 2:** `npm test` → fails (modules missing).
- [ ] **Step 3:** Implement the three modules with TSDoc.
- [ ] **Step 4:** `npm test && npm run lint` → pass.
- [ ] **Step 5:** Commit: `feat: add geometry, layout and timing primitives`.

### Task 3: Capability detection and proof export

**Files:**
- Create: `src/engine/capabilities.ts`, `src/engine/proofExport.ts`
- Create: `scripts/make-fixtures.mjs` (runs the local `ffmpeg`), `tests/fixtures/landscape.mp4` (1 s, 320×180, with AAC tone), `tests/fixtures/rotated.mp4` (1 s, coded 320×180 with 90° rotation metadata, no audio), `tests/fixtures/card.png` (320×180), `tests/fixtures/tone.wav` (2 s)
- Create: `vitest.browser.config.ts`; npm script `test:export` (Vitest browser mode, Playwright provider, `channel: 'msedge'`, headless)
- Test: `src/engine/capabilities.test.ts` (node), `src/engine/proofExport.browser.test.ts` (browser)

**Interfaces:**
- Consumes: everything Task 2 produces.
- Produces:

```ts
// capabilities.ts
export interface ExportCapabilities { h264Encode: boolean; aacEncode: boolean }
export type ExportPlan =
  | { ok: true; audioEncoder: 'native' | 'addon' }
  | { ok: false; reason: 'no-webcodecs' | 'no-h264-encoder' };
/** Returns null when the WebCodecs video encoder API is absent. Checks H.264 at 1080×1920@30 and AAC-LC stereo 48 kHz. */
export async function detectCapabilities(): Promise<ExportCapabilities | null>;
export function planExport(caps: ExportCapabilities | null): ExportPlan;

// proofExport.ts
export interface ProofInputs { video: Blob; image: Blob; audio: Blob }
export interface ProofResult { file: Blob; plan: ExportPlan }
export interface Mp4Summary { width: number; height: number; durationSeconds: number; videoCodec: string; audioCodec: string | null }
export class ExportUnsupportedError extends Error { readonly reason: 'no-webcodecs' | 'no-h264-encoder' }
/** Base video cover-cropped to the full canvas; image contained in ABOVE_HEAD_SLOT; audio from `audio` only, padded with silence. */
export interface ProofOptions { durationSeconds?: 5 | 60; onProgress?: (fraction: number) => void }  // default 5
export async function exportProofClip(inputs: ProofInputs, options?: ProofOptions): Promise<ProofResult>;
export async function probeMp4(file: Blob): Promise<Mp4Summary>;
```

- [ ] **Step 1: Write the failing node tests** for `planExport`:
  - `null` → `{ ok: false, reason: 'no-webcodecs' }`
  - `{ h264Encode: false, aacEncode: true }` → `{ ok: false, reason: 'no-h264-encoder' }`
  - `{ h264Encode: true, aacEncode: true }` → `{ ok: true, audioEncoder: 'native' }`
  - `{ h264Encode: true, aacEncode: false }` → `{ ok: true, audioEncoder: 'addon' }`
- [ ] **Step 2:** `npm test` → fails. Implement `capabilities.ts`. `npm test` → passes.
- [ ] **Step 3:** Write `scripts/make-fixtures.mjs`, run it, commit the fixtures (each under 100 kB).
- [ ] **Step 4: Write the failing browser tests** (`proofExport.browser.test.ts`, fixtures fetched as Blobs):
  - *exports the proof clip:* `probeMp4(result.file)` → `width 1080`, `height 1920`, `videoCodec` starts with `avc`, `audioCodec` starts with `mp4a` or equals `aac`, `durationSeconds` within `5 ± 0.1`; `onProgress`'s last value is `1`.
  - *draws rotated video upright:* with `rotated.mp4` as `video`, export succeeds and a frame decoded at 0.5 s is not uniformly black in the canvas's bottom half (sample 5 pixels).
  - *pads short audio:* with the 2 s `tone.wav`, duration is still `5 ± 0.1` and an audio track exists.
  - *streams inputs:* wrap each input in a `Blob` subclass whose `arrayBuffer()` throws; export still succeeds.
  - *reports unsupported:* with `VideoEncoder` deleted from `globalThis`, `exportProofClip` rejects with `ExportUnsupportedError` whose `reason` is `'no-webcodecs'`.
- [ ] **Step 5:** `npm run test:export` → fails (module missing).
- [ ] **Step 6:** Implement `proofExport.ts` on Mediabunny. Read the installed package's type declarations first and use its current API names. Approach: `Input` over `BlobSource` for each media input; a canvas sink for upright video frames; `OffscreenCanvas` (fall back to a detached `<canvas>`) for composition; a canvas video source (`avc`) and an audio-buffer source (`aac`) into an `Output` with the MP4 format and an in-memory target; call the add-on's registration function only when `plan.audioEncoder === 'addon'`. Hold the last video frame if the source is shorter than the clip. Never hold more than a few decoded frames in memory at once.
- [ ] **Step 7:** `npm run test:export && npm test && npm run lint` → pass.
- [ ] **Step 8:** Commit: `feat: add capability detection and proof clip export`.

### Task 4: Proof screen

**Files:**
- Create: `src/features/proof/ProofScreen.tsx`, `src/features/proof/ProofScreen.css`, `src/platform/saveFile.ts`
- Modify: `src/App.tsx` (render `ProofScreen` when `location.hash === '#proof'`; footer link "Developer: export proof"), `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json` (dialog + fs plugins, desktop only)
- Test: `src/features/proof/ProofScreen.test.tsx` (jsdom + @testing-library/react)

**Interfaces:**
- Consumes: `detectCapabilities`, `planExport`, `exportProofClip`, `probeMp4`, `ExportUnsupportedError`, `getAppInfo`.
- Produces: `export function ProofScreen(): JSX.Element`; `export async function saveFile(suggestedName: string, data: Blob): Promise<string | null>` (desktop save dialog; resolves `null` when cancelled or on mobile).

- [ ] **Step 1: Write the failing tests** (engine modules mocked):
  - Export button is disabled until a video, an image and an audio file are chosen.
  - When `planExport` returns `{ ok: false, reason: 'no-h264-encoder' }`, the screen shows "This device cannot encode H.264 video" and the button stays disabled.
  - After a successful export the screen shows the probe values as text (`1080×1920`, the codecs, the duration), the audio encoder used (`native` or `addon`), and a `<video>` whose `src` is an object URL.
  - A rejected export shows the error message and re-enables the button.
- [ ] **Step 2:** `npm test` → fails.
- [ ] **Step 3:** Implement. Three `<input type="file">` controls (`accept` video/image/audio), a 5 s / 60 s duration choice, capability summary, progress bar, elapsed export time, result panel, "Save copy" button shown only when `getAppInfo().platform` is `windows`, `macos` or `linux`. Layout must be usable at 360 px wide. Revoke object URLs on unmount.
- [ ] **Step 4:** `npm test && npm run lint && npm run typecheck` → pass.
- [ ] **Step 5:** Run `npm run tauri build`, launch the built app, open the proof screen, export with the fixtures' full-size equivalents, save, and run `ffprobe` on the saved file. Expected: `h264`, `1080x1920`, `aac`, duration ≈ 5 s.
- [ ] **Step 6:** Commit: `feat: add developer proof screen`.

### Task 5: Continuous integration and device builds

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/workflows/build.yml`
- Create: `docs/building.md`, `docs/install-sidestore.md`

**Interfaces:**
- Consumes: npm scripts from Task 1.
- Produces: workflow artifacts named `social-sync-windows` (NSIS `.exe`), `social-sync-android` (`.apk`, debug-signed so it installs), `social-sync-ios-unsigned` (`.ipa`).

- [ ] **Step 1:** `ci.yml` on push and pull request: Ubuntu job runs `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`; Rust job (Ubuntu, with Tauri's Linux system packages) runs `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`.
- [ ] **Step 2:** `build.yml` on push to `main`, pull requests and manual dispatch, three jobs:
  - `windows-latest`: `npm ci`, `npm run tauri build`, upload the NSIS installer.
  - `ubuntu-latest`: JDK 17, Android SDK + NDK, Rust Android targets, `npm run tauri android init`, `npm run tauri android build -- --apk --debug`, upload the universal APK.
  - `macos-26`: Rust target `aarch64-apple-ios`, `npm run tauri ios init`, build the app for `iphoneos` with code signing disabled, zip it as `Payload/Social Sync.app` into the `.ipa`, upload.
- [ ] **Step 3:** The maintainer approved a public repository named `social-sync` on 2026-12-13. Create it with `gh repo create social-sync --public --source . --remote origin`, push `main` and the working branch, and open a pull request from the working branch so the workflows run.
- [ ] **Step 4:** Iterate until all jobs are green. For the iOS job, first try `xcodebuild` on the generated project with `CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=""`; if Tauri's Xcode build phase refuses to run outside the Tauri CLI, check the current Tauri iOS documentation for an unsigned or simulator-free build path and use that. Record what worked in `docs/building.md`. If no unsigned path exists, stop and report: that changes the spec's delivery route for iOS.
- [ ] **Step 5:** Verify the artifacts: the `.ipa` unzips to `Payload/*.app` containing an arm64 executable and `Info.plist` with the identifier from Global Constraints; the `.apk` lists that identifier (`aapt dump badging` in the job log).
- [ ] **Step 6:** Write `docs/building.md` (prerequisites per platform, local Windows build, how CI builds mobile, how to add Android Studio later) and `docs/install-sidestore.md` (download the `.ipa` artifact, add it in SideStore, the 7-day refresh and 3-app limits from the spec).
- [ ] **Step 7:** Commit as work proceeds: `ci: add checks and device build workflows`, `docs: add build and SideStore install guides`.

### Task 6: Proof gate

**Files:**
- Create: `docs/proofs/2026-12-milestone-0-export.md`

- [ ] **Step 1:** Windows: record the `ffprobe` output from Task 4 Step 5 and the `npm run test:export` result, then run the 60 s export with a long 16:9 PC recording as the video and record the elapsed time and `ffprobe` output.
- [ ] **Step 2:** The maintainer has an iPhone and no Android phone. Ask the maintainer to install the `.ipa` (SideStore), open the proof screen, and run both the 5 s and the 60 s export using a video, a photo and an audio file from the device. Report for each: the capability summary shown, the probe values shown, whether the result plays with sound and stays in sync to the end, and the elapsed time shown. Android is recorded as "builds; not proven on real hardware".
- [ ] **Step 3:** Record the three results in the proof document. For any platform that fails, record the reason shown and decide the fallback named in the spec (native FFmpeg in the Rust core) before Milestone 1 is planned.
- [ ] **Step 4:** Commit: `docs: record milestone 0 export proof`.
