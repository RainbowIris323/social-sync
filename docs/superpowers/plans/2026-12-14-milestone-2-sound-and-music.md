# Milestone 2 — Sound and Music: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A short can carry music under the voice: music files (NCS downloads included) sit on a Music row, the voice, overlay clips and music each have a volume, music can dip while the person talks, and the preview plays the same mix the export writes, with the music credit in the description.

**Architecture:** The project format moves to version 2 with audio media, music items and mix settings. One pure mix plan (`mixParts`) and one mixer (`createMixer`) produce 48 kHz stereo for both the export (written to the encoder) and the preview (scheduled through Web Audio, with every `<video>` muted), so what is heard is what is exported. Music comes from files on the device; the app never reads ncs.io, it opens the site in the system browser and takes the downloaded file and its pasted credit.

**Tech Stack:** as Milestone 1 (Tauri 2.13, React 19, TypeScript 6 strict, Vite 8, Vitest 5, zod, Mediabunny 1.66), plus the Web Audio API and `tauri-plugin-opener` on every platform.

**Spec:** `docs/superpowers/specs/2026-12-13-social-sync-design.md` (sections "What the user sees", "Approach and builder's calls" item 4 as revised on 2026-12-14, "Architecture", "Milestone 2", "Verification").

## Global Constraints

- Everything in Milestone 1's Global Constraints still binds: canvas 1080×1920 at 30 fps; export MP4, H.264 at 8 000 000 bit/s, AAC-LC stereo 48 kHz at 128 000 bit/s; TypeScript strict; ESLint, Prettier, `cargo fmt`, `cargo clippy -- -D warnings`; TSDoc on every exported TypeScript symbol and rustdoc on every public Rust item; `src/project` stays pure (no DOM, Tauri or Mediabunny imports); pointer events for every drag; touch targets at least 44 px (`--tap`); usable at 360 px wide; every control has an accessible name; Conventional Commits; npm only; public docs say "the maintainer" and name no person.
- **One mix for preview and export:** every sound the person hears in the preview and every sample in the exported file comes from `mixParts` + `createMixer`. No second mixing path, except the fallback named in Task 5 for a web view without `AudioDecoder`.
- The mix is 48 000 Hz stereo (`EXPORT_SAMPLE_RATE`, `EXPORT_CHANNELS`). A timeline time `t` is frame `Math.round(t * 48000)`. The exported sound is exactly as long as the Video row.
- Volumes are gains from 0 to `MAX_GAIN = 1.5`, shown as 0 % to 150 %. Defaults (`MIX_DEFAULTS`): voice 1, overlays 0.4, music 0.18, duck `true` — the values in the approved mockup.
- **Visual reference:** `docs/design/mockups/editor.html`. Milestone 2 adds the Music and Volume tools and the Music timeline row (colour `--c-tr-music`), and the Music and Volume sheets. The Volume sheet matches the mockup exactly. The Music sheet uses the mockup's patterns (`.grp.drop`, `.trk`, `.pv`, `.ncs`) with the content given in Task 7: the mockup's search field, filter chips and library list are not built, because the app does not read ncs.io. Captions, "From link" and "Images" stay omitted, with no disabled placeholders.
- **NCS:** the app makes no network request to ncs.io or any other third-party site. It only opens `https://ncs.io/free-music` in the system browser. NCS's terms forbid scraping and automated downloading; do not add either.
- Licence MIT; no GPL dependency. No new npm dependency. `tauri-plugin-opener` (already used on desktop) moves to every platform. Anything else needs a one-line justification in the commit body.
- Tests: Vitest node by default; `// @vitest-environment jsdom` first line of component tests; real-browser tests are `*.browser.test.ts` and run with `npm run test:export`. Vitest is run from PowerShell on Windows.
- **Full check:** `npm run lint && npm run typecheck && npm test && cargo fmt --manifest-path src-tauri/Cargo.toml --check && cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings && cargo test --manifest-path src-tauri/Cargo.toml`. **Browser check:** `npm run test:export`.
- Work on the branch `milestone-2-sound-and-music`. Never run `git config`. Never push to `main`.

## Review Focus

