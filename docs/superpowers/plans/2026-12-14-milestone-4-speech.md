# Milestone 4: Captions and Cuts from Speech Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new Captions tool makes word-timed captions from what is said in the video, on the device, draws them burned into the preview and the export in three styles, lets each word be corrected, and proposes cuts of silences and filler words that the person applies with one press.

**Architecture:** The page already decodes sound (Mediabunny), so it produces 16 kHz mono samples, finds voiced and silent stretches by energy, and hands the Rust core one chunk of at most 28 seconds at a time. The core runs whisper.cpp (through the `whisper-rs` crate, CPU only) on each chunk and returns words with start and end times. Words are stored in the project per media file in **source time**, so they stay right when clips are cut, trimmed or reordered. The speech model is one file downloaded once through the guarded fetch of Milestone 3 when the person presses Download. Captions are one more draw operation in the shared scene, so preview and export cannot differ.

**Tech Stack:** Rust (Tauri 2.13, `whisper-rs` 0.16 bundling whisper.cpp, `sha2`, the existing `reqwest`/`tokio`), TypeScript 6 strict, React 19, zod 4, Mediabunny, Vitest 5, Playwright for browser tests and the built-app proof.

**Spec:** `docs/superpowers/specs/2026-12-13-social-sync-design.md` (Milestone 4, "Speech features"; "Caption language: English only… model downloaded on first use… Filler detection must not rely on the transcript alone"). Mockup: `docs/design/mockups/editor.html`, the Captions sheet and the Captions timeline row. ADR 0007 (one scene for preview and export), ADR 0010 (fetching).

## Scope decided before this plan

- **In:** English captions with per-word times; three caption styles, one or two lines, three positions; correcting and removing words; "Cut silences"; "Cut filler words" with a review list; one model (`ggml-base.en-q5_1.bin`) downloaded on a button press.
- **Changed from the mockup, on purpose:** the mockup shows "Cut silences" and "Cut filler words" as switches. A cut changes the clips on the timeline and is taken back with Undo, so they are rows with a button, not switches.
- **Out:** other languages, choosing a model, speaker labels, moving a word's time by hand, caption fonts beyond the app's text font, cloud speech services (never), translating.
- **Engine fallback rule:** Task 1 is a build gate. If `whisper-rs` cannot be built for 32-bit Android (`armv7`, `i686`), the speech engine is compiled out on those two targets and the app says captions are not available there. If it cannot be built for iOS or 64-bit Android after honest attempts, stop and report: the controller decides (the fallback is a web-view engine, which is a different plan).

## Global Constraints

- Licence: MIT project. **No GPL, LGPL or non-commercial dependency or model.** Every new crate's licence is checked and added to `THIRD_PARTY_NOTICES.md`; the model's licence (MIT) and source are listed there too.
- **Sound never leaves the device.** No speech service is called. The only network request this milestone adds is the model download, and it happens only when the person presses Download.
- **The interface makes no request to another site.** The content security policy is not loosened. The model is downloaded by the Rust core.
- Model (exact values): file `ggml-base.en-q5_1.bin`; `59_721_011` bytes; SHA-256 `4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f`; address `https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.en-q5_1.bin`. Redirects are followed only to `huggingface.co` or a host ending in `.hf.co`, over `https` on the default port (the Milestone 3 pinned-client rule). The User-Agent is the short one, `SocialSync/<version>`. A file whose size or SHA-256 differs is deleted and refused.
- Automated tests and the proof script make **no request to a real site**. Model downloads in tests come from a server on `127.0.0.1`. No test needs the real model except ones marked `#[ignore]` (Rust) or the built-app proof, which take the model's path from outside the repository.
- **No speech recording and no model file is committed.** Speech tests use made-up word lists and synthetic sound (tones and silence). The proof takes `--model` and `--speech` paths.
- Storage rules from ADR 0006 hold: a file path never comes from the interface; nothing reads a whole media file into memory; the model lives at `<app data>/models/ggml-base.en-q5_1.bin`, written through a `.part` file and renamed when verified.
- Speech sample format between page and core: 16 000 Hz, mono, signed 16-bit little-endian, at most `28` seconds (`448_000` samples, `896_000` bytes) per call.
- Project format stays **version 2**: this milestone gives the reserved optional `captions` field its shape and adds one optional `captionStyle` field. A project without them loads as before.
- Caption words are stored in **source time** (seconds in the media file), never timeline time.
- Times, frames and limits already in the code are reused, not redefined: `FPS`, `MIN_CLIP_SECONDS`, `EPSILON`, `snapToFrame`.
- Public files and commit messages say "the maintainer", never a person's name; no email address; no machine user-profile or temp paths; no IP address other than `127.0.0.1`. The handle appears only in the repository URL and the app identifier.
- Never run `git config`. Never push, merge or force anything; the controller handles the remote.
- Vitest runs from **PowerShell** (`npm test`, `npm run test:export`); it fails from Git Bash. Rust checks: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, all in `src-tauri/`.
- TSDoc on every exported TypeScript item and rustdoc on every public Rust item, in the plain style of the files around them. Interface copy is given in this plan verbatim; use it exactly.
- `whisper-rs` and whisper.cpp move quickly: read the crate's documentation on docs.rs for the pinned version before using an API named in this plan, and say in the report where the plan's name for something differs from the crate's.

## Review Focus

1. **A video with no sound, or sound that cannot be decoded.** The Captions sheet says so (`This video has no sound to caption.`) and neither cut row offers anything; nothing throws.
2. **Cancel and close mid-run.** Closing the sheet or pressing Cancel during the model download or during listening stops the work, frees the model from memory, leaves no `.part` file and no half-written captions, and a second run then works.
3. **Captions after edits.** After cutting silences, splitting, trimming, reordering clips or using the same video twice, each word still appears exactly while it is spoken, and no word from a removed stretch is shown.
4. **Cuts that would break the timeline.** A proposed cut that would leave a piece shorter than `MIN_CLIP_SECONDS`, remove a whole clip, or remove the last clip is adjusted or skipped; the Video row never ends up empty; overlays and text move with the cut as they do for Delete; all cuts of one press are one Undo.
5. **A long or awkward recording.** Twenty minutes of video, a recording that is silent throughout, one with constant background noise (no pause ever below the threshold), and one that is a single unbroken 90-second sentence: each finishes, with a sentence when there is nothing to show.

## File Structure

Rust (`src-tauri/src/`):
- `speech/mod.rs` — the module's public face: `SpeechState`, `Status`, `SpokenWord`, the error sentences.
- `speech/model.rs` — the model's description (`ModelSpec`), where it is stored, checking and downloading it.
- `speech/engine.rs` — loading the model and transcribing one chunk with whisper.cpp (compiled only where the engine is supported).
- `speech/words.rs` — pure: turning whisper's tokens into words with times.
- `net/download.rs`, `net/sniff.rs` — a way to download a file that is not a picture or a video, checked by size and SHA-256.
- `commands.rs`, `lib.rs` — the commands `speech_status`, `speech_model_download`, `speech_model_cancel`, `speech_transcribe`, `speech_cancel`, `speech_close`.

TypeScript (`src/`):
- `project/speechMath.ts` — pure: energy envelope, voiced stretches, silences, chunk plan.
- `engine/speechAudio.ts` — reads a media file's sound as 16 kHz mono.
- `project/captions.ts` — pure: the caption model (words per media, pages, what is shown at a time), filler finding.
- `project/cuts.ts` — pure: turning source-time ranges into timeline cuts and applying them (`cutRanges`).
- `project/schema.ts`, `project/edits.ts` — the typed `captions` and `captionStyle` fields and their edit actions.
- `platform/speech.ts`, `platform/tauriSpeech.ts`, `platform/memorySpeech.ts` — the `Speech` seam.
- `engine/scene.ts`, `engine/paint.ts`, `engine/captionLayout.ts` — the caption draw operation.
- `features/editor/captions/` — `CaptionsSheet.tsx`, `CaptionsSheet.css`, `useCaptioning.ts`, `WordList.tsx`, `CutRows.tsx`, `FillerReview.tsx`, with tests.
- `features/editor/` — tool rail, sheet registry, timeline row.

Scripts and documents: `scripts/proof-m4.mjs`, `scripts/lib/stub-sources.mjs` (serves the model), `docs/proofs/2026-12-milestone-4-speech.md`, `docs/adr/0011-captions-and-cuts-from-speech.md`, the guide, architecture, building, README, `THIRD_PARTY_NOTICES.md`.

---

### Task 1: The speech engine in the core, and the build gate

**Files:**
- Create: `src-tauri/src/speech/mod.rs`, `src-tauri/src/speech/engine.rs`, `src-tauri/src/speech/words.rs`
- Modify: `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`, `src-tauri/src/commands.rs`, `.github/workflows/build.yml`, `.github/workflows/ci.yml` (only what the new build needs), `src-tauri/.cargo/config.toml` (create if the iOS build needs it), `THIRD_PARTY_NOTICES.md`, `docs/building.md` (the new build needs, in a few lines)

**Interfaces:**
- Produces (Rust, `speech`):
  - `pub struct SpokenWord { pub text: String, pub start: f32, pub end: f32 }` (serde camelCase; seconds from the start of the chunk).
  - `pub const SAMPLE_RATE: u32 = 16_000; pub const MAX_CHUNK_SAMPLES: usize = 448_000;`
  - `pub const SUPPORTED: bool` — `true` where the engine is compiled in.
  - `engine::Engine::load(model: &Path) -> Result<Engine, StorageError>` and `Engine::transcribe(&mut self, samples: &[i16], cancelled: &AtomicBool) -> Result<Vec<SpokenWord>, StorageError>`.
  - `words::words_from_tokens(tokens: &[Token]) -> Vec<SpokenWord>` with `pub struct Token { pub text: String, pub start: f32, pub end: f32 }`.
- The command surface is added in Task 3; this task ends with the engine linked into the app (a `pub fn` reachable from `lib.rs` is enough to stop it being dropped) and building everywhere.

- [ ] **Step 1: `words.rs`, test first.** `words_from_tokens` rules: whisper marks a new word by a leading space in the token's text; tokens without one join the word before; special tokens (text that starts with `[_` or `<|`) and empty tokens are skipped; a token that is only punctuation (`. , ! ? ; : " ) ]` and the like) joins the word before and does not move its end time; a word's `start` is its first token's start and its `end` is its last non-punctuation token's end; if a word's end is not after its start, the end becomes start + 0.05; words are returned in time order with `start` never before the previous word's `start`; text is trimmed and at most 80 characters. Tests: `" Hello" "," " wor" "ld" "."` → `Hello,` and `world.` with the right times; specials skipped; a leading punctuation-only token is dropped; an empty input gives an empty list.

- [ ] **Step 2: Add `whisper-rs` (version `0.16`, no features) and write `engine.rs`.** CPU only. Parameters, read against the crate's documentation: English, no translation, no context carried between calls, token-level timestamps on, the DTW token timestamps with the base-English preset when the crate offers it (in whisper.cpp 1.8.3 the DTW time of a token is its **end**; use it as the token's end and the previous token's end as its start, falling back to the ordinary token times when the DTW time is missing), printing off, threads `min(4, available cores)`, initial prompt exactly `Um, uh, so, like, you know, I mean... okay.` (it makes the model keep filler sounds more often). The cancel flag is checked through whisper's abort callback. Samples are converted from `i16` to `f32` in `[-1, 1]`. An input longer than `MAX_CHUNK_SAMPLES` is refused. Whisper's own log output goes nowhere a person sees. Error sentences (code `refused` unless said): the model cannot be loaded → `The speech model could not be opened. Download it again.`; the run fails → `Captions could not be made from this part of the video.`; cancelled → code `cancelled`.
  The whole `engine` module and the dependency are behind `#[cfg(...)]` for supported targets (decided in Step 4); elsewhere `SUPPORTED` is `false`.