1. **Music and video of different lengths:** music longer than the video is cut at the video's end; shortening the video under music clamps the music; music shorter than the video simply ends. The exported sound is always exactly the Video row's length. Tests: Task 1 (`clampMusic`, the `trim`/`delete` edits), Task 2 (`mixParts` cut at the timeline's end), Task 3 (export of a 2 s video with 5 s music is 2 s long).
2. **Odd music files:** a 44.1 kHz mono MP3, an MP3 with an ID3 tag and embedded cover art, a WAV: each imports as audio (cover art is not mistaken for a video), plays at the right pitch and length. Tests: Task 3 (`probeAudio` on `music-art.mp3`, mixer output frequency), Task 4 (import of each fixture).
3. **A loud mix:** voice at 150 % with music at 150 % and ducking off never leaves −1…1 and never wraps. Tests: Task 2 (`softClip` bounds), Task 3 (exported peak ≤ 1 for full-scale inputs).
4. **Sound cannot start in the preview** (the audio context stays suspended, or a decode fails): the picture still plays on the wall clock, nothing hangs waiting for sound, and Pause still works. Tests: Task 5 (fake output whose `resume` never settles; mixer that throws).
5. **A Milestone 1 project (version 1):** it opens, its overlays stay silent, the mix defaults apply, and it saves as version 2. Tests: Task 1 (`parseProject` of a version 1 file), Task 8 (an overlay that was muted stays muted when the Volume sheet opens).

---

## File Structure

| Path | Responsibility |
|---|---|
| `src/project/schema.ts` | Version 2: audio media, `MusicItem`, `MixSettings`, migration from version 1 |
| `src/project/music.ts` | Music item operations: default item, free slot, clamp, split, trim, move |
| `src/project/edits.ts` | `applyEdit` and the edit actions (moved out of `editorState.ts`) |
| `src/project/editorState.ts` | The undo/redo reducer only |
| `src/project/mix.ts` | `MixPart`, `mixParts`, fades: the pure mix plan |
| `src/project/description.ts` | Export description with music credits |
| `src/engine/mixMath.ts` | `softClip`, the ducker, ramps: pure sample maths |
| `src/engine/partReader.ts` | Decodes one part of one sound track as 48 kHz stereo, frame-exact |
| `src/engine/mixer.ts` | `createMixer`: pulls part readers, applies gains, fades, ducking, soft clip |
| `src/engine/exportSound.ts`, `exportMedia.ts`, `exportProject.ts` | The export writes the mixer's output; opens every sounding media |
| `src/engine/probe.ts` | `probeAudio`, the `'music'` import role |
| `src/engine/audioOutput.ts` | `AudioOutput` over the Web Audio API |
| `src/engine/previewAudio.ts` | Decode-ahead preview sound from the mixer |
| `src/engine/previewPlayer.ts` | Clock follows the sound; elements muted |
| `src/platform/storage.ts`, `tauriStorage.ts`, `memoryStorage.ts`, `openExternal.ts` | `pickMedia('audio')`; opening a web address in the system browser |
| `src-tauri/src/commands.rs`, `lib.rs`, `Cargo.toml`, `capabilities/` | Audio pick filter; opener on every platform, scoped to ncs.io |
| `src/features/editor/music/` | `MusicSheet`, `MusicPanel`, `VolumeSheet` and their tests |
| `src/features/editor/Timeline.tsx`, `ToolBar.tsx`, `sheets.ts`, `ClipPanel.tsx` | Music row, Music and Volume tools, music selection |
| `tests/fixtures/`, `scripts/make-fixtures.mjs` | `music.mp3`, `music-art.mp3`, `music.m4a` |
| `docs/adr/0008-…`, `0009-…`, `docs/using-the-editor.md`, `docs/proofs/2026-12-milestone-2-sound.md`, `scripts/proof-m2.mjs` | Decisions, guide, proof |

---

### Task 1: Project model version 2 — audio media, music items, mix settings (pure)

**Files:**
- Create: `src/project/music.ts`, `src/project/edits.ts`, `src/project/music.test.ts`, `src/project/edits.test.ts`
- Modify: `src/project/schema.ts`, `editorState.ts`, `items.ts`, `sampleProject.ts`, `schema.test.ts`, `editorState.test.ts`, `editorState.property.test.ts`, and every importer of the moved names

**Interfaces:**
- Consumes: everything `src/project` exports today.
- Produces:

```ts
// schema.ts
export const PROJECT_VERSION = 2;
export const MAX_GAIN = 1.5;
export const MUSIC_FADE_SECONDS = 1.5;
export const MIX_DEFAULTS: MixSettings = { voice: 1, overlays: 0.4, music: 0.18, duck: true };
/** MediaEntry.kind is now 'video' | 'image' | 'audio'. An audio entry has codedSize { width: 1, height: 1 }, rotation 0, hasAudio true. */
export interface MusicItem { id: string; mediaId: string; start: number; end: number; sourceStart: number; credit: string; fadeIn: number; fadeOut: number }
export interface MixSettings { voice: number; overlays: number; music: number; duck: boolean }
// Project gains `music: MusicItem[]` and `mix: MixSettings`; `captions` stays reserved and opaque.

// music.ts
export function defaultMusic(args: { id: string; media: MediaEntry; music: readonly MusicItem[]; duration: number; playhead: number }): MusicItem | null;
export function musicRoom(music: readonly MusicItem[], id: string, media: MediaEntry, duration: number): { earliest: number; latest: number };
export function clampMusic(music: readonly MusicItem[], duration: number): MusicItem[];

// edits.ts — EditAction, ClipRef, ItemRef, applyEdit and overlayRoom move here from editorState.ts, unchanged, plus:
//   ClipRef gains { track: 'music'; id: string } (so ItemRef does too)
//   | { type: 'addMusic'; music: MusicItem; media: MediaEntry }
//   | { type: 'updateMusic'; id: string; patch: Partial<Pick<MusicItem, 'credit' | 'fadeIn' | 'fadeOut'>> }
//   | { type: 'setMix'; patch: Partial<MixSettings> }
//   updateOverlay's patch may also carry `muted`.
```

- **Schema rules:** `music` items: `end > start`, `end - start >= MIN_CLIP_SECONDS - EPSILON`, `sourceStart >= 0`, `fadeIn` and `fadeOut` each `>= 0`, `mediaId` names a media of kind `'audio'`, no two items overlap in time. `mix` gains are between 0 and `MAX_GAIN`. A segment's media must still be a video; an overlay's media must be a video or an image, never audio. `repairRounding` treats music like one overlay layer (negative `start`/`sourceStart` within `LOAD_TOLERANCE` snap to 0; a rounding overlap is trimmed).
- **Migration:** `parseProject` accepts `version: 1` data: it sets `version` to 2, `music` to `[]` (whatever opaque value was there), `mix` to `MIX_DEFAULTS`, then validates as version 2. `ParseResult`'s success case gains `migrated: boolean` (true only then); `repairs` stays for rounding repairs alone. Data with a version above 2 is refused as `'newer-version'`, as today.
- **`defaultMusic`:** the item starts at 0 when the row is free there, else at the playhead when free there, else at the end of the last item; it ends at the earliest of the video's end, `start + media.durationSeconds`, and the next item's start; `sourceStart` 0, `credit` the media's name without its extension, `fadeIn` 0, `fadeOut` `MUSIC_FADE_SECONDS`. `null` when less than `MIN_CLIP_SECONDS` of room is left.
- **Edits on music:** `moveItem` keeps the length and stops at neighbours and at 0 and the video's end; `trimItem` `'start'` moves `start` and `sourceStart` together (not below `sourceStart` 0), `'end'` may extend up to the media's length, the next item and the video's end; `split` at a time strictly inside makes two items (the second with `sourceStart` advanced, `fadeIn` 0; the first with `fadeOut` 0); `delete` removes it; `removeMedia` removes the music using it.
- **Video row changes:** music does **not** ripple. After any edit that changes the Video row's length, `clampMusic` drops items that start at or after the new end and cuts later ends to it.
- `withoutUnusedMedia` (in `src/features/editor/mediaSession.ts`) must count music's media as used — change it in this task and test it.

- [ ] **Step 1:** Write failing tests. `schema.test.ts`: a version 1 file (the current sample project serialised with `version: 1` and no `mix`) parses to version 2 with `music: []`, `mix` equal to `MIX_DEFAULTS`, `migrated: true` and `repairs` empty; a version 2 file gives `migrated: false`; a music item naming a video media is refused; two overlapping music items are refused; an overlay naming audio media is refused; `mix.music: 1.6` is refused; version 3 is `'newer-version'`. `music.test.ts`: `defaultMusic` for a 10 s video and a 30 s track gives `{ start: 0, end: 10, sourceStart: 0, fadeIn: 0, fadeOut: 1.5 }` with the name-without-extension credit; with an item already on 0–4 and the playhead at 2 it starts at 4; `null` when the row is full; `clampMusic([0–10], 6)` gives `[0–6]` and drops an item starting at 7. `edits.test.ts`: each music edit above, including `trimItem` `'end'` not passing the media's length, `split` giving `sourceStart` advanced by the split offset, and a Video-row `delete` that shortens the video clamping the music.
- [ ] **Step 2:** Run `npm test -- src/project` and see them fail.
- [ ] **Step 3:** Move `EditAction`, `ClipRef`, `ItemRef`, `applyEdit`, `overlayRoom` and their helpers to `edits.ts`; `editorState.ts` keeps the reducer, history and gestures and re-exports nothing (update importers). Then implement the schema, migration, `music.ts` and the new edits.
- [ ] **Step 4:** Add music and a non-default mix to `sampleProject.ts` behind a second export `sampleProjectWithMusic()` (the existing `sampleProject()` keeps `music: []`, `mix: MIX_DEFAULTS`). Extend `editorState.property.test.ts` so its random sequences include `addMusic`, music `moveItem`/`trimItem`/`split`/`delete` and `setMix`, and every state still passes `parseProject` with no repairs.
- [ ] **Step 5:** Run the Full check. Expected: all pass.
- [ ] **Step 6:** Commit `feat(project): version 2 with audio media, music items and mix settings`.

---

### Task 2: Mix plan, sample maths and description credits (pure)

**Files:**
- Create: `src/project/mix.ts`, `src/project/mix.test.ts`, `src/engine/mixMath.ts`, `src/engine/mixMath.test.ts`
- Modify: `src/project/description.ts`, `description.test.ts`

**Interfaces:**
- Consumes: `Project`, `MusicItem`, `MixSettings`, `segmentStart`, `totalDuration`, `EPSILON`.
- Produces:

```ts
// mix.ts
export const DECLICK_SECONDS = 0.01;
export type MixGroup = 'voice' | 'overlay' | 'music';
/** A stretch of one media's sound on the timeline: `sourceStart` is the media time heard at `start`. */
export interface MixPart { group: MixGroup; mediaId: string; start: number; end: number; sourceStart: number; fadeIn: number; fadeOut: number }
export function mixParts(project: Project, audio: ReadonlyMap<string, { start: number; end: number }>): MixPart[];
/** 0 to 1: the part's own fade at a timeline time. */
export function fadeGain(part: MixPart, time: number): number;

// mixMath.ts
export const SOFT_CLIP_KNEE = 0.9;
export function softClip(sample: number): number;
export const DUCK_FLOOR = 0.5;
export const DUCK_THRESHOLD = 0.02;       // RMS of the voice over a 10 ms window
export const DUCK_ATTACK_SECONDS = 0.15;
export const DUCK_RELEASE_SECONDS = 0.6;
export interface Ducker { /** One gain per frame, from 1 (no speech) down to DUCK_FLOOR. State carries across calls. */ gains(voiceLeft: Float32Array, voiceRight: Float32Array): Float32Array }
export function createDucker(sampleRate: number): Ducker;

// description.ts
export function musicCredits(project: Project): string[];   // each music item's trimmed credit, in timeline order, without repeats or blanks
```

- **`mixParts`:** `audio` gives each media's decodable sound range in media seconds; a media absent from it contributes nothing. Voice: one part per Video-row clip, covering the part of the clip its media's sound covers, fades 0. Overlay: one part per overlay whose media is a video and whose `muted` is false, from `overlay.sourceStart`, fades `DECLICK_SECONDS`. Music: one part per music item, `fadeIn` and `fadeOut` each at least `DECLICK_SECONDS`. Every part is cut to the sound range and to `[0, totalDuration]`; parts shorter than `EPSILON` are dropped; the result is ordered by `start`, then voice before overlay before music.
- **`fadeGain`:** `min(1, (time - start) / fadeIn, (end - time) / fadeOut)`, never below 0; a fade of 0 gives 1 at its edge.
- **`softClip`:** the sample unchanged while `|x| <= SOFT_CLIP_KNEE`; above it `sign(x) * (KNEE + (1 - KNEE) * tanh((|x| - KNEE) / (1 - KNEE)))`. Always within −1…1, continuous, monotonic.
- **Ducker:** measures the RMS of `(left + right) / 2` over consecutive 10 ms windows; a window above `DUCK_THRESHOLD` aims at `DUCK_FLOOR`, otherwise at 1; the gain moves linearly toward its aim at `(1 - DUCK_FLOOR) / attack` per second downward and `(1 - DUCK_FLOOR) / release` per second upward. Splitting the input into pieces of any size gives the same gains as one call.
- **Description:** `buildDescription` gives the name; then, when there are overlay credits, a blank line, `Clips used:` and the credits (as today); then, when there are music credits, a blank line, `Music:` and each credit (a credit may span lines); then, when any music credit contains `NoCopyrightSounds` (any letter case), a blank line and `@nocopyrightsounds #ncs`.

- [ ] **Step 1:** Write failing tests. `mix.test.ts`: the sample project with a 10 s clip whose sound covers 0.4–10 gives a voice part `{ start: 0.4, end: 10, sourceStart: 0.4 }`; a muted overlay gives no part and an unmuted video overlay does; an image overlay never does; a music item 0–12 on an 8 s video gives a part ending at 8; a music item whose media's sound ends at 5 s with `sourceStart: 3` and length 6 gives a 2 s part; `fadeGain` at the middle is 1, at `start` of a 1.5 s fade-in is 0, halfway through it 0.5. `mixMath.test.ts`: `softClip(0.5) === 0.5`, `softClip(0.9) === 0.9`, `softClip(3) < 1`, `softClip(-3) > -1`, monotonic over −3…3; ducker gives all 1 for silence, reaches `DUCK_FLOOR` (±0.01) 0.2 s into a steady 0.25-amplitude tone and returns to 1 (±0.01) 0.7 s after it stops; splitting the same input at frames 7, 4801 and 9000 gives identical gains. `description.test.ts`: music credits appear under `Music:`; the three-line NCS credit `Song: A - B [NCS Release]\nMusic provided by NoCopyrightSounds\nFree Download/Stream: https://ncs.io/B` is kept whole and adds the tag line; no music gives today's text unchanged.
- [ ] **Step 2:** Run them and see them fail.
- [ ] **Step 3:** Implement `mix.ts`, `mixMath.ts` and the description change.
- [ ] **Step 4:** Run the Full check. Expected: all pass.
- [ ] **Step 5:** Commit `feat(project): mix plan, ducking maths and music credits in the description`.

---

### Task 3: The mixer, and the export through it

**Files:**
- Create: `src/engine/partReader.ts`, `src/engine/mixer.ts`, `src/engine/mixer.browser.test.ts`
- Modify: `src/engine/exportSound.ts`, `exportAudio.ts`, `exportMedia.ts`, `exportProject.ts`, `probe.ts`, `probe.test.ts`, `exportProject.browser.test.ts`, `scripts/make-fixtures.mjs`
- Create (fixtures, by the script): `tests/fixtures/music.mp3` (5 s, 440 Hz sine at 0.25 amplitude, 44 100 Hz **mono**, MP3), `tests/fixtures/music-art.mp3` (the same sound, 2 s, stereo, with an ID3 title tag and an embedded 64×64 PNG cover), `tests/fixtures/music.m4a` (5 s, 880 Hz, 48 000 Hz stereo, AAC)

**Interfaces:**
- Consumes: `mixParts`, `fadeGain`, `MixPart`, `MixSettings`, `softClip`, `createDucker`; `createResampler`, `toStereo`, `sliceFrames` (kept in `exportAudio.ts`); `AudioSampleSink`, `InputAudioTrack` from Mediabunny.
- Produces:

```ts
// partReader.ts
export interface PartReader {
  /** The next `frames` frames as 48 kHz stereo; silence once the decoder has no more. */
  read(frames: number): Promise<[Float32Array, Float32Array]>;
  /** Ends the decoding. Safe to call twice. */
  close(): Promise<void>;
}
export function openPartReader(track: InputAudioTrack, sourceStart: number, sourceEnd: number): PartReader;

// mixer.ts
export const MIX_BLOCK_FRAMES = 4800;
export interface Mixer {
  /** The frame the next block starts at. */
  readonly position: number;
  /** The next block, at most `maxFrames` long, or `null` at the end. */
  next(maxFrames?: number): Promise<[Float32Array, Float32Array] | null>;
  /** Takes effect from the next block. */
  setSettings(settings: MixSettings): void;
  close(): Promise<void>;
}
export function createMixer(args: {
  parts: readonly MixPart[];
  tracks: ReadonlyMap<string, InputAudioTrack>;
  settings: MixSettings;
  totalFrames: number;
  fromFrame?: number;
}): Mixer;

// probe.ts — MediaProbe.kind gains 'audio'
export async function probeAudio(input: Input): Promise<MediaProbe>;
// checkImportable's role gains 'music'; its refusal reasons gain 'no-audio-track' | 'undecodable-audio'

// exportSound.ts — SoundJob becomes { mixer: Mixer; totalFrames: number; source; checkpoint; onFraction }
// exportMedia.ts — OpenedMedia.sounds holds the track of every media a mix part can name
```

- **Mixer:** a part occupies frames `round(start × 48000)` up to `round(end × 48000)`. Its reader opens when the first block reaches it (from the right offset when `fromFrame` lies inside it) and closes when the part ends. Each block: sum each group's parts with `fadeGain` (evaluated per frame), multiply voice, overlay and music by their settings; when `duck` is on, multiply the music by the ducker's gains computed from the voice after its gain; add; `softClip` every sample. Frames no part covers are silence. `next` after the end returns `null`; `close` closes every open reader. A media in a part but absent from `tracks` is silence.
- **Export:** `openMedia` opens the sound of every clip's media, every unmuted video overlay's media and every music item's media; an audio media is opened without looking for a video track. `runExport` builds `mixParts(project, await soundRanges(media.sounds))`, a mixer with `project.mix`, and `writeSound` writes its blocks (re-timestamped on the running frame count, a checkpoint before each). `audioSteps` and `stepEndFrames` are deleted with their tests once nothing uses them. `checkExportable` reports a missing music file like any other missing media.
- **`probeAudio`:** reads the primary audio track: `kind: 'audio'`, `durationSeconds`, `codedSize { width: 1, height: 1 }`, `rotation: 0`, `hasAudio: true`, `audioCodec`, `audioDecodable`; a file with no audio track gives `hasAudio: false`. An attached cover picture does not make it a video.
- **`checkImportable(probe, 'music')`:** refuses `no-audio-track` ("This file has no sound in it. Choose a music file."), `undecodable-audio` ("This device cannot read this file's {codec} sound. Convert it to MP3 or M4A and try again."), `too-short` under 1 second ("This sound is too short to use. Choose one at least 1 second long.").

- [ ] **Step 1:** Add the three fixtures to `scripts/make-fixtures.mjs` (ffmpeg, as the existing ones are made) and generate them.
- [ ] **Step 2:** Write failing tests. `probe.test.ts`: the `'music'` verdicts above. `mixer.browser.test.ts` (real decoding): a single music part of `music.mp3` at gain 1 gives 48 kHz stereo whose dominant frequency is 440 Hz (count zero crossings over 1 s: 880 ± 4) and whose peak is 0.25 ± 0.03; `music-art.mp3` probes as audio, 2 s ± 0.1; `fromFrame: 48000` returns the same samples as reading from 0 and discarding a second (±1e-4 after the first 1024 frames); two full-scale parts with gains 1.5 never exceed 1 in magnitude; with `duck` on and a voice part of `tone.wav`, the music under the voice is quieter than after it (RMS ratio below 0.65); `totalFrames` blocks add up exactly and the next call is `null`; a 1.5 s fade-out ends within 0.01 of silence. `exportProject.browser.test.ts`: a 2 s video with a 5 s music item exports 2.000 s ± 1 frame of sound containing both the video's tone and 440 Hz; an unmuted overlay's sound is present and a muted one's absent. (In `mixer.browser.test.ts`: two mixers over the same parts give identical samples.)
- [ ] **Step 3:** Run `npm run test:export` and see them fail.
- [ ] **Step 4:** Implement `partReader.ts`, `mixer.ts`, the probe change and the export wiring.
- [ ] **Step 5:** Run the Full check and the Browser check. Expected: all pass, including every Milestone 1 export test (voice-only projects sound as before: gain 1, below the soft-clip knee, is unchanged).
- [ ] **Step 6:** Commit `feat(engine): one mixer for voice, overlay sound and music, used by the export`.

---

### Task 4: Music files — picking, importing, missing files

**Files:**
- Modify: `src/platform/storage.ts`, `tauriStorage.ts`, `memoryStorage.ts`, `src-tauri/src/commands.rs`, `src/features/editor/chooseFile.ts`, `chooseFile.test.ts`, `importFlow.ts`, `importFlow.test.ts`, `mediaSession.ts`, `mediaSession.test.ts`, `relink.ts`, `relink.test.ts`, `MissingMediaNotice.tsx`, `MissingMediaNotice.test.tsx`, `src/engine/previewPlayer.ts` (type only)

**Interfaces:**
- Consumes: `probeAudio`, `checkImportable(…, 'music')`, the existing import flow.
- Produces:

```ts
// storage.ts — the accept type everywhere becomes:
export type PickAccept = 'video' | 'image' | 'visual' | 'audio';
// importFlow.ts — importMedia's `role` gains 'music'; its outcome's MediaEntry has kind 'audio'
// mediaSession.ts — MediaStatus 'ready' for audio media: { state: 'ready'; access: MediaAccess; source: null }
```

- Desktop dialog filter for `audio`: name "Music", extensions `mp3`, `m4a`, `aac`, `wav`, `ogg`, `opus`, `flac`. Phones: the file input's `accept` is `audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac`.
- A music import that `checkImportable` refuses never calls `copyMedia` and shows the refusal's sentence, as video imports do.
- The missing-media notice lists a missing or unreadable music file with Locate and "Remove from project"; Locate offers audio files and accepts only a file that probes as audio ("Choose a music file to replace this one."); export stays blocked until then (Task 3's `checkExportable`).

- [ ] **Step 1:** Write failing tests: `chooseFile` with `'audio'` sets the accept string above; `importMedia` with role `'music'` and `music.mp3` (through the memory storage) returns an entry of kind `'audio'`, 5 s ± 0.1, and with a refused file never calls `copyMedia`; `resolveMedia` gives `source: null` for audio and never tries to load it as an image; the notice shows a missing music file by name with both buttons; relinking music to a video file is refused with the sentence above. Rust: `PickAccept::Audio` deserialises from `"audio"` and its filter lists the seven extensions.
- [ ] **Step 2:** Run them and see them fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the Full check and the Browser check. Expected: all pass.
- [ ] **Step 5:** Commit `feat(editor): import music files, and handle missing ones`.

---

### Task 5: Preview sound through the mixer

**Files:**
- Create: `src/engine/audioOutput.ts`, `src/engine/previewAudio.ts`, `src/engine/previewAudio.test.ts`, `src/engine/previewAudio.browser.test.ts`
- Modify: `src/engine/previewPlayer.ts`, `previewPlayer.browser.test.ts`, `previewSync.ts`, `previewSync.test.ts`, `src/features/editor/useEditor.ts`, `tests/support/fakePlayer.ts`

**Interfaces:**
- Consumes: `createMixer`, `mixParts`, `openMediaInput`, `soundRanges`, `MediaAccess`, `capabilities.audioDecoderPresent`.
- Produces:

```ts
// audioOutput.ts
export interface AudioOutput {
  /** The output's clock, in seconds. */
  now(): number;
  /** Plays a 48 kHz stereo block at a clock time. */
  schedule(left: Float32Array, right: Float32Array, at: number): void;
  /** Stops everything scheduled. */
  clear(): void;
  /** Starts the clock; call inside a tap. Resolves `false` when the device refuses. Never rejects. */
  resume(): Promise<boolean>;
  /** Stops the clock, keeping what is scheduled. */
  suspend(): Promise<void>;
  close(): void;
}
/** `null` when the web view has no Web Audio. Sets `navigator.audioSession.type = 'playback'` where that exists, so an iPhone's silent switch does not mute the preview. */
export function createWebAudioOutput(): AudioOutput | null;

// previewAudio.ts
export const AHEAD_SECONDS = 0.6;
export const START_LEAD_SECONDS = 0.05;
export interface PreviewAudio {
  setProject(project: Project | null): void;
  setAccess(access: ReadonlyMap<string, MediaAccess>): void;
  /** Starts the mix at a timeline time; call inside the tap. Resolves once sound is scheduled, or at once when it cannot start. Never rejects. */
  start(time: number): Promise<void>;
  stop(): void;
  /** Holds and releases the sound while the picture waits. */
  hold(): void;
  release(): void;
  /** The timeline time being heard now, or `null` when no sound is running. */
  position(): number | null;
  dispose(): void;
}
/** The seam tests replace: builds the mixer for a project from a frame, or `null` when the project has no sound. */
export type OpenMix = (project: Project, access: ReadonlyMap<string, MediaAccess>, fromFrame: number) => Promise<Mixer | null>;
export function createPreviewAudio(output: AudioOutput, openMix?: OpenMix): PreviewAudio;

// previewPlayer.ts
export function createPreviewPlayer(options?: { audio?: PreviewAudio | null }): PreviewPlayer;
// PreviewPlayer gains: setAccess(access: ReadonlyMap<string, MediaAccess>): void
```

- **Preview audio:** the default `openMix` keeps one Mediabunny input per sounding media open while its access is unchanged, with their sound ranges, and disposes them with the preview audio. `start` resumes the output, builds a mixer from the timeline time with the project's parts and mix, and keeps `AHEAD_SECONDS` of blocks scheduled while running, the first block `START_LEAD_SECONDS` after `now()`. `position()` is `startTime + (output.now() - startClock)`, never before `startTime`, and `null` before the first block is scheduled or after `stop`. A project change while running: a change of `mix` only calls `mixer.setSettings`; anything else rebuilds the mixer from the current position. `hold` suspends the output and `release` resumes it. If `resume` gives `false`, does not settle within 1 s, or decoding throws, the audio stops itself, records the error with `recordError`, and `position()` stays `null`.
- **Player:** with an `audio`, every `<video>` stays muted and `PlaybackTarget.audible` no longer drives `muted`; `play()` calls `audio.start(time)` inside the tap; while playing and not waiting the clock is `audio.position()` when that is not `null`, else the wall clock as today; a change of `waiting` calls `hold`/`release`; `pause`, `seek`, reaching the end, the page being hidden and `dispose` call `stop` (a seek while playing restarts the sound at the new time). Without an `audio` (no Web Audio, or `audioDecoderPresent` false) the player behaves exactly as in Milestone 1: the current clip's element is audible, and the Music and Volume tools still edit the project (the guide says the preview then plays the voice only).
- `useEditor` creates the output and the preview audio once per editor, hands the player the audio and the media access map, and disposes both.

- [ ] **Step 1:** Write failing tests. `previewAudio.test.ts` (node, with a fake `AudioOutput` whose clock the test advances, and a fake `openMix`): after `start(2)` blocks are scheduled contiguously from `now + 0.05` and stay at least 0.5 s ahead as the clock advances; `position()` is `null` before the first block, then `2 + elapsed`; `stop` clears the output and `position()` is `null`; a mix-only project change calls `setSettings` and schedules no gap; another project change rebuilds from the current position; `resume` resolving `false` → `start` resolves and `position()` is `null`; `resume` never settling → `start` resolves within 1.1 s; a mixer whose `next` throws → stopped, error recorded, no unhandled rejection. `previewPlayer.browser.test.ts`: with a fake audio whose `position()` runs at 1.0× the player's time follows it; with `position()` `null` the wall clock runs; `pause` and `seek` call `stop`; every element is muted when an audio is given; with no audio the current clip's element is unmuted, as before. `previewAudio.browser.test.ts`: with the real output and `music.mp3` in a project, `start(0)` schedules sound (the output's analyser, or a spy on `schedule`, sees non-silent blocks) — launch flag `--autoplay-policy=no-user-gesture-required` if the browser needs it.
- [ ] **Step 2:** Run them and see them fail.
- [ ] **Step 3:** Implement `audioOutput.ts`, `previewAudio.ts`, the player change and the `useEditor` wiring.
- [ ] **Step 4:** Run the Full check and the Browser check. Expected: all pass.
- [ ] **Step 5:** Build the Windows app (`npm run tauri build -- --no-bundle`) and drive it as `scripts/proof-m1.mjs` does: open a project, press Play, and check that the playhead advances, Pause stops it, and the console shows no error. Nobody can listen from a script: say in the report that audibility was not checked.
- [ ] **Step 6:** Commit `feat(engine): play the preview's sound from the mixer`.

---

### Task 6: Music row on the timeline and the music panel

**Files:**
- Create: `src/features/editor/music/MusicPanel.tsx`, `MusicPanel.css`, `MusicPanel.test.tsx`
- Modify: `src/features/editor/Timeline.tsx`, `Timeline.css`, `Timeline.test.tsx`, `Lane.tsx`, `ClipPanel.tsx`, `ClipPanel.test.tsx`, `clipActions.ts`, `clipActions.test.ts`, `useEditor.ts`, `useShortcuts.ts`

**Interfaces:**
- Consumes: `ClipRef` with `{ track: 'music'; id }`, the music edits, `musicRoom`, `MUSIC_FADE_SECONDS`.
- Produces: `MusicPanel` (rendered by `ClipPanel` when the selection is a music item).

- **Row:** a "Music" row below the Text row, shown only when the project has music, with the mockup's music clip look (`--c-tr-music`, the music icon before the label). A clip's label is its credit's first line, or the media's name when the credit is blank; its accessible name is `Music: <label>, <start> to <end>`. Tap selects; drag moves; the edge handles trim; all through the existing lane gestures (one undo step per gesture, a cancelled drag restores).
- **Panel** (title "Music", the mockup's clip-panel pattern): the file's name and length; a "Credit, added to your description" multi-line field (`updateMusic`, one undo step per focus); the hint "For NCS music, press Copy credit on the track's page and paste it here."; switches "Fade in" and "Fade out" (0 or `MUSIC_FADE_SECONDS`); Split and Delete act on the music item as they do on other clips (Split only when the playhead is strictly inside it).

- [ ] **Step 1:** Write failing tests: the row is absent with no music and present with `sampleProjectWithMusic()`; a clip's accessible name; selecting a music clip opens the panel with its credit; typing a credit dispatches one `updateMusic` on blur; the fade switches dispatch 0 or 1.5; Delete removes the item and Undo restores it; Split with the playhead outside is disabled.
- [ ] **Step 2:** Run them and see them fail.
- [ ] **Step 3:** Implement, matching the mockup at 390 px and 1280 px.
- [ ] **Step 4:** Run the Full check. Expected: all pass.
- [ ] **Step 5:** Commit `feat(editor): music row and music panel`.

---

### Task 7: Music sheet and the NCS hand-off

**Files:**
- Create: `src/features/editor/music/MusicSheet.tsx`, `MusicSheet.css`, `MusicSheet.test.tsx`, `src/platform/openExternal.ts`, `openExternal.test.ts`
- Modify: `src/features/editor/ToolBar.tsx`, `sheets.ts`, `useEditor.ts` (`SheetId` gains `'music'`), `useMediaImport.ts`, `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json`, `package.json` only if `@tauri-apps/plugin-opener` is not already a dependency

**Interfaces:**
- Consumes: `importMedia` with role `'music'`, `defaultMusic`, the `addMusic` edit, the Toast.
- Produces:

```ts
// openExternal.ts
export const NCS_URL = 'https://ncs.io/free-music';
/** Opens a web address in the system browser. Resolves `false` when it could not. */
export async function openExternal(url: string): Promise<boolean>;
```

- **Rust:** `tauri-plugin-opener` becomes a dependency on every platform and is registered on every platform (the dialog and fs plugins stay desktop-only). `capabilities/default.json` gains the permission `{ "identifier": "opener:allow-open-url", "allow": [{ "url": "https://ncs.io/*" }] }` and nothing broader.
- **Tool:** a Music tool in the tool bar (the mockup's icon and label) opens the sheet.
- **Sheet** (title "Music"), top to bottom:
  1. A `.grp.drop` button: **Choose a music file** / "MP3, M4A or WAV from this device". It imports the file (progress and refusals as other imports), adds it with `defaultMusic` at the playhead, selects the new item, closes the sheet so the music panel shows, and toasts "Added {name} to the music track". When `defaultMusic` gives `null`: toast "The music track is full. Remove or shorten a track first." and the file is not kept.
  2. When the project has audio media, the label "In this project" and one `.trk` row per audio media: the name, its length, and a button **Add** (adds another item, as above) or **Added** (pressed look, when it is on the track and no room is left for another).
  3. The `.ncs` paragraph: "NCS music is free for creators who credit the track. Download a track from ncs.io, choose the file here, then paste its credit." and a secondary button **Open ncs.io** (`openExternal(NCS_URL)`; on `false`, toast "Couldn't open the browser. Go to ncs.io/free-music.").
- No search field, no chips, no preview buttons, no request to ncs.io.

- [ ] **Step 1:** Write failing tests: the Music tool opens the sheet; choosing a file (memory storage, `music.mp3`) dispatches `addMusic` with a `defaultMusic` item, closes the sheet and selects the item; a refused file shows its sentence and adds nothing; a full row shows the full-track toast; "Open ncs.io" calls `openExternal` with `NCS_URL`; `openExternal` calls the opener plugin's `openUrl` and gives `false` when it throws. Rust: none beyond compiling on every platform.
- [ ] **Step 2:** Run them and see them fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the Full check. Expected: all pass. Confirm `cargo check` still passes for the Android and iOS targets only if those toolchains are installed; otherwise say so, and CI will show it.
- [ ] **Step 5:** Commit `feat(editor): music sheet with file import and the NCS hand-off`.

---

### Task 8: Volume sheet and overlay sound

**Files:**
- Create: `src/features/editor/music/VolumeSheet.tsx`, `VolumeSheet.css`, `VolumeSheet.test.tsx`
- Modify: `src/features/editor/ToolBar.tsx`, `sheets.ts`, `useEditor.ts` (`SheetId` gains `'volume'`), `overlay/OverlaySheet.tsx` and its test, the overlay part of `ClipPanel.tsx` and its test, `src/project/items.ts` (`defaultOverlay`), `items.test.ts`

**Interfaces:**
- Consumes: `setMix`, `updateOverlay` with `muted`, `MIX_DEFAULTS`, `MAX_GAIN`.
- Produces: `VolumeSheet`.

- **Volume sheet:** exactly the mockup's: rows "Your voice", "Overlay clips", "Music", each a 0–150 range with a percentage output and the row's colour dot, then the switch "Lower music while you talk" / "Music dips under speech, rises in pauses". A drag is one undo step (`gestureStart` … `gestureEnd`); arrow keys change by 1. Footer button Done.
- **Overlay sound:** `defaultOverlay` gives `muted: false` when its media is a video with sound, `true` otherwise. The overlay panel of a video overlay with sound gains a switch "Sound" (on = not muted). The sentence "Overlay clips play without their sound." is removed from the Overlay sheet. Overlays in existing projects keep their saved `muted`.

- [ ] **Step 1:** Write failing tests: the three ranges show 100, 40 and 18 for `MIX_DEFAULTS`; moving "Music" to 60 dispatches `setMix { patch: { music: 0.6 } }` inside one gesture; the switch dispatches `duck`; a project whose overlay is muted still shows it muted (Sound switch off) after the sheet opens and closes; `defaultOverlay` for a silent video and for an image gives `muted: true`; the Sound switch is absent for an image overlay.
- [ ] **Step 2:** Run them and see them fail.
- [ ] **Step 3:** Implement, matching the mockup at 390 px and 1280 px.
- [ ] **Step 4:** Run the Full check. Expected: all pass.
- [ ] **Step 5:** Commit `feat(editor): volume sheet and overlay sound`.

---

### Task 9: Docs, decisions and the Windows proof

**Files:**
- Create: `docs/adr/0008-one-mix-for-preview-and-export.md`, `docs/adr/0009-ncs-music-by-hand-off.md`, `scripts/proof-m2.mjs`, `docs/proofs/2026-12-milestone-2-sound.md`
- Modify: `docs/using-the-editor.md`, `docs/architecture.md`, `docs/building.md`, `README.md`, `THIRD_PARTY_NOTICES.md` if a dependency's platforms changed

- [ ] **Step 1:** ADR 0008: why the preview's sound comes from the mixer and not from the elements (one mix, volumes on iPhone where an element's volume cannot be set, ducking), what it costs (a short start delay, a fallback path without `AudioDecoder`), and the alternatives rejected. ADR 0009: NCS's terms (read on 2026-12-14) forbid scraping and automated downloading, so the app opens the site and imports the file and the pasted credit; an in-app library needs NCS's written permission or an official interface; the credit and tag rules from NCS's usage policy as the description applies them.
- [ ] **Step 2:** Guide: sections "Add music", "Music from NCS" (download in the browser, choose the file, paste the credit; the description then carries it and `@nocopyrightsounds #ncs`), "Volumes", "Lower music while you talk", "Overlay sound", and the limits (one music row; music does not loop; on a device without an audio decoder the preview plays the voice only).
- [ ] **Step 3:** `scripts/proof-m2.mjs`, in the form of `scripts/proof-m1.mjs` (same port, same clean-up on SIGINT/SIGTERM, bounded waits): open the built app, make a project from a recording, add `music.mp3` through the Music sheet (queued pick), set Music to 60 %, switch ducking off, export, read the file out, and check with ffprobe that it is 1080×1920 H.264 with AAC-LC 48 kHz stereo of the video's length and that its sound contains energy at 440 Hz (an ffmpeg `bandpass` + `volumedetect` reading well above the same reading for a no-music export). Every check prints pass or fail; exit code 0 only when all pass.
- [ ] **Step 4:** Build the app and run the proof. Record the run in `docs/proofs/2026-12-milestone-2-sound.md` with a status table (Windows proven by the script; iOS and Android "builds in CI; not yet run on a device") and an iPhone checklist: choose an MP3 from Files; hear voice and music in the preview with the silent switch on and off; move each volume and hear it within a second; ducking audible; export and play in Photos; the description shows the music credit.
- [ ] **Step 5:** Run the Full check and the Browser check. Expected: all pass.
- [ ] **Step 6:** Commit `docs: record the milestone 2 sound decisions and proof`.