- [ ] **Step 3: Tests that do not need the model.** `Engine::load` on a missing file and on a file of random bytes gives the open sentence (no panic, no abort of the process — if whisper.cpp aborts on a bad file, validate the file's magic bytes before handing it over and say so in the report). One `#[ignore]` test reads the model path from the environment variable `SOCIAL_SYNC_TEST_MODEL` and a 16 kHz mono WAV path from `SOCIAL_SYNC_TEST_SPEECH`, transcribes, and prints the words (for the controller and the proof; it asserts only that at least one word came back).

- [ ] **Step 4: Make it build on Windows locally, then prepare CI.** Run `cargo build` and the Rust checks on Windows. Then make the three CI jobs able to build it: CMake and libclang where the runner lacks them; for iOS, `IPHONEOS_DEPLOYMENT_TARGET` set for the cargo build inside Xcode (the known fix is an `[env]` entry in `src-tauri/.cargo/config.toml` equal to the app's minimum iOS version; if `tauri.conf.json` sets none, use `17.0` and set `bundle.iOS.minimumSystemVersion` to match); for Android, `GGML_NATIVE=OFF`, the NDK sysroot for bindgen per target (`BINDGEN_EXTRA_CLANG_ARGS_<triple>`), and `libc++_shared.so` packaged if the crate links it. Record in the report every setting added and why. You cannot run CI yourself: report DONE when the Windows build and all local checks pass and the workflow changes are committed; the controller pushes and watches CI, and resumes you with any failure's log.

- [ ] **Step 5: Commit**

```bash
git add src-tauri .github docs/building.md THIRD_PARTY_NOTICES.md
git commit -m "feat(core): add the on-device speech engine"
```

### Task 2: The speech model: where it lives, checking it, downloading it

**Files:**
- Create: `src-tauri/src/speech/model.rs`
- Modify: `src-tauri/src/speech/mod.rs`, `src-tauri/src/net/download.rs`, `src-tauri/src/net/mod.rs` (only if a helper must become public), `src-tauri/Cargo.toml` (`sha2`), `THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: `net::NetConfig::{client_for_hosts, is_automation}`, `net::download`'s cancel, progress and stall handling, `storage` error types, the `.part`-then-rename pattern of `storage/media.rs`.
- Produces:
  - `pub struct ModelSpec { pub file: &'static str, pub url: String, pub bytes: u64, pub sha256: [u8; 32] }` and `ModelSpec::standard(config: &NetConfig) -> ModelSpec` (the values in Global Constraints; under the automation origin the address is `<origin>/speech/ggml-base.en-q5_1.bin`, size and SHA-256 unchanged).
  - `pub fn model_path(root: &Path, spec: &ModelSpec) -> PathBuf` (`<root>/models/<file>`), `pub fn model_ready(root: &Path, spec: &ModelSpec) -> bool` (the file exists with exactly `bytes` bytes; the hash was checked when it was written).
  - `pub async fn download_model(root: &Path, config: &NetConfig, spec: &ModelSpec, progress: &(dyn Fn(u64, u64) + Send + Sync), cancel: &Cancel) -> Result<(), StorageError>`.

- [ ] **Step 1: A checked binary download in `net`, test first.** A function beside `download` for a file that is not a picture or a video: no sniffing; the caller gives the exact size expected and the limit is that size (one byte more is refused as it arrives); a `Content-Length` that differs from the expected size is refused before the body is read; the bytes are hashed with SHA-256 as they arrive; the same guards as `download` otherwise (https, public addresses, pinned hosts and redirects through the client given, connect and stall time-outs, cancel, busy answers). Tests against the loopback test server: the right file arrives and its hash matches; a short body, a long body, a wrong `Content-Length`, a stall, a cancel and a `429` each fail with the right code and write nothing that stays.

- [ ] **Step 2: `model.rs`, test first.** `download_model` writes `<root>/models/<file>.part`, appending in pieces of at most 1 MiB, renames it to `<file>` only when the size and SHA-256 match, and removes the `.part` file on every other exit (also when dropped mid-way). A hash mismatch gives `The speech model did not arrive intact. Try again.` (code `refused`). A network failure keeps the Milestone 3 sentences. Starting a download removes a stale `.part` file first. The client is pinned to `huggingface.co` and hosts ending in `.hf.co` (a suffix rule: add what `client_for_hosts` needs to express it, keeping its exact-host behaviour for the image services) and sends `FETCH_USER_AGENT`. Tests with a small made-up `ModelSpec` served from the loopback server: success leaves exactly the file; mismatch, cancel and failure leave nothing; `model_ready` is false for a file of the wrong size; a redirect to another host is refused; a second download while a model is ready replaces it only after the new one is verified.

- [ ] **Step 3: Commit**

```bash
git add src-tauri THIRD_PARTY_NOTICES.md
git commit -m "feat(core): download and verify the speech model"
```

### Task 3: The speech commands

**Files:**
- Modify: `src-tauri/src/speech/mod.rs`, `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces (the contract the interface uses, all camelCase):
  - `speech_status() -> { supported: bool, modelReady: bool, modelBytes: u64 }`
  - `speech_model_download(onProgress: Channel<{ received: u64, total: u64 }>) -> ()`; `speech_model_cancel() -> ()`
  - `speech_transcribe(request: tauri::ipc::Request) -> { words: SpokenWord[] }` — the request body is the raw sample bytes (16-bit little-endian, mono, 16 kHz).
  - `speech_cancel() -> ()` (stops the chunk being transcribed), `speech_close() -> ()` (frees the loaded model).
- `pub struct SpeechState` managed by Tauri: at most one model download and one transcription at a time; a second gets code `busy` with `The speech model is already being downloaded.` or `Captions are already being made.`

- [ ] **Step 1: `SpeechState` and its rules, test first** (the state's logic is testable without Tauri): the engine is loaded on the first `transcribe` and kept until `close`; `close` during a transcription cancels it and frees the engine when it ends; `transcribe` without a ready model gives `Download the speech model first.` (code `refused`); bytes of odd length or more than `896_000` are refused with `That piece of sound is not in a form the app can read.`; on an unsupported target every command answers, `status` with `supported: false` and the others with `Captions are not available on this device yet.`; transcription runs on a blocking thread, never on the async runtime's workers; progress for the download is sent at most every 100 ms and once at the end.

- [ ] **Step 2: The commands and registration.** Follow `media_fetch`'s shape for the channel and the cancel. Remove any stand-in Task 1 added to keep the engine linked.

- [ ] **Step 3: Run all Rust checks; commit**

```bash
git add src-tauri
git commit -m "feat(core): add the speech commands"
```

### Task 4: Sound for speech: 16 kHz mono, voiced stretches, silences, chunks

**Files:**
- Create: `src/project/speechMath.ts`, `src/project/speechMath.test.ts`, `src/engine/speechAudio.ts`, `src/engine/speechAudio.browser.test.ts`

**Interfaces:**
- Consumes: `openPartReader` (`src/engine/partReader.ts`, 48 kHz stereo `Float32Array` pairs), `openMediaInput`, `openSound`.
- Produces:
  - `speechMath.ts` (pure): 
    - `export const SPEECH_RATE = 16_000; WINDOW_SECONDS = 0.02; SILENCE_RATIO = 0.1; SILENCE_FLOOR = 0.002; MIN_VOICED_SECONDS = 0.06; JOIN_GAP_SECONDS = 0.1; MIN_SILENCE_SECONDS = 0.6; KEEP_SECONDS = 0.15; MAX_CHUNK_SECONDS = 28; MIN_CHUNK_SECONDS = 10; MAX_SPEECH_SECONDS = 1200;`
    - `export interface Range { start: number; end: number }`
    - `envelope(samples: Float32Array): Float32Array` — RMS of each 20 ms window (320 samples; a last partial window counts).
    - `speechLevel(env: Float32Array): number` — the 95th percentile of the windows.
    - `voicedRanges(env: Float32Array): Range[]` — windows at or above `max(speechLevel × SILENCE_RATIO, SILENCE_FLOOR)`, joined across gaps shorter than `JOIN_GAP_SECONDS`, stretches shorter than `MIN_VOICED_SECONDS` dropped; seconds from the start of the samples; empty when `speechLevel < SILENCE_FLOOR`.
    - `silencesIn(voiced: Range[], within: Range, minSeconds = MIN_SILENCE_SECONDS): Range[]` — the gaps between voiced stretches inside `within` (its own start and end count as edges) that are at least `minSeconds` long.
    - `planChunks(voiced: Range[], within: Range): Range[]` — covers `within` from its first voiced moment to its last with pieces of at most `MAX_CHUNK_SECONDS`, each cut in the middle of the longest unvoiced gap that lies between `MIN_CHUNK_SECONDS` and `MAX_CHUNK_SECONDS` after the piece's start, or at exactly `MAX_CHUNK_SECONDS` when there is none; pieces with nothing voiced are left out; nothing voiced at all gives no pieces.
    - `toInt16(samples: Float32Array): Int16Array` (clamped, rounded).
  - `speechAudio.ts`: `readSpeechSound(track: InputAudioTrack, range: Range, options?: { signal?: AbortSignal; onProgress?(fraction: number): void }): Promise<Float32Array>` — the track's sound between two source times as 16 kHz mono: the two channels averaged, then a low-pass filter and every third sample kept (a windowed-sinc FIR, 63 taps, cut-off 7 kHz at 48 kHz; the filter's coefficients are computed once and its delay is removed so that time 0 stays time 0), read in blocks so that the 48 kHz sound is never held whole; rejects with an `AbortError` when the signal fires; a range longer than `MAX_SPEECH_SECONDS` rejects with `Captions can be made for up to 20 minutes of video.`

- [ ] **Step 1: `speechMath.ts`, test first.** Build signals in the tests (a 200 Hz sine for "voice", zeros or low noise for pauses). Cases: the envelope of a constant sine is its RMS; a voice–pause–voice signal gives two voiced stretches within one window of the truth; a 0.05 s click is dropped; a 0.08 s dip inside speech does not split it; all-zero and all-noise-below-floor give no voiced stretch; constant loud noise gives one stretch and no silence; `silencesIn` respects `within` and the minimum; `planChunks`: 12 s of speech → one piece; 60 s with pauses → pieces all ≤ 28 s cut inside pauses; 90 s unbroken → cuts at exactly 28 s; leading and trailing silence trimmed; `toInt16` clamps.

- [ ] **Step 2: `speechAudio.ts`, browser test first** (`npm run test:export`; fixtures have tones): reading `tests/fixtures/landscape.mp4` (440 Hz) gives about `16_000 × duration` samples whose RMS matches a sine's within 10 %; a 1 kHz and a 440 Hz tone keep their level while content above 8 kHz is at least 40 dB down (synthesise through the filter function directly, exported for the test); `tone.wav` (22.05 kHz mono) works; an aborted signal rejects; progress reaches 1.

- [ ] **Step 3: Commit**

```bash
git add src/project/speechMath.ts src/project/speechMath.test.ts src/engine/speechAudio.ts src/engine/speechAudio.browser.test.ts
git commit -m "feat(engine): read speech sound and find voiced stretches"
```

### Task 5: Captions in the project, and the Speech seam

**Files:**
- Create: `src/project/captions.ts`, `src/project/captions.test.ts`, `src/platform/speech.ts`, `src/platform/tauriSpeech.ts`, `src/platform/tauriSpeech.test.ts`, `src/platform/memorySpeech.ts`, `src/platform/memorySpeech.test.ts`
- Modify: `src/project/schema.ts`, `src/project/edits.ts` (+ tests), `src/App.tsx`, `src/features/editor/EditorScreen.tsx`, `src/features/editor/useEditor.ts`, `src/features/editor/EditorContext.ts`, and the tests that build an editor (they gain a `speech` argument, as they gained `sources` in Milestone 3)

**Interfaces:**
- Produces (schema): 
  - `captionWordSchema = { text: string (1–80 characters), start: number ≥ 0, end: number > start }` (source seconds).
  - `captions?: { mediaId: string; words: CaptionWord[]; covered: Range[] }[]` — at most one entry per media; `mediaId` must be a video in `media`; words sorted by `start`; `covered` is the source ranges that were listened to (sorted, not overlapping).
  - `captionStyle?: { shown: boolean; preset: 'pop' | 'box' | 'clean'; lines: 1 | 2; place: 'low' | 'middle' | 'high' }`; `CAPTION_STYLE_DEFAULTS = { shown: true, preset: 'pop', lines: 2, place: 'low' }`.
- Produces (`edits.ts`, new `EditAction`s): `{ type: 'setCaptions'; mediaId; words; covered }` (replaces that media's words inside `covered`, keeps its words outside, merges `covered`; sets `captionStyle` to the defaults if absent), `{ type: 'updateCaptionWord'; mediaId; index; text }` (trimmed; empty text removes the word), `{ type: 'removeCaptionWord'; mediaId; index }`, `{ type: 'setCaptionStyle'; patch }`, `{ type: 'clearCaptions' }`. `removeMedia` drops that media's captions.
- Produces (`captions.ts`, pure):
  - `export const MAX_LINE_CHARS = 18; PAGE_GAP_SECONDS = 0.8; PAGE_HOLD_SECONDS = 0.3;`
  - `export interface CaptionPage { start: number; end: number; lines: { text: string; start: number; end: number }[][] }` (source seconds).
  - `captionPages(words: CaptionWord[], lines: 1 | 2): CaptionPage[]` — words fill a line up to `MAX_LINE_CHARS` (a longer single word has its own line), a page holds `lines` lines; a new page starts after a gap of more than `PAGE_GAP_SECONDS` and after a word that ends a sentence (`.`, `?`, `!`) when the page already has three words or more; a page is shown from its first word's start until `min(next page's start, last word's end + PAGE_HOLD_SECONDS)`.
  - `captionAt(project: Project, time: number): { lines: { text: string; active: boolean }[][] } | null` — `null` when captions are absent or not shown; otherwise maps the timeline time to a clip and source time (`timelineToSource`), takes that media's words whose `start` lies inside the clip's `[sourceStart, sourceEnd)`, pages them, and returns the page showing at that source time with the word being spoken marked active (the last word started; none before the first).
  - `usedRanges(project: Project): { mediaId: string; ranges: Range[] }[]` — per video media, the merged source ranges its clips use; `uncovered(project): { mediaId; ranges }[]` — the used ranges not inside `covered` (ignoring slivers under 0.5 s); `wordCount(project): number` — words inside used ranges.
- Produces (`platform/speech.ts`):

```ts
export interface SpeechStatus { supported: boolean; modelReady: boolean; modelBytes: number }
export interface SpokenWord { text: string; start: number; end: number }
export interface Speech {
  status(): Promise<SpeechStatus>;
  downloadModel(options?: { onProgress?(fraction: number): void; signal?: AbortSignal }): Promise<void>;
  transcribe(samples: Int16Array, options?: { signal?: AbortSignal }): Promise<SpokenWord[]>;
  close(): Promise<void>;
}
```
  `createTauriSpeech()`; `createMemorySpeech(options?: { supported?; modelReady?; words?: (samples: Int16Array) => SpokenWord[]; hold?: boolean })` for tests. An abort calls the matching cancel command and rejects with `abortError()`. `transcribe` sends the samples as the raw body of `invoke`.
- `useEditor(projectId, storage, sources, speech, platform)`; `EditorHandle.speech`.

- [ ] **Step 1: Schema and edits, test first.** A project without the fields parses unchanged and is saved without them; with them it round-trips; a caption for an unknown media, a word with `end ≤ start`, and two entries for one media are refused; `setCaptions` twice with different `covered` merges as specified; `updateCaptionWord` with an empty text removes; `removeMedia` drops captions; each action returns the same object when nothing changes.

- [ ] **Step 2: `captions.ts`, test first.** Pages: line filling at 18 characters, one and two lines, the gap rule, the sentence rule, the hold. `captionAt`: one clip; the same media used twice (words appear in both); a clip that starts mid-word list; after a middle cut (two clips of one media) no word from the removed stretch appears and words on both sides appear at the right timeline times; reordered clips; a time in a clip of an uncaptioned media gives `null`; `shown: false` gives `null`.

- [ ] **Step 3: The seam, test first; wire it through `App.tsx`, `EditorScreen`, `useEditor`, the context.**

- [ ] **Step 4: Full checks; commit**

```bash
git add src
git commit -m "feat: keep captions in the project and talk to the speech engine"
```

### Task 6: Drawing captions

**Files:**
- Create: `src/engine/captionLayout.ts`, `src/engine/captionLayout.test.ts`
- Modify: `src/engine/scene.ts` (+ test), `src/engine/paint.ts`, `src/engine/paint.browser.test.ts`, `src/project/textStyles.ts` (caption constants)

**Interfaces:**
- Consumes: `captionAt` (Task 5), `TEXT_FONT_FAMILY`, the measuring and painting helpers in `paint.ts`.
- Produces:
  - `DrawOp` gains `{ kind: 'caption'; lines: { text: string; active: boolean }[][]; preset: 'pop' | 'box' | 'clean'; centerY: number }`.
  - `buildScene` adds one caption op after the text ops (captions are drawn on top) when `captionAt(project, time)` is not `null`.
  - Constants: `CAPTION_FONT = { weight: 800, size: 64, lineHeight: 1.12 }`; `CAPTION_CENTER_Y = { low: 1500, middle: 1060, high: 620 }`; `CAPTION_MAX_WIDTH = 900`; `CAPTION_WORD_GAP = 0.28` (of the font size); `CAPTION_ACCENT = '#3FD0B4'`; `CAPTION_STROKE = { color: '#0B0E10', width: 10 }`.
  - `layoutCaption(lines, measure): { words: { text; active; x; y; width }[]; font: string }` — each line centred on x = 540, lines stacked around `centerY`; a line wider than `CAPTION_MAX_WIDTH` is scaled down as a whole to fit.
- Styles: **pop** ("Highlight word") — white words with the dark stroke, the active word in `CAPTION_ACCENT`; **box** ("Boxed word") — the same, and the active word sits in a white rounded box (radius 12, padding 10 × 4) with `#111417` text and no stroke; **clean** — white words with a soft shadow (`rgba(0,0,0,0.6)`, blur 12, offset 3), no stroke, no active marking.

- [ ] **Step 1: `captionLayout.ts`, test first** (a fake `measure`): centring, the gap, two lines, the scale-down, the active flag carried.
- [ ] **Step 2: Scene test** (the op appears, last, only while a page shows) **and painting**, with a browser test in `paint.browser.test.ts` that draws each preset and checks pixels: the accent colour is present for `pop` and absent for `clean`; a white box sits behind the active word for `box`; nothing is drawn outside the canvas for a very long word.
- [ ] **Step 3: Run the export browser tests** (the export draws the same scene; a project with captions exports without error and its frames at a caption time differ from the same project with `shown: false`).
- [ ] **Step 4: Commit**

```bash
git add src
git commit -m "feat(engine): draw captions in the preview and the export"
```

### Task 7: The Captions tool: download, make, show, style

**Files:**
- Create: `src/features/editor/captions/CaptionsSheet.tsx`, `CaptionsSheet.css`, `CaptionsSheet.test.tsx`, `useCaptioning.ts`, `useCaptioning.test.tsx`
- Modify: `src/features/editor/ToolBar.tsx`, `sheets.ts`, `useEditor.ts` (`SheetId` gains `'captions'`), `Timeline.tsx`/`Lane.tsx` (a display-only Captions row), `src/features/common/Icon.tsx` (a `cc` icon if missing), `EditorScreen.test.tsx` (the test that asserts captions are absent)

**Interfaces:**
- Consumes: `Speech`, `readSpeechSound`, `speechMath`, `usedRanges`, `uncovered`, `wordCount`, the edit actions, `Segmented`, `Switch`, the `.gen` row style.
- Produces: `useCaptioning(editor): { status: SpeechStatus | null; phase: 'idle' | 'downloading' | 'listening'; progress: number | null; problem: string | null; download(): void; make(): void; cancel(): void; voicedOf(mediaId: string): Promise<Range[]> }` — `voicedOf` reads and caches (while the editor is open) the voiced stretches of a media's used source ranges, for Tasks 9 and 10; `make` fills the same cache.

**What `make` does:** for each video media in `usedRanges`, in order: open its sound (no sound → skipped; if no media has sound the problem is `This video has no sound to caption.`), read each used range as speech sound, find voiced stretches, plan chunks, transcribe each chunk through `speech.transcribe(toInt16(...))`, add the chunk's offset and the range's start to every word, drop words outside the range. Progress is the listened share of all seconds to listen to (reading counts as the first 10 % of each range). At the end, in **one undo step**, `setCaptions` for each media, then the toast `Captions made: N words` (undoable); with no words at all nothing is changed and the problem is `No words were heard.` Cancel, closing the sheet or leaving the editor aborts, calls `speech.close()`, and changes nothing. `speech.close()` is also called when a run ends.

**The sheet (title `Captions`, a half sheet; the top is the `.gen` row):**
- Not supported: title `Captions are not available on this device yet.`, no button.
- Model missing: title `Captions need a speech model`, small `One download of 60 MB from Hugging Face. After that, captions are made on this device and your sound is never sent anywhere.`, button `Download`. While downloading: title `Getting the speech model`, small `NN %` with the bar, button `Cancel`.
- No captions: title `No captions yet`, small `Made on this device from what you say, in English.`, button `Make captions`. While listening: title `Listening to your video`, small `NN %` with the bar, button `Cancel`.
- Captions exist: title `Captions are on` or `Captions are off`, small `N words in English, made on this device`, button `Redo` (asks nothing; it listens again to everything in use and replaces the words there, word corrections included; its toast is `Captions redone: N words`). When `uncovered` is not empty a hint line reads `Parts you added later have no captions. Press Redo.`
- Then, only when captions exist: a `Switch` labelled `Show captions on the video`; `Style` with three preset buttons named `Highlight word`, `Boxed word`, `Clean`; `Lines on screen` (`One`, `Two`); `Position` (`Low`, `Middle`, `High`). Each change is one undoable edit and shows at once in the preview.
- A problem is shown under the row in the way other sheets show a refusal, and goes when a button is pressed again.
- Footer: `Done`.
- The sheet does not hold a gesture; playback may continue while it is open, like the Volume sheet.

**Timeline:** when captions exist and are shown, a row labelled `Captions` sits under the Text rows, with one quiet block per caption page at its timeline time, showing the page's first words. It is display only: not selectable, no trim, no move.

- [ ] **Step 1: `useCaptioning`, test first** with the memory speech and a fake sound reader injected through the editor's seams: the happy path writes one undo step; two media; a media without sound skipped; no sound at all; no words; cancel mid-download and mid-listen leave the project untouched and call `close`; a second `make` while one runs is ignored; an error from `transcribe` stops the run with the error's sentence and writes nothing; progress never goes backwards.
- [ ] **Step 2: The sheet and the tool, test first** (every state above by its exact words; the style controls dispatch the right edits; Redo; the hint line).
- [ ] **Step 3: The timeline row; update the test that asserted captions absent.**
- [ ] **Step 4: Full checks (node and browser suites); commit**

```bash
git add src
git commit -m "feat(editor): make and style captions from the Captions tool"
```

### Task 8: Correcting words

**Files:**
- Create: `src/features/editor/captions/WordList.tsx`, `WordList.test.tsx`
- Modify: `CaptionsSheet.tsx`, `CaptionsSheet.css`

**Behaviour:** under the style controls, a group labelled `Words` lists the captions as they will appear, page by page in timeline order (a page is one row; its time, as `0:07`, is a button that moves the playhead there). Each word is a small text field (label `Word N of M` for assistive technology; at most 80 characters). Leaving a field or pressing Enter commits the change as one undoable edit (`updateCaptionWord`); clearing a field removes the word (`Word removed` toast, undoable). The list shows only words inside clips in use. With more than 60 pages the list shows the 60 around the playhead and a line `Move the playhead to see other words.` The row for the page showing at the playhead is marked (`aria-current="true"`).

- [ ] **Step 1: Test first:** rows and times for a project with a cut in the middle; editing commits once on blur and once on Enter, not on every key; clearing removes; the playhead button seeks; the same media used twice edits the shared word once and both rows change; the 60-page window.
- [ ] **Step 2: Implement; full checks; commit**

```bash
git add src
git commit -m "feat(editor): correct caption words"
```

### Task 9: Cutting silences

**Files:**
- Create: `src/project/cuts.ts`, `src/project/cuts.test.ts`, `src/features/editor/captions/CutRows.tsx`, `CutRows.test.tsx`
- Modify: `src/project/edits.ts` (+ test), `CaptionsSheet.tsx`

**Interfaces:**
- Produces (`cuts.ts`, pure):
  - `export interface SourceCut { mediaId: string; start: number; end: number }` (source seconds).
  - `silenceCuts(project: Project, voiced: Map<string, Range[]>): SourceCut[]` — for each clip, the silences (`silencesIn`, `MIN_SILENCE_SECONDS`) inside its source range, each shortened by `KEEP_SECONDS` at both ends (at a clip's own start or end the pause is cut right to the edge).
  - `timelineCuts(project: Project, cuts: SourceCut[]): Range[]` — where those source ranges lie on the timeline now (a source range used by two clips gives two timeline ranges), snapped to frames, merged, sorted.
  - `applyCuts(project: Project, ranges: Range[], newId: () => string): Project` — removes each timeline range from the Video row, working from the last to the first, with the same ripple as deleting a clip (overlays and text move; music does not, as today); a cut is narrowed or skipped so that no piece shorter than `MIN_CLIP_SECONDS` is left and at least one clip remains; returns the same object when nothing can be cut.
  - `savedSeconds(ranges: Range[]): number`.
- Produces (`edits.ts`): `{ type: 'cutRanges'; ranges: Range[]; ids: string[] }` (ids for the pieces new clips need, given by the caller so that the edit stays pure) → `applyCuts`.

**The row (in the Captions sheet, a group under the `.gen` row, shown whenever a video in use has sound, with or without captions):** label `Cut silences`. Before looking: small `Finds pauses over 0.6 s`, button `Find`. While reading the sound: small `Listening… NN %`, button `Cancel`. Found: small `N pauses over 0.6 s, saves S.S s`, button `Cut`. None: small `No pauses over 0.6 s`. After `Cut`: one undo step, toast `Cut N pauses, S.S s shorter` (undoable), and the row shows `No pauses over 0.6 s`. The count is recomputed whenever the clips change. The row uses `useCaptioning().voicedOf`.

- [ ] **Step 1: `cuts.ts`, test first.** One clip with two pauses; a pause at the very start and at the very end; a pause that would leave a 0.1 s piece (narrowed or skipped); cutting everything but 0.1 s (refused, project unchanged); the same media in two clips; overlays and text after a cut move exactly as after the equivalent split–split–delete; captions still line up after the cut (`captionAt` before and after for a word on each side); frame snapping; `applyCuts` with an empty list returns the same object.
- [ ] **Step 2: The edit action and the row, test first.**
- [ ] **Step 3: Full checks; commit**

```bash
git add src
git commit -m "feat(editor): cut silences from the Captions tool"
```

### Task 10: Cutting filler words

**Files:**
- Create: `src/features/editor/captions/FillerReview.tsx`, `FillerReview.test.tsx`
- Modify: `src/project/captions.ts` (+ test), `CutRows.tsx`, `CaptionsSheet.tsx`

**Interfaces:**
- Produces (`captions.ts`, pure):
  - `export const FILLER_SOUNDS = ['um', 'umm', 'uh', 'uhh', 'uhm', 'er', 'erm', 'ah', 'hmm', 'mm', 'mhm']; FILLER_PHRASES = ['you know', 'i mean', 'basically', 'sort of', 'kind of']; MIN_UNSPOKEN_SECONDS = 0.25; MAX_UNSPOKEN_SECONDS = 1.5;`
  - `export interface Filler { mediaId: string; start: number; end: number; label: string; kind: 'sound' | 'phrase' | 'unspoken'; wordIndexes: number[] }`
  - `findFillers(project: Project, voiced: Map<string, Range[]>): Filler[]` — within clips in use: (1) words that, lower-cased and stripped of punctuation, are in `FILLER_SOUNDS` (`kind: 'sound'`, label the word); (2) runs of words that spell a `FILLER_PHRASES` entry (`kind: 'phrase'`); (3) voiced stretches between `MIN_UNSPOKEN_SECONDS` and `MAX_UNSPOKEN_SECONDS` long that no word overlaps (`kind: 'unspoken'`, label `sound with no words`) — this is the part that does not rely on the transcript. Sorted by timeline order of first appearance; a filler's range runs from the end of the word before it (or its own start minus 0.05 s) to the start of the word after it (or its own end plus 0.05 s), never beyond its clip.

**The row:** label `Cut filler words`. Without captions: small `Make captions first`, no button. With captions: small `N found: um, uh, you know` (the distinct labels, at most four, most frequent first; `sound with no words` counted as `N sounds with no words`) and button `Review`; none: small `No filler words found`.

**Review (replaces the sheet's body; title stays `Captions`):** heading `Filler words`, a line `Tick what to cut. Sounds with no words may be breaths or laughs, so listen first.`, then one row per filler: a checkbox (label = the filler's label and its time), ticked by default for `sound`, unticked for `phrase` and `unspoken`; a `Play` button that plays from 1 s before the filler to 1 s after it and stops. Footer: `Back` and `Cut N` (disabled at 0). `Cut N` applies the ticked fillers in one undo step (`cutRanges`), removes their words from the captions (in the same step), shows the toast `Cut N filler words, S.S s shorter` (undoable) and returns to the sheet.

- [ ] **Step 1: `findFillers`, test first:** each kind; `Um,` and `UH.` match; `you know` across two words; a word inside a phrase is not also listed alone; an unspoken stretch overlapped by a word is not listed; ranges never leave the clip; the same media used twice lists a filler once per appearance.
- [ ] **Step 2: The row and the review, test first** (default ticks; Play seeks and plays the right span; Cut applies ticked only, in one undo step, and removes the words; Back changes nothing).
- [ ] **Step 3: Full checks (node and browser suites); commit**

```bash
git add src
git commit -m "feat(editor): review and cut filler words"
```

### Task 11: Proof against the built app

**Files:**
- Create: `scripts/proof-m4.mjs`, `docs/proofs/2026-12-milestone-4-speech.md`
- Modify: `scripts/lib/stub-sources.mjs` (serve `/speech/<file>` from a path given to it, with byte-range-free streaming and a `Content-Length`)

**Inputs from outside the repository:** `--model <path to ggml-base.en-q5_1.bin>`, `--speech <a video with spoken English, pauses and at least one "um">`, `--out <dir>`. The controller supplies both files; the script refuses to start if the model's size or SHA-256 is not the pinned one.

**Checks, in order (each a pass or fail line):**
1. The app starts with the stub's origin as the automation origin and an **empty models folder for this run** (the script points the app at a fresh app-data folder if the app has a way to do that, otherwise it moves nothing and requires the model to be absent, saying so and stopping if it is present — it never deletes a model or a project).
2. A project is made from `--speech`. Captions tool → the sheet says `Captions need a speech model`.
3. `Download`: progress shows; the stub served the model once with the short User-Agent; the sheet then says `No captions yet`; the model file is in the models folder with the pinned size.
4. `Make captions`: progress shows; within the time limit the toast `Captions made: N words` appears with N ≥ 5; the sheet says `Captions are on`.
5. A frame of the preview at the time of the third word differs from the same frame with `Show captions on the video` off; each of the three styles gives a different frame.
6. Editing the first word to `PROOF` shows `PROOF` in the Words list after reopening the sheet, and Undo restores it.
7. `Find` then `Cut` on silences: the project gets shorter by the seconds the row promised (± 2 frames); Undo restores the length; redo it.
8. `Review` fillers: at least one row; `Cut N` with the default ticks shortens the project; the cut words are gone from the Words list.
9. Export: 1080 × 1920 H.264 with AAC, as long as the project now is; a frame taken from the exported file at a caption time contains the caption's accent colour (ffmpeg extracts the frame; the script counts pixels near `#3FD0B4`).
10. `Redo` works after the cuts (the toast `Captions redone: N words`).
11. No diagnostics were recorded; the stub saw no request it does not serve; the web view made no request to another site.

The script writes screenshots (the sheet in each state at 1280 px and 390 px, the review list) and the words it got (`words.json`) to `--out`. It then re-runs nothing else; the controller re-runs `proof-m1`, `proof-m2` and `proof-m3` on the same build.

- [ ] **Step 1: The stub route and the script.**
- [ ] **Step 2: Build the app and run the proof** with the controller's files. A failure caused by the app is a finding to report.
- [ ] **Step 3: The proof record**, in the form of the Milestone 3 record: what ran, the output, timings (model load, listening time for the clip's length), what is **not** covered (nothing on a phone; no real download from Hugging Face; nobody has judged whether the captions read well or the cuts sound natural), and a hand checklist: on Windows, a real download and captions on a real recording; listen to a cut; on the iPhone: download, make captions on a 30-second clip (note the time it takes), cut silences, export.
- [ ] **Step 4: Commit**

```bash
git add scripts docs/proofs
git commit -m "test(proof): drive captions and cuts in the built app"
```

### Task 12: Documents

**Files:**
- Create: `docs/adr/0011-captions-and-cuts-from-speech.md`
- Modify: `docs/using-the-editor.md`, `docs/architecture.md`, `docs/building.md`, `README.md`, `THIRD_PARTY_NOTICES.md` (complete), `docs/install-sidestore.md` (only if the minimum iOS version changed)

**What each must say (plain English, the style of ADR 0010; nothing that is not true of the code on this branch):**
- **ADR 0011:** speech is recognised on the device and sound is never sent anywhere; why whisper.cpp in the core (and what the fallback would have been); the model, its size, licence, pinned address and checksum, and why Hugging Face; the split of work between page and core (who decodes, the sample format, chunks cut at pauses); how word times are obtained and how accurate they are expected to be; why words are kept in source time; how silences are found (the constants) and that they are starting values to be tuned by ear; how fillers are found, including the part that does not rely on the transcript, and why nothing is cut without the person pressing a button; why the cut rows are buttons and not switches; what is left out; build needs on each platform and which targets, if any, have the engine compiled out.
- **Guide:** the Captions tool from first download to export: what the download is and that it happens once; making, showing, styling, placing; correcting words; Redo and what it replaces; cutting silences; reviewing and cutting filler words; Undo; what cannot be done yet.
- **Architecture, building, README:** the new modules and seam; the new build needs and how to run `proof-m4`; the feature list.

- [ ] **Step 1: Write. Step 2: `npm run lint`; search the changed documents for names, addresses and paths; check every number and quoted sentence against the code. Step 3: Commit**

```bash
git add docs README.md THIRD_PARTY_NOTICES.md
git commit -m "docs: describe captions and cuts from speech"
```
