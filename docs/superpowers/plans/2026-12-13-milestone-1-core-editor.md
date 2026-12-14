# Milestone 1 — Core Editor, All Devices: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A designed, installable editor on Windows, iOS and Android that turns local videos into a 1080×1920 short — several videos in series, a reframe per clip, trim/split, layered overlays with credits, title and text, live preview, undo/redo, saved projects — and exports an H.264/AAC MP4 with an export sheet.

**Architecture:** A pure, zod-validated project model in `src/project` is edited through one reducer with undo history. One pure scene description (`buildScene`) and one painter (`drawScene`) feed both the live preview (`<video>` elements on a preview clock) and the exporter (Mediabunny sinks, frame-accurate). Projects and media live behind one `Storage` interface implemented by Rust commands; media is read by URL through Tauri's asset protocol, with an IPC read path as the fallback transport.

**Tech Stack:** Tauri 2.13 (`protocol-asset` feature), stable Rust, React 19, TypeScript 6.0, Vite 8, Vitest 5 (node, jsdom, browser mode on `msedge`), zod, Mediabunny 1.66 + `@mediabunny/aac-encoder`, `tauri-plugin-dialog`, `tauri-plugin-fs`, `tauri-plugin-opener`.

**Spec:** `docs/superpowers/specs/2026-12-13-social-sync-design.md` (sections "What the user sees", "Architecture", "Standards and documentation", "Milestone 1", "Design review answers", "Verification").

## Global Constraints

- Canvas is exactly 1080×1920 at 30 fps (`CANVAS`, `FPS` in `src/project/layout.ts`). Export is MP4, H.264 video at 8 000 000 bit/s and AAC-LC stereo 48 kHz at 128 000 bit/s (the constants already in `src/engine/capabilities.ts`).
- The Video row's active clip fills the canvas and overlays sit on top of it in layer order, with text above them all; only the "stacked" reframe mode divides the canvas. Overlays default to `ABOVE_HEAD_SLOT` (`{ x: 60, y: 120, width: 960, height: 540 }`), which stays as it is. At most `MAX_OVERLAY_LAYERS = 4` overlays show at once, because phones can run only a few video decoders at the same time.
- **Visual reference:** `docs/design/mockups/editor.html`, approved by the maintainer. Every interface task matches it for layout, design tokens, copy and states (default, pressed, disabled, selected) on a 390 px-wide phone and in a 1280 px-wide window; the desktop layout starts at an app width of 900 px. Where the mockup is silent, use its nearest existing pattern and say which in the commit body. Do not design a substitute.
- **What Milestone 1 shows of the mockup:** Split, Delete, Reframe, Overlay and Text in the tool bar (the rail on desktop) and Export in the top bar; timeline rows Video, one row per overlay layer ("Overlay 1", "Overlay 2", …, extending the mockup's Overlays row) and Text. The Captions, Music and Volume tools and the Captions and Music timeline rows are omitted entirely — no disabled placeholders — until their milestones, and so are the overlay sheet's "From link" and "Images" tabs and the "Brand colour" background. The project schema reserves room for them (`captions`, `music`, `sourceUrl`) and nothing else is built.
- Mobile-first: usable at 360 px wide; safe-area insets respected (the mockup's `--sat`, `--sab`, `--sal`, `--sar`); pointer events (not mouse or touch events) for every drag; every control has an accessible name; no hover-only affordances; touch targets at least 44 px (`--tap`).
- Licence MIT; no GPL dependency. New dependencies allowed: `zod` (MIT), `tauri-plugin-opener` + `@tauri-apps/plugin-opener` (MIT/Apache-2.0), `serde_json` (already in the lock file, MIT/Apache-2.0), `tempfile` (Rust dev-dependency, MIT/Apache-2.0). Anything else needs a one-line justification in the commit body. No state-management library: `useReducer` is enough for one project document. No bundled font: the mockup uses system font stacks.
- TypeScript strict with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`; ESLint `strictTypeChecked` + `stylisticTypeChecked` + `tsdoc/syntax`; Prettier; `cargo fmt --check`; `cargo clippy -- -D warnings`. TSDoc on every exported TypeScript symbol; rustdoc on every public Rust item and every Tauri command.
- Tests: Vitest node by default; `// @vitest-environment jsdom` as the first line of component tests; real-browser tests are named `*.browser.test.ts` and run with `npm run test:export`.
- `src/project` stays pure: no DOM, no Tauri, no Mediabunny imports.
- The interface makes no network request to a third-party site. The content security policy gains only the asset-protocol origins (exact value in Task 2).
- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `ci:`, `test:`). npm only. App identifier `io.github.rainbowiris323.socialsync`. Public docs say "the maintainer" and name no person.
- **Full check** (referred to below): `npm run lint && npm run typecheck && npm test && cargo fmt --manifest-path src-tauri/Cargo.toml --check && cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings && cargo test --manifest-path src-tauri/Cargo.toml`. **Browser check:** `npm run test:export`.
- Work on the branch `milestone-1-core-editor`. The proof screen stays reachable as a developer screen.

## Review Focus

1. **Portrait phone video (rotation metadata):** it is upright in the preview, in overlays and in the export, and its default reframe is the whole frame. Tests: Task 1 (`defaultReframe` of a portrait size), Task 3 (preview of `rotated.mp4`), Task 11 (export with `rotated.mp4` as base and as overlay).
2. **Footage the device cannot decode or that has odd timing (HEVC, HDR, variable frame rate):** import is refused with the codec named, before any long copy starts; HDR is a warning; variable-frame-rate footage exports at a constant 30 fps with sound in step. Tests: Task 2 (`checkImportable`), Task 4 (import never calls `copyMedia` after a refusal), Task 11 (`vfr.mp4` exports 60 frames in 2 s).
3. **Very long or very large source (a 2-hour, 8 GB recording; a 1 GB phone clip):** nothing reads the file whole; a phone copy shows progress and can be cancelled; export of a late segment reads by byte range. Tests: Task 2 (chunked copy of a file whose `arrayBuffer()` throws; Rust append-at-offset), Task 11 (every request carries a `Range` header).
4. **App sent to the background during an export:** the export pauses and continues, or fails with a sentence that says why and offers a retry — never a silent hang or a broken file shown as finished. Tests: Task 11 (pause gate; `describeFailure`), Task 12 (sheet shows the interruption message and "Try again").
5. **A project whose media file was moved or deleted:** the project still opens, says which file is missing, lets the person locate it, and refuses to export until then. Tests: Task 2 (`locate` on a deleted file), Task 3 (painter placeholder), Task 12 (blocked export), Task 13 (notice, relink).

---

## File Structure

| Path | Responsibility |
|---|---|
| `src/project/schema.ts` | Project types, zod schema, `parseProject`, `newProject` |
| `src/project/timeline.ts` | Video-row clip maths: duration, time mapping, split, trim, delete, insert, reorder |
| `src/project/items.ts` | Overlay and text item operations, overlay layers, ripple, frame move/resize |
| `src/project/reframe.ts` | Reframe defaults, crop move and zoom, stack regions |
| `src/project/textStyles.ts` | Text style presets and the text font |
| `src/project/editorState.ts` | `applyEdit`, undo/redo reducer |
| `src/project/description.ts` | Export description text |
| `src/project/sampleProject.ts` | The sample project used by tests in every task |
| `src/engine/scene.ts`, `paint.ts`, `textLayout.ts` | Scene description (pure), painter, text wrapping |
| `src/engine/mediaSource.ts`, `probe.ts`, `grabFrame.ts`, `poster.ts` | Open media by URL or IPC; probe and import verdict; single frames; project poster |
| `src/engine/previewSync.ts`, `previewPlayer.ts` | Preview clock, `<video>` synchronisation, painting |
| `src/engine/exportCore.ts`, `exportAudio.ts`, `pauseGate.ts`, `exportProject.ts` | Shared export helpers, audio plan, pause gate, project exporter |
| `src/platform/storage.ts`, `tauriStorage.ts`, `memoryStorage.ts` | The storage interface, its Tauri and in-memory implementations |
| `src/platform/errorLog.ts`, `wakeLock.ts`, `revealFile.ts`, `saveFile.ts` | On-screen error log, wake lock, show-in-folder, save |
| `src/styles/tokens.css`, `base.css` | Design tokens copied from the mockup; resets |
| `src/features/home/` | Projects home |
| `src/features/editor/` | Editor screen, preview, transport, timeline, tool bar, sheets, hooks |
| `src/features/editor/reframe/`, `overlay/`, `text/` | Tool sheets and their interactions |
| `src/features/export/` | Export sheet |
| `src/features/dev/`, `src/features/common/` | Storage check and diagnostics screens (the proof screen stays in `features/proof/`); shared formatting and diagnostics hooks |
| `src-tauri/src/storage/{mod,projects,media}.rs` | Project files, media files, grants; plain functions over a root directory |
| `src-tauri/src/commands.rs` | Thin Tauri commands over `storage` |
| `tests/support/assetSim.ts` | Vite middleware imitating the asset protocol's range responses |
| `docs/adr/0006-…`, `0007-…`, `docs/using-the-editor.md`, `docs/proofs/2026-12-milestone-1-editor.md` | Decisions, user guide, device proof |

**First "show the maintainer" point: the end of Task 4** (its last step lists what they should see).

---

### Task 1: Project model, timeline maths and editor state (pure)

**Files:**
- Create: `src/project/schema.ts`, `timeline.ts`, `items.ts`, `reframe.ts`, `textStyles.ts`, `editorState.ts`, `sampleProject.ts`
- Modify: `src/project/layout.ts`, `package.json` (`npm install zod`)
- Test: `src/project/schema.test.ts`, `timeline.test.ts`, `items.test.ts`, `reframe.test.ts`, `editorState.test.ts`

**Interfaces:**
- Consumes: `Size`, `Rect`, `Rotation`, `containRect`, `coverCrop`, `displaySize`, `CANVAS`, `FPS`, `ABOVE_HEAD_SLOT`.
- Produces:

```ts
// layout.ts (added)
export const TITLE_CENTER = { x: 540, y: 660 };   // across the lower edge of ABOVE_HEAD_SLOT, as in the mockup
export const TEXT_CENTER = { x: 540, y: 820 };
export const TEXT_MAX_WIDTH = 929;                 // 86 % of the canvas width
export const OVERLAY_RADIUS = 46;                  // the mockup's rounded slot corners

// schema.ts — every type is z.infer of its schema
export const PROJECT_VERSION = 1;
export interface NormRect { x: number; y: number; width: number; height: number } // fractions (0–1) of the upright source frame
export type MediaStorage = { kind: 'linked'; path: string } | { kind: 'stored'; file: string };
export interface MediaEntry { id: string; kind: 'video' | 'image'; name: string; durationSeconds: number; // 0 for images
  codedSize: Size; rotation: Rotation; hasAudio: boolean; storage: MediaStorage; sourceUrl?: string } // sourceUrl: reserved for link-sourced media
export interface Segment { id: string; mediaId: string; sourceStart: number; sourceEnd: number; reframe: Reframe } // one clip on the Video row, from any video in the media table
export type Reframe = { mode: 'fill'; crop: NormRect } | { mode: 'fit'; background: 'blur' | 'dark' }
  | { mode: 'stacked'; top: NormRect; bottom: NormRect | null }; // bottom null = blurred copy
export const MAX_OVERLAY_LAYERS = 4;
export interface OverlayItem { id: string; mediaId: string; layer: number; // 0 = lowest
  start: number; end: number; sourceStart: number; crop: NormRect; frame: Rect; credit: string; muted: boolean }
export type TextStyleId = 'banner' | 'tape' | 'outline' | 'shadow';
export interface TextItem { id: string; role: 'title' | 'text'; text: string; start: number; end: number; center: { x: number; y: number }; scale: number; styleId: TextStyleId }
export interface Project { version: 1; id: string; name: string; createdAt: number; updatedAt: number; canvas: { width: 1080; height: 1920; fps: 30 };
  media: MediaEntry[]; segments: Segment[]; overlays: OverlayItem[]; texts: TextItem[];
  captions?: unknown[]; music?: unknown[] } // reserved; opaque in version 1 and preserved on save
export type ParseResult = { ok: true; project: Project } | { ok: false; reason: 'newer-version' | 'invalid'; message: string };
export function parseProject(data: unknown): ParseResult;
export function newProject(args: { id: string; name: string; base: MediaEntry; clipId: string; now: number }): Project; // one clip of the whole video
export function newId(): string; // crypto.randomUUID()
export function mediaDisplaySize(media: MediaEntry): Size;

// timeline.ts
export const MIN_CLIP_SECONDS = 0.2;
export function snapToFrame(seconds: number): number; // Math.round(seconds * FPS) / FPS
export function totalDuration(segments: readonly Segment[]): number;
export function segmentStart(segments: readonly Segment[], index: number): number; // timeline time at which segment `index` starts
export function timelineToSource(segments: readonly Segment[], time: number): { index: number; mediaId: string; sourceTime: number } | null; // null outside [0, total)
export function splitAt(segments: readonly Segment[], time: number, newId: string): Segment[]; // both halves keep the media and the reframe; the later half gets `newId`
export function trimSegment(segments: readonly Segment[], index: number, edge: 'start' | 'end', sourceTime: number, mediaDuration: number): Segment[];
export function deleteSegment(segments: readonly Segment[], index: number): Segment[];
export function insertSegment(segments: readonly Segment[], index: number, segment: Segment): Segment[];
export function moveSegment(segments: readonly Segment[], index: number, direction: -1 | 1): Segment[];

// reframe.ts
export const REFRAME_MAX_ZOOM = 2; export const OVERLAY_MAX_ZOOM = 2.5; export const STACK_ZOOM = 1.25;
export function stackRegions(): { top: Rect; bottom: Rect }; // two halves: y 0–960 and 960–1920
export function defaultCrop(display: Size, targetAspect: number): NormRect; // coverCrop, normalised
export function defaultReframe(display: Size): Reframe; // fill, centred 9:16 crop
export function reframeFor(mode: Reframe['mode'], display: Size): Reframe;
export function moveCrop(crop: NormRect, dx: number, dy: number): NormRect; // fractions of the source; clamped inside the frame
export function zoomCrop(display: Size, targetAspect: number, crop: NormRect, zoom: number): NormRect; // zoom 1 = defaultCrop size, never below 1; keeps the centre; clamped inside
export function zoomOf(display: Size, targetAspect: number, crop: NormRect): number;

// items.ts
export const DEFAULT_OVERLAY_SECONDS = 5; export const DEFAULT_TEXT_SECONDS = 3; export const MIN_FRAME_WIDTH = 120;
export interface TimedItems { overlays: OverlayItem[]; texts: TextItem[] }
export function rippleRemove(items: TimedItems, from: number, to: number): TimedItems;
export function rippleInsert(items: TimedItems, at: number, length: number): TimedItems;
export function clampItems(items: TimedItems, duration: number): TimedItems; // drops items starting at or after `duration`, cuts ends to it
export function overlaysAt(overlays: readonly OverlayItem[], time: number): OverlayItem[]; // those active at `time`, lowest layer first
export function freeLayer(overlays: readonly OverlayItem[], start: number, end: number): number | null; // the lowest layer with nothing in [start, end); null when all MAX_OVERLAY_LAYERS are taken
export function shiftOverlayLayer(overlays: readonly OverlayItem[], id: string, direction: -1 | 1): OverlayItem[] | null; // null when it cannot move
export function defaultOverlay(args: { id: string; media: MediaEntry; at: number; timelineDuration: number; others: readonly OverlayItem[] }): OverlayItem | null; // on the lowest free layer; null only when no layer is free for its span
export function defaultText(args: { id: string; role: 'title' | 'text'; at: number; timelineDuration: number }): TextItem;
export type ShowFor = 'three-seconds' | 'overlay-end' | 'whole-video';
export function textRangeFor(choice: ShowFor, project: Project, item: TextItem, playhead: number): { start: number; end: number } | null;
export function moveFrame(frame: Rect, dx: number, dy: number): Rect; // stays inside CANVAS
export function resizeFrame(frame: Rect, corner: 'nw' | 'ne' | 'sw' | 'se', dx: number): Rect; // width follows dx, height follows the aspect; opposite corner fixed; from MIN_FRAME_WIDTH up to what fits the canvas
export function packRows(items: readonly { start: number; end: number }[]): number[]; // a sub-row per item, first fit in start order, for showing text clips that overlap in time

// textStyles.ts
export const TEXT_FONT_FAMILY = 'Bahnschrift, "DIN Alternate", "Roboto Condensed", "Arial Narrow", sans-serif'; // the mockup's --f-num
export const UI_FONT_FAMILY = '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "SF Pro Text", Roboto, "Helvetica Neue", Arial, sans-serif'; // the mockup's --f-ui; credit label
export const TEXT_FONT = { weight: 800, size: 67, lineHeight: 1.02 }; // 67 px = 3.5 % of the canvas height
export const TEXT_PADDING = { x: 27, y: 10 }; export const TEXT_RADIUS = 15;
export interface TextStyle { id: TextStyleId; label: string; color: string; background: string | null; rotationDegrees: number;
  stroke: { color: string; width: number } | null; shadow: { color: string; blur: number; offsetY: number } | null }
export const TEXT_STYLES: Readonly<Record<TextStyleId, TextStyle>>;

// editorState.ts
export type ClipRef = { track: 'video'; index: number } | { track: 'overlay'; id: string } | { track: 'text'; id: string };
export type ItemRef = Exclude<ClipRef, { track: 'video' }>;
export type EditAction =
  | { type: 'rename'; name: string }
  | { type: 'split'; target: ClipRef; time: number; newId: string } | { type: 'delete'; target: ClipRef }
  | { type: 'trim'; index: number; edge: 'start' | 'end'; sourceTime: number }
  | { type: 'trimItem'; target: ItemRef; edge: 'start' | 'end'; time: number } | { type: 'moveItem'; target: ItemRef; start: number }
  | { type: 'addClip'; segment: Segment; media: MediaEntry; index: number } | { type: 'moveClip'; index: number; direction: -1 | 1 }
  | { type: 'setReframe'; index: number; reframe: Reframe } | { type: 'removeMedia'; mediaId: string }
  | { type: 'setOverlayLayer'; id: string; direction: -1 | 1 }
  | { type: 'addOverlay'; overlay: OverlayItem; media: MediaEntry } | { type: 'updateOverlay'; id: string; patch: Partial<Pick<OverlayItem, 'sourceStart' | 'end' | 'crop' | 'frame' | 'credit'>> }
  | { type: 'addText'; text: TextItem } | { type: 'updateText'; id: string; patch: Partial<Omit<TextItem, 'id'>> };
export function applyEdit(project: Project, action: EditAction): Project; // returns the same object when nothing changes
export const HISTORY_LIMIT = 100;
export interface EditorState { past: Project[]; present: Project; future: Project[]; gesture: Project | null }
export type EditorAction = { type: 'edit'; action: EditAction } | { type: 'gestureStart' } | { type: 'gestureEnd' } | { type: 'gestureCancel' }
  | { type: 'undo' } | { type: 'redo' } | { type: 'load'; project: Project } | { type: 'relink'; mediaId: string; replacement: MediaEntry };
export function initialEditorState(project: Project): EditorState;
export function editorReducer(state: EditorState, action: EditorAction): EditorState;

// sampleProject.ts
/** Project 'My short'. m1 video "talk.mp4" 10 s 1920×1080 with audio (stored 'm1.mp4'); m2 video "clip.mp4" 8 s 1920×1080 (stored 'm2.mp4'); m3 image "card.png" 320×180 (stored 'm3.png').
 *  segments s1 { m1, 2–5 } and s2 { m1, 8–10 }, each with defaultReframe; overlay o1 { mediaId m2, layer 0, start 1, end 3, sourceStart 4,
 *  crop { 0, 0, 1, 1 }, frame ABOVE_HEAD_SLOT, credit 'Channel A', muted true }; text t1 { role 'title', 'BIG NEWS', 0–5, TITLE_CENTER, scale 1, 'banner' }. */
export function sampleProject(): Project;
```

Rules the signatures do not settle:
- **Schema invariants** (zod refinements): at least one segment; each at least `MIN_CLIP_SECONDS` long with `sourceStart >= 0`; segment ids unique; every segment's `mediaId` is a video in `media` and every overlay's `mediaId` is in `media`. Segments may come from any video, in any order, and may repeat or overlap source ranges. Items have `end > start >= 0`; an overlay's `layer` is an integer from 0 to `MAX_OVERLAY_LAYERS - 1`; overlays on the same layer do not overlap in time (overlays on different layers may, and so may texts); every `NormRect` lies inside 0–1 with positive size. A `version` above 1 gives `newer-version`.
- **Timeline:** a boundary time belongs to the later segment. `splitAt` does nothing unless the time is at least `MIN_CLIP_SECONDS` from both edges of its segment. `trimSegment` clamps to `[0, mediaDuration]` and to the minimum length, and to nothing else — other clips do not limit it. `deleteSegment` does nothing when one segment is left. `moveSegment` swaps the clip with its neighbour and does nothing at either end. All results are snapped with `snapToFrame`.
- **Ripple:** `rippleRemove(from, to)` leaves items that end at or before `from`, moves items that start at or after `to` earlier by `to - from`, deletes items wholly inside, and cuts the overlapped part out of the rest (a video overlay whose start is cut advances `sourceStart` by the amount cut). `rippleInsert(at, length)` moves items that start at or after `at` later by `length` and leaves the others alone.
- **`applyEdit`, Video row:** `trim` (with that clip's media duration) that shortens a clip calls `rippleRemove` on the timeline range removed; `trim` that lengthens calls `rippleInsert` at that edge; `delete` of a clip calls `rippleRemove` on its range; `split` does not ripple and both halves keep the reframe. `addClip` inserts at `index` (0 to the clip count), adds `media` to the table if its id is absent, and calls `rippleInsert` at the new clip's start by its length, as a lengthening trim does. `moveClip` reorders and moves no overlay or text. `setReframe` changes that clip only. `removeMedia` deletes every clip (rippling as `delete` does) and every overlay that uses the media and drops it from the table, and changes nothing when no clip would be left. Then `clampItems` to the new duration.
- **`applyEdit`, items:** `split` of an item needs `time` at least `MIN_CLIP_SECONDS` from both ends and makes a copy with `newId` covering `[time, end)` on the same layer (a video overlay's copy advances `sourceStart` by `time - start`). `trimItem` keeps the item inside `[0, duration]` and at least `MIN_CLIP_SECONDS` long; for an overlay it also stops at the edges of its neighbours on the same layer, keeps a video overlay no longer than `media.durationSeconds - sourceStart`, and a start trim moves `sourceStart` by the same amount (never below 0). `moveItem` keeps the length and stops at 0, at the duration and, for overlays, at the neighbours on the same layer. `addOverlay` adds `media` to the table if its id is absent and is ignored if the overlay would overlap another on its layer. `setOverlayLayer` applies `shiftOverlayLayer`: the target is `layer + direction`; outside 0 to `MAX_OVERLAY_LAYERS - 1` nothing happens; if the target layer is free for the overlay's span it moves there; otherwise the overlays on the target layer that overlap it move to its old layer (a swap) if that layer has room for each of them once it has left, and if not, nothing changes. Layers are never renumbered, so an empty layer may lie under a used one.
- **History:** an `edit` that changes the project pushes the old one onto `past` (cap `HISTORY_LIMIT`) and clears `future`. Between `gestureStart` and `gestureEnd` edits replace `present` only; `gestureEnd` pushes the snapshot taken at `gestureStart` once, if the project changed; `gestureCancel` restores that snapshot and pushes nothing; while a gesture is open, `undo`, `redo` and a second `gestureStart` are ignored, and so are `gestureEnd` and `gestureCancel` when none is open. `relink` copies the replacement's `storage`, `durationSeconds`, `codedSize`, `rotation` and `hasAudio` onto that media (keeping its `id` and `name`) in `present` and in every `past` and `future` entry, and is not an undo step.
- **Defaults:** `newProject` makes one clip of the whole video with `defaultReframe` of its display size. `reframeFor('fit')` uses `background: 'blur'`. `reframeFor('stacked')` gives two windows of `zoomCrop(display, 1080 / 960, defaultCrop(display, 1080 / 960), STACK_ZOOM)`, moved to `x 0.04, y 0.12` (top) and `x 0.46, y 0.12` (bottom) and clamped inside. `defaultOverlay` starts at `at`, lasts `min(DEFAULT_OVERLAY_SECONDS, media.durationSeconds || DEFAULT_OVERLAY_SECONDS)` cut short by the timeline's end, and takes `freeLayer` for that span (`null` when there is none), with `sourceStart 0`, crop `defaultCrop(display, 16 / 9)`, frame `ABOVE_HEAD_SLOT` whatever its layer, credit `''`, muted `true`. A title runs the whole timeline at `TITLE_CENTER` with `'banner'`; free text runs `DEFAULT_TEXT_SECONDS` from `at` (cut at the end) at `TEXT_CENTER` with `'tape'`; both `scale 1`. `textRangeFor`: `'three-seconds'` → `playhead` to `playhead + 3` (cut at the end); `'overlay-end'` → `item.start` to the end of the topmost overlay active at `item.start` (the last of `overlaysAt`), or `null` when there is none; `'whole-video'` → `0` to the duration.
- **Text presets** are the four in the mockup's Text sheet. All use `TEXT_FONT_FAMILY` at `TEXT_FONT`, are drawn as typed (never upper-cased), and share `TEXT_PADDING` and `TEXT_RADIUS`. `banner` (label "Banner"): `#05241E` on `#3FD0B4`, `rotationDegrees` −1.5. `tape` ("Tape"): `#16181A` on `#F6F3EA`, −1.5. `outline` ("Outline"): `#FFFFFF`, stroke `#0B0E10` 10 px, no background, 0. `shadow` ("Shadow"): `#FFFFFF`, no background, shadow `rgba(0,0,0,0.8)` blur 31 offset y 8, 0.

- [ ] **Step 1: Write the failing tests** with these assertions (using `sampleProject()` unless stated). Segments are written `{2,5}` for a clip of m1 from 2 s to 5 s with the default reframe, and `{m2: 0,2}` for a clip of another media; ids are named where a test checks them:
  - schema: `parseProject(sampleProject())` is ok. `version: 2` → `{ ok: false, reason: 'newer-version', message: 'This project was made by a newer version of Social Sync.' }`. Overlay `mediaId: 'nope'` → `invalid`, message contains `overlays.0.mediaId`. Segments `[{2,5},{4,6}]` and `[{8,10},{2,5}]` → ok. A segment whose `mediaId` is `m3` (an image) → `invalid`; two segments with the same `id` → `invalid`; no segments → `invalid`. A second overlay on 2–4 with `layer: 0` → `invalid`; with `layer: 1` → ok; with `layer: 4` → `invalid`. A text with `styleId: 'banner-red'` → `invalid`. With `captions: [{ a: 1 }]`, `music: [{ b: 2 }]` and `sourceUrl: 'https://example.com/v'` on m2, `JSON.parse(JSON.stringify(parsed.project))` deep-equals the input. `newProject` with a 10 s 1920×1080 base and `clipId: 'c1'` → `segments` `[{ id: 'c1', mediaId: base.id, sourceStart: 0, sourceEnd: 10, reframe: { mode: 'fill', crop: { x: 0.341796875, y: 0, width: 0.31640625, height: 1 } } }]` and `canvas` `{ width: 1080, height: 1920, fps: 30 }`. `Object.keys(TEXT_STYLES)` → `['banner', 'tape', 'outline', 'shadow']`; `TEXT_STYLES.banner.background` → `'#3FD0B4'`; `TEXT_STYLES.shadow.shadow` → `{ color: 'rgba(0,0,0,0.8)', blur: 31, offsetY: 8 }`.
  - timeline (segments `[{2,5},{8,10}]`, ids `s1`, `s2`): `totalDuration` → `5`; `timelineToSource(_, 4)` → `{ index: 1, mediaId: 'm1', sourceTime: 9 }`; `(_, 3)` → `{ index: 1, mediaId: 'm1', sourceTime: 8 }`; `(_, 5)` → `null`; `segmentStart(_, 1)` → `3`; `splitAt(_, 1, 's9')` → `[{2,3},{3,5},{8,10}]` with ids `['s1', 's9', 's2']` and s9's reframe equal to s1's; `splitAt(_, 3, 's9')` and `splitAt(_, 0.1, 's9')` → unchanged; `trimSegment(_, 0, 'end', 4, 10)` → `[{2,4},{8,10}]`; `trimSegment(_, 1, 'start', 4.5, 10)` → `[{2,5},{4.5,10}]` (the earlier clip does not limit it); `trimSegment(_, 0, 'start', -1, 10)` → `[{0,5},{8,10}]`; `trimSegment(_, 0, 'end', 12, 10)` → `[{2,10},{8,10}]`; `trimSegment(_, 0, 'end', 2.01, 10)` → `[{2,2.2},{8,10}]`; `deleteSegment(_, 0)` → `[{8,10}]`; `deleteSegment([{8,10}], 0)` → unchanged; `insertSegment(_, 1, {m2: 0,2})` → `[{2,5},{m2: 0,2},{8,10}]`, whose `totalDuration` is `7` and whose `timelineToSource(_, 4)` is `{ index: 1, mediaId: 'm2', sourceTime: 1 }`; `moveSegment(_, 1, -1)` → `[{8,10},{2,5}]`; `moveSegment(_, 0, -1)` and `moveSegment(_, 1, 1)` → unchanged; `snapToFrame(1.0101)` → `1`.
  - reframe: `defaultReframe({1080,1920})` → fill with crop `{ x: 0, y: 0, width: 1, height: 1 }` (Review Focus 1). With the 1920×1080 default crop `c`: `moveCrop(c, -1, 0).x` → `0`; `moveCrop(c, 1, 0).x` → `0.68359375`; `zoomCrop({1920,1080}, 9/16, c, 2)` → `{ x: 0.4208984375, y: 0.25, width: 0.158203125, height: 0.5 }` and `zoomOf` of that → `2`; zoom `0.5` gives `c`. `stackRegions()` → `{ top: { x: 0, y: 0, width: 1080, height: 960 }, bottom: { x: 0, y: 960, width: 1080, height: 960 } }`. `reframeFor('stacked', {1920,1080})` → top `{ x: 0.04, y: 0.12, width: 0.50625, height: 0.8 }`, bottom `{ x: 0.46, y: 0.12, width: 0.50625, height: 0.8 }`. `reframeFor('fit', _)` → `{ mode: 'fit', background: 'blur' }`.
  - items: `rippleRemove(sample, 0, 2)` → o1 `{ start: 0, end: 1, sourceStart: 5 }`, t1 `0–3`; `rippleRemove(sample, 1, 3)` → no overlays; `rippleInsert(sample, 2, 1)` → o1 and t1 unchanged; `rippleInsert(sample, 1, 1)` → o1 `2–4`. `freeLayer(sample.overlays, 0, 1)` → `0`; `freeLayer(sample.overlays, 2, 4)` → `1`. `defaultOverlay` for m2 at 3.5 → `start 3.5, end 5, layer 0`, crop `{ 0, 0, 1, 1 }`, frame `{ x: 60, y: 120, width: 960, height: 540 }`; at 0 → `0–5` on `layer 1` (o1 holds layer 0), same frame; with four overlays on layers 0–3 over 1–3, at 2 → `null`; for a 1080×1920 media → crop `{ x: 0, y: 0.341796875, width: 1, height: 0.31640625 }`. With o2 (m3, `layer 1`, on 2–4) added: `overlaysAt(_, 2.5)` → `[o1, o2]`; `shiftOverlayLayer(_, 'o1', 1)` → o1 on layer 1 and o2 on layer 0; `shiftOverlayLayer(_, 'o1', -1)` → `null`; with o3 on layer 0 over 3.5–4.5 as well, `shiftOverlayLayer(_, 'o1', 1)` → `null` (o2 has no room on layer 0). With o1 alone, `shiftOverlayLayer(_, 'o1', 1)` → o1 on layer 1; an overlay on layer 3 moved by `1` → `null`. `packRows([{0,5},{1,3},{3,4},{6,7}])` → `[0, 1, 1, 0]`. `defaultText` title → `0–5`, `'banner'`; free text at 4 → `4–5`, `'tape'`. `textRangeFor('three-seconds', p, t1, 1)` → `{ start: 1, end: 4 }`; `('overlay-end', …)` for an item starting at 1.5 → `{ start: 1.5, end: 3 }`, starting at 4 → `null`; `('whole-video', …)` → `{ start: 0, end: 5 }`. `moveFrame(ABOVE_HEAD_SLOT, -500, 0).x` → `0`; `resizeFrame(ABOVE_HEAD_SLOT, 'se', -480)` → `{ x: 60, y: 120, width: 480, height: 270 }`; `resizeFrame(ABOVE_HEAD_SLOT, 'se', -2000).width` → `120`.
  - editorState, `applyEdit`: `trim 0 end 4` → segments `[{2,4},{8,10}]`, o1 `1–2`, t1 `0–4`. `delete { video, 0 }` → segments `[{8,10}]`, no overlays, t1 `0–2`. `split { video, 0 }` at 1 leaves overlays untouched; at 0.1 returns the same object. `setReframe 1 { mode: 'fit', background: 'blur' }` changes s2's reframe and not s1's, and a `split { video, 1 }` at 4 after it gives two clips that both have it. `addClip` of `{ id: 's3', m2: 0,2 }` at index 0 → segments `[{m2: 0,2},{2,5},{8,10}]`, o1 `3–5`, t1 `2–7`; at index 2 → segments `[{2,5},{8,10},{m2: 0,2}]` with o1 and t1 unchanged; with a media m5 that is not in the table, m5 is added to `media`. `moveClip 1 -1` → segments `[{8,10},{2,5}]` with o1 and t1 unchanged; `moveClip 0 -1` returns the same object. `removeMedia 'm2'` → no overlays and no m2 in `media`; `removeMedia 'm1'` returns the same object; after the `addClip` at index 2, `removeMedia 'm2'` → segments `[{2,5},{8,10}]` and no overlays. `split o1` at 2 with `newId 'o9'` → o1 `{ 1–2, sourceStart 4 }` and o9 `{ 2–3, sourceStart 5, layer 0, credit 'Channel A' }`. `trimItem o1 start 2` → `{ start 2, end 3, sourceStart 5 }`; `trimItem o1 end 9` → `end 5`; `moveItem o1 2.5` → `2.5–4.5`, `sourceStart 4`; `moveItem o1 4` → `3–5`; `moveItem o1 -1` → `0–2`. With a second overlay on 3.5–4.5 on layer 0: `trimItem o1 end 4` → `end 3.5`, `moveItem o1 2` → `1.5–3.5`, and `addOverlay` of one on 2–4 on layer 0 returns the same object while the same overlay on layer 1 is added. With that second overlay on layer 1 instead, `trimItem o1 end 4` → `end 4`. With o2 (layer 1, on 2–4): `setOverlayLayer o1 1` → o1 on layer 1 and o2 on layer 0; `setOverlayLayer o1 -1` returns the same object. `delete t1` → no texts.
  - editorState, reducer: one edit → `past.length 1`; `undo` → `present` is the original object and `future.length 1`; `redo` restores; a new edit clears `future`; `gestureStart`, three `updateOverlay` edits, `gestureEnd` → `past` grows by exactly 1; `gestureStart`, an edit, `gestureCancel` → `present` is the original object and `past` is unchanged; `undo` during a gesture changes nothing; a gesture with no change and a no-op edit add nothing; a `setOverlayLayer` swap is one step, and `undo` puts both overlays back on their layers; 101 edits → `past.length 100`; `relink` of m1 with a replacement stored as `'x.mp4'` and 12 s long changes m1's `storage` and `durationSeconds` in `present` and in every `past` entry, keeps its `name`, and leaves `past.length` unchanged.
- [ ] **Step 2:** `npm test` → fails (modules missing).
- [ ] **Step 3:** Implement the seven modules with TSDoc.
- [ ] **Step 4:** `npm test && npm run lint && npm run typecheck` → pass.
- [ ] **Step 5:** Commit: `feat(project): add the project model, timeline maths and editor state`.

### Task 2: Storage behind one interface, and the storage proof

This is the milestone's main technical risk: a file must be imported, stored, read back by a `<video>` element and by Mediabunny, and still be there after a restart, on all three platforms. What was checked while planning is in "Plan-time findings" at the end; read it first.

**Files:**
- Create: `src-tauri/src/storage/mod.rs`, `projects.rs`, `media.rs`; `src/platform/storage.ts`, `tauriStorage.ts`, `memoryStorage.ts`; `src/engine/mediaSource.ts`, `probe.ts`; `src/features/dev/storageChecks.ts`, `StorageCheckScreen.tsx`; `tests/support/assetSim.ts`; `docs/adr/0006-media-and-project-storage.md`
- Modify: `src-tauri/src/commands.rs`, `lib.rs`, `Cargo.toml` (`tauri` feature `protocol-asset`; `serde_json` as a direct dependency; dev-dependency `tempfile`), `tauri.conf.json`, `vitest.browser.config.ts`, `tsconfig.json` (`include` gains `"tests"`, so the type-checked lint covers `tests/support`), `src/App.tsx` (route `#storage`, footer link "Developer: storage check"), `docs/architecture.md`, `docs/building.md`, `CONTRIBUTING.md`
- Test: Rust unit tests in `projects.rs` and `media.rs`; `src/platform/tauriStorage.test.ts`, `src/engine/probe.test.ts` (node); `src/engine/mediaSource.browser.test.ts`, `src/features/dev/storageChecks.browser.test.ts`

**Interfaces:**
- Consumes: `MediaStorage`, `Size`, `Rotation`; `getAppInfo`, `DESKTOP_PLATFORMS`.
- Produces (Rust, `storage`): plain functions taking the app-data root as `&Path`, so `cargo test` runs them in a temp directory. Layout under the root: `projects/<id>.json`, `posters/<id>.jpg`, `media/<projectId>/<mediaId>.<ext>` (and `.part` while copying), `grants.json`. Ids are 1–64 characters of `[A-Za-z0-9-]`; anything else is `invalid-id`. Errors serialise as `{ code, message }` with `code` one of `not-found`, `invalid-id`, `invalid-json`, `bad-offset`, `not-granted`, `no-space`, `io`.
- Produces (Tauri commands; arguments camelCase from the interface):

| Command | Arguments → result |
|---|---|
| `project_list` | → `[{ id, name, updatedAt, durationSeconds, posterPath \| null, readable }]`; `durationSeconds` is the sum of the lengths in the top-level `segments`; an unparsable file is listed with `readable: false` |
| `project_load` | `id` → the file's JSON text |
| `project_save` | `id`, `json` → writes `<id>.json.tmp`, syncs, renames over the old file; rejects text that is not a JSON object whose `id` equals `id` |
| `project_rename` | `id`, `name` → rewrites only the `name` field, atomically |
| `project_delete` | `id` → removes the JSON file, the poster and `media/<id>/` |
| `project_save_poster` | `id` in header `x-project-id`, raw JPEG body |
| `media_pick` | `accept: 'video' \| 'image' \| 'visual'` → `{ path, name } \| null`. Desktop only. Rust opens the dialog, records the path in `grants.json` and allows it in the asset scope, so a path never originates in the interface. When the environment variable `SOCIAL_SYNC_AUTOMATION_PICKS` holds a `;`-separated list of paths, each call returns the next one without a dialog (used by the Task 14 script; document it in `docs/building.md`). |
| `media_import_begin` | `projectId`, `mediaId`, `fileName` → creates the `.part` file (extension: lower-cased alphanumerics of the name's extension, at most 8, else `bin`) |
| `media_import_append` | headers `x-project-id`, `x-media-id`, `x-offset`; raw body (a JSON byte array on Android, finding 4; accept both `InvokeBody` forms) → new length; `bad-offset` unless the offset equals the current length |
| `media_import_finish`, `media_import_cancel` | `projectId`, `mediaId` → finish renames `.part` away and returns `{ file, sizeBytes }`; cancel removes the `.part` |
| `media_locate` | `projectId`, `storage` → `{ exists, path \| null, sizeBytes }`; a `linked` path must be in `grants.json` (`not-granted` otherwise) and is re-allowed in the asset scope |
| `media_read` | `projectId`, `storage`, `offset`, `length` (at most 4 194 304) → raw bytes (`tauri::ipc::Response`) |
| `media_sweep` | `projectId`, `keep: string[]` → removes stored files not in `keep` and every `.part` |

- Produces (TypeScript):

```ts
// platform/storage.ts
export type MediaTransport = 'url' | 'ipc';
export interface MediaAccess { url: string; sizeBytes: number; transport: MediaTransport; read(offset: number, length: number): Promise<Uint8Array> }
export interface ProjectSummary { id: string; name: string; updatedAt: number; durationSeconds: number; posterUrl: string | null; readable: boolean }
export interface ImportedFile { storage: MediaStorage; name: string }
export interface CopyOptions { onProgress?: (fraction: number) => void; signal?: AbortSignal }
export interface Storage {
  /** `link`: files stay where they are (desktop). `copy`: files are copied into the app (phones). */
  readonly mode: 'link' | 'copy';
  listProjects(): Promise<ProjectSummary[]>;
  loadProject(id: string): Promise<unknown>;
  saveProject(id: string, project: unknown): Promise<void>;
  renameProject(id: string, name: string): Promise<void>;
  deleteProject(id: string): Promise<void>;
  savePoster(id: string, jpeg: Blob): Promise<void>;
  pickMedia(accept: 'video' | 'image' | 'visual'): Promise<ImportedFile | null>; // mode 'link'
  copyMedia(projectId: string, mediaId: string, file: File, options?: CopyOptions): Promise<ImportedFile>; // mode 'copy'
  accessMedia(projectId: string, storage: MediaStorage): Promise<MediaAccess | null>; // null when the file is gone
  sweepMedia(projectId: string, keep: readonly string[]): Promise<void>;
}
export class StorageError extends Error { readonly code: string; constructor(code: string, message: string) }
// tauriStorage.ts
export function chunkBytesFor(platform: string): number; // 1 048 576 on 'android', 4 194 304 elsewhere
export function transportFor(platform: string): MediaTransport; // 'ipc' on 'android', 'url' elsewhere
export function createTauriStorage(platform: string): Storage; // mode 'link' on DESKTOP_PLATFORMS, 'copy' elsewhere
// memoryStorage.ts — for tests. Media URLs come from `urlFor` (object URLs by default); `picks` are what pickMedia returns, in order;
// `files` is keyed by the stored file name or the linked path, and deleting an entry makes that media missing.
export function createMemoryStorage(options?: { mode?: 'link' | 'copy' /* default 'copy' */; urlFor?: (file: File) => string; picks?: File[] }): Storage & { files: Map<string, File> };

// engine/mediaSource.ts
export function openMediaInput(access: MediaAccess): Input; // UrlSource for 'url'; CustomSource over access.read for 'ipc'
export function openBlobInput(blob: Blob): Input;
export function readMediaBlob(access: MediaAccess): Promise<Blob>; // images only; pieces of at most 4 194 304 bytes
// engine/probe.ts
export interface MediaProbe { kind: 'video' | 'image'; durationSeconds: number; codedSize: Size; rotation: Rotation; hasAudio: boolean;
  videoCodec: string | null; audioCodec: string | null; videoDecodable: boolean; audioDecodable: boolean; hdr: boolean }
export function probeVideo(input: Input): Promise<MediaProbe>; // throws the same readable errors as proofExport's openInput
export function probeImage(blob: Blob): Promise<MediaProbe>;
export function loadImageLayer(blob: Blob, maxSide?: number): Promise<ImageBitmap>; // default 2160; scales down, never up
export type ImportWarning = 'hdr' | 'no-audio' | 'audio-undecodable';
export type ImportVerdict = { ok: true; warnings: ImportWarning[] } | { ok: false; reason: 'no-video-track' | 'undecodable-video'; message: string };
export function checkImportable(probe: MediaProbe, role: 'base' | 'overlay'): ImportVerdict;
export const IMPORT_WARNING_TEXT: Readonly<Record<ImportWarning, string>>;

// features/dev/storageChecks.ts
export const STORAGE_CHECK_PROJECT_ID = 'storage-check'; // reserved; the projects home never lists it
export type CheckId = 'range-head' | 'range-tail' | 'video-element' | 'mediabunny-url' | 'mediabunny-ipc';
export interface CheckResult { id: CheckId; ok: boolean; detail: string }
export function runStorageChecks(access: MediaAccess): AsyncGenerator<CheckResult>;
export function StorageCheckScreen(): JSX.Element;
```

- [ ] **Step 1: Write the failing Rust tests** (each in a `tempfile::tempdir()`):
  - `save_then_load_round_trips`: save `p1` as `{"id":"p1","name":"A"}`, load returns the same text, and no `.tmp` file is left.
  - `save_keeps_the_old_file_when_the_new_text_is_invalid`: a second save of `{` fails with `invalid-json` and load still returns the first text.
  - `list_reports_unreadable_files_without_failing`: with a good `p1.json` (top-level `segments` running 2–5 and 8–10) and a `bad.json` containing `xx`, list has two entries: `p1` `readable: true, name: "A", duration_seconds: 5.0`, `bad` `readable: false`.
  - `rejects_ids_that_escape_the_directory`: load of `../x` → `invalid-id`.
  - `rename_changes_only_the_name`: after rename to `B`, the parsed file has `name: "B"` and its other fields unchanged.
  - `import_appends_chunks_in_order`: begin (`m1`, `Clip.MP4`); append at 0 of `[1,2,3]` → 3; append at 3 of `[4,5]` → 5; append at 3 again → `bad-offset`; finish → `{ file: "m1.mp4", size_bytes: 5 }`, contents `[1,2,3,4,5]`, no `.part`.
  - `locate_reports_a_deleted_file_as_missing` (Review Focus 5): finish an import, delete the file, locate → `exists: false`, no error. A `linked` path absent from the grants → `not-granted`; after `grant`, `exists: true` with its size.
  - `read_range_returns_the_requested_bytes`: a file of bytes 0–255; read at 250 for 10 → the six bytes 250–255.
  - `delete_removes_the_project_its_media_and_its_poster`; `sweep_removes_unreferenced_files_and_parts` (keep `["m1.mp4"]` with `m1.mp4`, `m2.mp4`, `m3.mov.part` present → only `m1.mp4` remains).
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml` → fails. Implement `storage` and the commands; register every command in `lib.rs`; map an out-of-space write error to `no-space` with the message `Not enough free space to copy this file.` Run again → passes.
- [ ] **Step 3: Configure the asset protocol.** In `tauri.conf.json` set `app.security.assetProtocol` to `{ "enable": true, "scope": ["$APPDATA/media/**/*", "$APPDATA/posters/*"] }` and the CSP to exactly: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: asset: http://asset.localhost; media-src 'self' blob: asset: http://asset.localhost; connect-src 'self' ipc: http://ipc.localhost asset: http://asset.localhost`. Media URLs come from `convertFileSrc(path)` in `@tauri-apps/api/core`.
- [ ] **Step 4: Write the failing node tests.**
  - `tauriStorage.test.ts` (`invoke` mocked), Review Focus 3: `copyMedia` with a 9 437 184-byte `File` subclass whose `arrayBuffer()` and `bytes()` throw (its `slice()` works) on platform `ios` → `media_import_append` is invoked 3 times with `x-offset` `'0'`, `'4194304'`, `'8388608'`, then `media_import_finish`; the last `onProgress` value is `1`. Aborting the signal after the first chunk → `media_import_cancel` is invoked and the promise rejects with a `DOMException` named `AbortError`. `chunkBytesFor('android')` → `1048576`. `accessMedia` returns `null` when `media_locate` reports `exists: false`, and `transport` `'ipc'` on `android`. `listProjects` turns `posterPath` into a `posterUrl` through `convertFileSrc`. A rejected `invoke` with `{ code: 'no-space', message }` becomes a `StorageError` with that code and message.
  - `probe.test.ts`, Review Focus 2: with a probe `{ kind: 'video', videoCodec: 'hevc', videoDecodable: false, … }`, `checkImportable(p, 'base')` → `{ ok: false, reason: 'undecodable-video', message: "This device cannot decode the video's hevc codec. Convert it to H.264 (MP4) and try again." }`; `videoCodec: null` → `no-video-track`; decodable with `hdr: true` → `{ ok: true, warnings: ['hdr'] }`; base with `hasAudio: false` → warnings `['no-audio']`, the same probe as `'overlay'` → `[]`; `hasAudio: true, audioDecodable: false` as base → `['audio-undecodable']`; an image probe → `{ ok: true, warnings: [] }`. `IMPORT_WARNING_TEXT.hdr` → `'This is an HDR video. Its colours may look flatter here than in your gallery.'`; `'no-audio'` → `'This video has no sound.'`; `'audio-undecodable'` → `"This device cannot read this video's sound. The export will be silent."`
- [ ] **Step 5:** Write `tests/support/assetSim.ts`: a Vite plugin (added to `vitest.browser.config.ts`) serving `/asset-sim/<fixture>` from `tests/fixtures` the way Tauri 2.13's asset protocol does — a request with `Range` gets `206` with `Content-Range` and at most 4096 bytes (so the small fixtures need several requests), an unsatisfiable range gets `416` with `Content-Range: bytes */<size>`, a request without `Range` gets `200`, a missing fixture gets `404` — and `/asset-sim/__log`, which returns and clears a JSON list of `{ path, range }` for every request served. Add `launchOptions.args: ['--autoplay-policy=no-user-gesture-required']` to the browser config.
- [ ] **Step 6: Write the failing browser tests.**
  - `mediaSource.browser.test.ts`: `probeVideo(openMediaInput(urlAccess('landscape.mp4')))` → duration within `1 ± 0.05`, `codedSize` `{ 320, 180 }`, `rotation` `0`, `hasAudio` `true`, `videoDecodable` `true`; afterwards every `__log` entry has a non-null `range`. The same file through an `'ipc'` access whose `read` fetches byte ranges gives an equal probe. `rotated.mp4` → `rotation` `90`, `hasAudio` `false`. `probeImage` of `card.png` → `kind 'image'`, `codedSize` `{ 320, 180 }`, `durationSeconds` `0`. `loadImageLayer(card, 160)` → width `160`, height `90`.
  - `storageChecks.browser.test.ts`: `runStorageChecks` over the `landscape.mp4` access yields the five ids in order, all `ok: true`; with a URL that returns 404, `range-head` is `ok: false` with a `detail` containing `404`, and the generator still yields all five.
- [ ] **Step 7:** Implement the TypeScript modules. The five checks: `range-head` fetches `bytes=0-15` and expects `206` and a `Content-Range` ending in `/<sizeBytes>`; `range-tail` fetches the last 16 bytes and expects 16 back; `video-element` loads the URL in a muted, `playsInline` `<video>`, waits at most 8 s each for `loadedmetadata` and for `seeked` after seeking to 80 %, and reports duration and size; `mediabunny-url` and `mediabunny-ipc` probe the file and decode one frame at 80 % through each transport. `StorageCheckScreen` imports a chosen file under `STORAGE_CHECK_PROJECT_ID` (through `pickMedia` or a file input and `copyMedia`, by `storage.mode`), saves `{ id, name: 'Storage check', storage }` with `saveProject`, shows the copy speed in MB/s, runs the checks, and lists each as pass or fail with its detail in one selectable text block. "Check again" loads that record with `loadProject` and reruns the checks without importing — that is the restart test.
- [ ] **Step 8:** Full check and browser check → pass.
- [ ] **Step 9:** `npm run tauri build`; open the storage check in the built app with a real recording over 1 GB; all five pass; close the app, reopen, "Check again" → all five pass. Record both results.
- [ ] **Step 10:** Write `docs/adr/0006-media-and-project-storage.md` (context; decision: one `Storage` interface, link in place on desktop, copy on phones, asset protocol by URL with the IPC transport as fallback, grants registry; consequences; findings 1–4 below; the Windows evidence from Step 9; "iOS: to be recorded after Task 4"; "Android: not proven on real hardware"). Update `docs/architecture.md` with a "Storage" section and the new `src-tauri/src/storage/` entry, and add a line on `tests/support/` to `CONTRIBUTING.md`.
- [ ] **Step 11:** Commit: `feat(storage): add project and media storage with a storage check screen`.

### Task 3: Scene description, painter and preview player

**Files:**
- Create: `src/engine/scene.ts`, `paint.ts`, `textLayout.ts`, `previewSync.ts`, `previewPlayer.ts`; `docs/adr/0007-one-scene-for-preview-and-export.md`
- Modify: `scripts/make-fixtures.mjs` (add `long.mp4`: 30 s, 320×180, 30 fps, red for 0–10 s, lime for 10–20 s, blue for 20–30 s, with a 440 Hz mono AAC tone at 44 100 Hz (unlike `landscape.mp4`'s 48 kHz stereo, so that exports mix sound formats); the script's single size limit becomes a per-file one, 200 kB for this file), `docs/architecture.md`
- Test: `src/engine/scene.test.ts`, `textLayout.test.ts`, `previewSync.test.ts` (node); `src/engine/paint.browser.test.ts`, `previewPlayer.browser.test.ts`

**Interfaces:**
- Consumes: Task 1's model and `sampleProject`; `TEXT_STYLES`, `TEXT_FONT_FAMILY`, `UI_FONT_FAMILY`, `TEXT_FONT`, `TEXT_PADDING`, `TEXT_RADIUS`; `stackRegions`, `defaultCrop`; `containRect`, `CANVAS`, `OVERLAY_RADIUS`, `TEXT_MAX_WIDTH`.
- Produces:

```ts
// scene.ts (pure)
export type MediaOp = { kind: 'media'; key: string; role: 'base' | 'overlay'; mediaId: string; sourceTime: number; src: NormRect; dst: Rect; blur: boolean; radius: number }; // key: the segment id or the overlay id — one decode stream per key
export type TextOp = { kind: 'text'; itemId: string; text: string; styleId: TextStyleId; center: { x: number; y: number }; scale: number };
export type DrawOp = { kind: 'fill'; rect: Rect; color: string } | MediaOp | { kind: 'credit'; text: string; frame: Rect } | TextOp;
export function buildScene(project: Project, time: number): DrawOp[];
// textLayout.ts (pure)
export function wrapText(text: string, maxWidth: number, measure: (line: string) => number): string[];
export function textBox(lines: readonly string[], font: { size: number; lineHeight: number }, padding: { x: number; y: number },
  center: { x: number; y: number }, measure: (line: string) => number): Rect; // the unrotated box: the lines plus padding, centred on `center`
// paint.ts
export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export interface FrameProvider { frame(op: MediaOp): CanvasImageSource | null } // null: not available; a placeholder is painted
export function drawScene(ctx: Context2D, ops: readonly DrawOp[], frames: FrameProvider): void;
export function textOpBox(ctx: Context2D, op: TextOp): Rect; // wrapText + textBox with the font drawScene uses; unrotated
// previewSync.ts (pure)
export const SYNC_TOLERANCE_SECONDS = 0.12; export const PREROLL_SECONDS = 2;
export interface PlaybackTarget { key: string; mediaId: string; sourceTime: number; audible: boolean } // key: 'base:' + mediaId for the Video row, the overlay id for an overlay
export function playbackTargets(project: Project, time: number): { active: PlaybackTarget[]; upcoming: PlaybackTarget[] }; // video media only
// previewPlayer.ts
export type PreviewSource = { kind: 'video'; url: string } | { kind: 'image'; image: CanvasImageSource };
export interface PreviewSnapshot { time: number; duration: number; playing: boolean; waiting: boolean }
export interface PreviewPlayer {
  attach(canvas: HTMLCanvasElement): void; setProject(project: Project): void;
  setSources(sources: ReadonlyMap<string, PreviewSource>): void; // keyed by media id; a missing media has no entry
  play(): Promise<void>; pause(): void; seek(time: number): void;
  getSnapshot(): PreviewSnapshot; subscribe(listener: () => void): () => void; dispose(): void }
export function createPreviewPlayer(): PreviewPlayer;
```

What the signatures do not settle:
- **Scene order:** a black `fill` of the canvas; the Video-row clip active at `time`, drawn by its own reframe with `key` its segment id and `role: 'base'` (`fill`: one media op, `src` the crop, `dst` the canvas. `fit`: for `'blur'` a `blur: true` op with `src` `defaultCrop(display, 9/16)` over the canvas, for `'dark'` a `#0B0E10` fill of the canvas; then an op with `src` the whole frame and `dst` `containRect(display, { x: 0, y: 0, ...CANVAS })`. `stacked`: `top` into the top region, then `bottom` into the bottom region, or a `blur: true` op with `src` `defaultCrop(display, 1080 / 960)` when `bottom` is `null`), `display` being that clip's media; then the overlays active at `time` (`start <= time < end`), lowest layer first, each as a media op with `role: 'overlay'` and `radius` `OVERLAY_RADIUS` (`sourceTime` `sourceStart + time - start` for video, `0` for an image) followed at once by its `credit` op with text `'src: ' + credit.trim()` (as the mockup shows it) when the credit is not empty; then each active text item in array order, above every overlay. Base ops have `radius 0`. A time at or past the end shows the last frame (`duration - 1/FPS`).
- **Painter:** a media op's `src` is multiplied by the image's intrinsic size (`videoWidth`/`videoHeight`, `naturalWidth`/`naturalHeight`, `displayWidth`/`displayHeight` or `width`/`height`); a non-zero `radius` clips to a rounded rectangle. `blur: true` must not use `ctx.filter` (WebKit does not ship it): draw the region into a scratch canvas at 1/8 of the destination size, then into one at 1/32, draw that back over `dst` with `imageSmoothingQuality = 'high'`, then cover `dst` with `rgba(0,0,0,0.3)`. A `null` frame paints `#2A2A2E` over `dst` with the centred label `Missing media` (Review Focus 5). Text: the font is `TEXT_FONT.weight`, `TEXT_FONT.size × scale` px, `TEXT_FONT_FAMILY`; the text is drawn as typed; wrap with `wrapText` to `TEXT_MAX_WIDTH`; rotate the context about `center` by the style's `rotationDegrees`; draw the background box from `textBox` (padding `TEXT_PADDING × scale`, corners `TEXT_RADIUS × scale`) when the style has one, then the shadow, the stroke and the fill, centred. Only the painting is rotated: `textBox` and `textOpBox` stay unrotated, and hit-testing uses them as they are. Credit: `600 28px` in `UI_FONT_FAMILY`, white on `rgba(0,0,0,0.55)`, padding 17×10, radius 12, its box's left edge at `frame.x + 0.026 × frame.width` and its bottom edge at `frame.y + 0.87 × frame.height` (the mockup's `.credit`, clear of a title on the slot's lower edge), cut with `…` to fit the frame's width minus `0.052 × frame.width`.
- **Player:** one `<video>` (`playsInline`, `preload="auto"`, no `crossOrigin` attribute) per playback target key — so one per Video-row media that is playing or about to, shared by all clips of that media, and one per video overlay — created when a target comes within `PREROLL_SECONDS` and released (`removeAttribute('src')`, `load()`) when it is neither active nor upcoming. `playbackTargets`: `active` holds the current clip's target (`audible: true`) and every active video overlay; `upcoming` holds video overlays starting within `PREROLL_SECONDS` and the next clip when it starts within `PREROLL_SECONDS` and comes from a different media than the current one, sought to its start so that a cut between two files does not stall (clips of one media share an element, which seeks at the cut). Each element's `muted` is `!audible`, so sound comes from the active clip only. The preview clock advances from `performance.now()` while playing and holds while the active clip's element is seeking or has `readyState < 3` (`waiting: true`). On each animation frame: compute `playbackTargets`; for each active element, set `currentTime` when it differs from its target by more than `SYNC_TOLERANCE_SECONDS` or the player is paused, and play or pause it to match; paint with `drawScene` unless the clip's frame is not ready, in which case the last painting stays. The frame provider gives a base op its media's element and an overlay op its own. Reaching the end pauses with `time === duration`; `play()` at the end starts again from 0. `play()` calls the active clip element's `play()` synchronously inside the caller's tap. Elements that start later (the next file, overlays) start outside any tap; that works because wry creates the iOS web view with `mediaTypesRequiringUserActionForPlayback` set to none (finding 13). If such a `play()` is rejected all the same, the player pauses instead of running on without that picture or sound.

- [ ] **Step 1: Write the failing node tests.**
  - scene (`sampleProject()`): `buildScene(p, 0.5)` → `[fill, base, text]` where base is `{ kind: 'media', key: 's1', role: 'base', mediaId: 'm1', sourceTime: 2.5, src: { x: 0.341796875, y: 0, width: 0.31640625, height: 1 }, dst: { x: 0, y: 0, width: 1080, height: 1920 }, blur: false, radius: 0 }` and text is `{ kind: 'text', itemId: 't1', text: 'BIG NEWS', styleId: 'banner', center: { x: 540, y: 660 }, scale: 1 }`; a title typed as `Big news` keeps `text: 'Big news'`. `buildScene(p, 2)` → kinds `['fill','media','media','credit','text']`, the second media op `{ key: 'o1', role: 'overlay', mediaId: 'm2', sourceTime: 5, src: { 0, 0, 1, 1 }, dst: ABOVE_HEAD_SLOT, radius: 46 }`, credit `{ text: 'src: Channel A', frame: ABOVE_HEAD_SLOT }`. `buildScene(p, 4)` → base `key` `'s2'`, `sourceTime` `9`, no overlay. With s1's reframe `{ mode: 'fit', background: 'blur' }` at 0.5 → base ops `[{ blur: true, dst: canvas }, { blur: false, src: { 0,0,1,1 }, dst: { x: 0, y: 656.25, width: 1080, height: 607.5 } }]`, both with key `'s1'`, while at 4 the base is still s2's single fill op; with `'dark'` → kinds `['fill','fill','media','text']`, the second fill `#0B0E10`. With s1's reframe `reframeFor('stacked', …)` → dst rects `{ 0,0,1080,960 }` then `{ 0,960,1080,960 }`; with `bottom: null` the second is `blur: true`. With a clip `{ id: 's3', m2: 0,2 }` appended, `buildScene(p, 6)` → base `{ key: 's3', mediaId: 'm2', sourceTime: 1 }`. With o2 (image m3, `layer 1`, on 2–4, frame `{ x: 540, y: 120, width: 480, height: 270 }`, no credit) → at 2.5 kinds `['fill','media','media','credit','media','text']` with media keys `['s1','o1','o2']` and o2's `sourceTime` `0`; with the two layers exchanged the keys are `['s1','o2','o1']`. `buildScene(p, 99)` equals `buildScene(p, 5 - 1/30)`.
  - textLayout (measure = 10 px per character): `wrapText('one two three', 70, m)` → `['one two', 'three']`; `wrapText('a\nb', 500, m)` → `['a', 'b']`; `wrapText('supercalifragilistic', 50, m)` → one line, unbroken; `textBox(['one two','three'], { size: 50, lineHeight: 1.2 }, { x: 20, y: 10 }, { x: 540, y: 660 }, m)` → `{ x: 485, y: 590, width: 110, height: 140 }`.
  - previewSync (`sampleProject()`): at 0.5 → `active` `[{ key: 'base:m1', mediaId: 'm1', sourceTime: 2.5, audible: true }]`, `upcoming` `[{ key: 'o1', mediaId: 'm2', sourceTime: 4, audible: false }]`; at 2 → `active` also contains `{ key: 'o1', mediaId: 'm2', sourceTime: 5, audible: false }`; at 2.9 → `upcoming` is empty (the next clip is from the same media); at 4 → `active` is the base alone at `9`, `upcoming` empty; an image overlay never appears. With a clip `{ id: 's3', m2: 0,2 }` appended: at 4 → `upcoming` `[{ key: 'base:m2', mediaId: 'm2', sourceTime: 0, audible: false }]`, and at 5.5 → `active` `[{ key: 'base:m2', mediaId: 'm2', sourceTime: 0.5, audible: true }]`. With a video overlay o2 (m2, `layer 1`, on 2–4, `sourceStart 0`): at 2.5 → `active` has three targets, keys `['base:m1', 'o1', 'o2']`.
- [ ] **Step 2:** `npm test` → fails. Implement `scene.ts`, `textLayout.ts`, `previewSync.ts`. `npm test` → passes.
- [ ] **Step 3:** Run `node scripts/make-fixtures.mjs`; commit only `long.mp4` (the run rewrites the other fixtures; leave them as committed).
- [ ] **Step 4: Write the failing browser tests** (videos loaded from `/asset-sim/…`, pixels read from a 1080×1920 canvas, "red" meaning r > 180 and g, b < 90, and likewise for green and blue; `bands.mp4` is red in its left quarter, green in its middle half and blue in its right quarter):
  - paint, with a `<video>` of `bands.mp4` sought to 0.5 s as the provider: *fill* → (540, 960) and (20, 960) are green; after `moveCrop(crop, -1, 0)` → (100, 960) red and (1000, 960) green. *fit, blur* → (100, 960) red, (540, 960) green, (1000, 960) blue, and (540, 100) has g greater than r and b, and g below 210 (blurred, darkened background). *fit, dark* → (540, 100) is `#0B0E10` within 6 per channel. *stacked* (`reframeFor`) → (100, 480) red, (800, 480) green, (100, 1440) green, (1000, 1440) blue; with `bottom: null` → (540, 1440) has g greater than r and b. *placeholder*: a provider returning `null` → (540, 960) is `#2A2A2E` within 6 per channel and nothing throws. *overlay corners*: `card.png` as an overlay on `ABOVE_HEAD_SLOT` over the green fill → (62, 122) is green (outside the rounded corner) and (674, 300) is not. *layers*: over a red `fill` of the canvas, `bands.mp4` in `ABOVE_HEAD_SLOT` then `card.png` in `{ x: 540, y: 120, width: 480, height: 270 }` → (400, 500) is green and (900, 250) is not blue; with the two ops in the other order (900, 250) is blue. *title*: a `'banner'` text `BIG NEWS` at `TITLE_CENTER` → the pixel 8 px inside the left edge of `textOpBox(…)`, at mid-height, is `#3FD0B4` within 14 per channel; the same text as `'outline'` has a pixel with r, g, b all above 230 and one with all below 40 inside the box. *credit*: with a credit op on `ABOVE_HEAD_SLOT` → some pixel in `{ x: 85, y: 542, width: 120, height: 48 }` has r, g, b all above 230, and none has without the op.
  - player: *paints after a seek* — `bands.mp4`, `seek(0.5)`, wait until `waiting` is false → (540, 960) green. *plays and stops* — `play()`, after 500 ms `time` is between 0.3 and 0.7 and `playing` true; `pause()`, 200 ms later `time` has not changed. *crosses a cut* — `long.mp4` with segments `[{1,2},{22,23}]`: `seek(0.9)`, `play()`, wait until `time >= 1.2` → (540, 960) blue. *ends* — wait for the end → `playing` false and `time === 2`. *crosses to another file* — clips `long.mp4` `{1,2}` then `bands.mp4` `{0,1}`: `seek(0.9)`, `play()` → `time` reaches 1.2 within 2 s, and (540, 960) is then green. *upright*, Review Focus 1 — `rotated.mp4` as base (1 s, default reframe from `displaySize`) → (540, 200) red and (540, 1700) blue. *missing source* — `setSources(new Map())` then `seek(0.5)` → the placeholder colour at (540, 960), no rejection.
- [ ] **Step 5:** `npm run test:export` → fails. Implement `paint.ts` and `previewPlayer.ts`. Run again → passes.
- [ ] **Step 6:** Write `docs/adr/0007-one-scene-for-preview-and-export.md` (context: preview and export must match; decision: `buildScene` + `drawScene`, two frame providers, normalised source rectangles, no `ctx.filter`, system fonts so a device's preview and export agree; consequences: the preview is time-approximate within `SYNC_TOLERANCE_SECONDS`, the export is frame-exact, and text may wrap differently on different devices). Add a "Rendering" section to `docs/architecture.md`.
- [ ] **Step 7:** Full check and browser check → pass. Commit: `feat(engine): add the scene description, painter and preview player`.

### Task 4: Interface foundation — tokens, projects home, import, editor shell with live preview

**Files:**
- Create: `src/styles/tokens.css`, `base.css`; `src/platform/errorLog.ts`; `src/engine/grabFrame.ts`, `poster.ts`; `src/features/common/format.ts`, `Icon.tsx`; `src/features/home/ProjectsHome.tsx`; `src/features/editor/EditorScreen.tsx`, `PreviewCanvas.tsx`, `Transport.tsx`, `Timeline.tsx`, `Lane.tsx`, `ToolBar.tsx`, `Sheet.tsx`, `Toast.tsx`, `sheets.ts`, `useEditor.ts`, `useAutosave.ts`, `mediaSession.ts`, `importFlow.ts`, `chooseFile.ts`, `clipActions.ts`, `EditorContext.ts`; `src/features/dev/DiagnosticsScreen.tsx`; one `.css` file beside each component
- Modify: `src/App.tsx`, `src/main.tsx`, `src-tauri/tauri.conf.json` (window `width: 1280, height: 800, minWidth: 380, minHeight: 600`), `docs/architecture.md`
- Test: `src/features/common/format.test.ts`, `src/features/home/ProjectsHome.test.tsx`, `src/features/editor/EditorScreen.test.tsx`, `importFlow.test.ts`, `clipActions.test.ts`, `useAutosave.test.tsx`, `mediaSession.test.ts`, `src/platform/errorLog.test.ts`; `src/engine/poster.browser.test.ts`

**Interfaces:**
- Consumes: `Storage`, `createTauriStorage`, `createMemoryStorage`, `MediaAccess`; `probeVideo`, `probeImage`, `checkImportable`, `IMPORT_WARNING_TEXT`, `openBlobInput`, `openMediaInput`, `readMediaBlob`, `loadImageLayer`; `createPreviewPlayer`, `PreviewSource`, `PreviewSnapshot`; `editorReducer`, `initialEditorState`, `EditorAction`, `ClipRef`; `newProject`, `parseProject`, `newId`; `buildScene`, `drawScene`; `packRows`; `STORAGE_CHECK_PROJECT_ID`.
- Produces:

```ts
// platform/errorLog.ts — a ring of the last 50 errors, fed by window 'error' and 'unhandledrejection' from main.tsx
export interface LoggedError { at: number; message: string }
export function recordError(message: string): void; export function getErrors(): readonly LoggedError[]; export function subscribeErrors(listener: () => void): () => void;
// engine/grabFrame.ts and poster.ts
export function grabFrame(access: MediaAccess, kind: 'video' | 'image', time: number, maxWidth: number): Promise<ImageBitmap>; // upright, through Mediabunny or loadImageLayer, so it is never origin-tainted
export function renderPoster(project: Project, access: ReadonlyMap<string, MediaAccess>): Promise<Blob>; // 270×480 JPEG of the scene at time 0
// features/common/format.ts
export function formatTime(seconds: number): string;      // 7.4 → '0:07.4'
export function formatDuration(seconds: number): string;  // 38 → '0:38'
export function editedLabel(updatedAt: number, now: number): string;
export function pxPerSecond(availableWidth: number, duration: number): number; // max(24, availableWidth / duration), as in the mockup
// features/editor/importFlow.ts
export type ImportOutcome = { ok: true; media: MediaEntry; warnings: ImportWarning[] } | { ok: false; message: string } | { ok: 'cancelled' };
export function importMedia(args: { storage: Storage; projectId: string; role: 'base' | 'overlay'; accept: 'video' | 'image' | 'visual';
  file?: File; onProgress?: (fraction: number) => void; signal?: AbortSignal }): Promise<ImportOutcome>;
// features/editor/chooseFile.ts
export function chooseFile(accept: 'video' | 'image' | 'visual'): Promise<File | null>; // a hidden <input type="file">; resolves null on cancel
// features/editor/mediaSession.ts
export type MediaStatus = { state: 'ready'; access: MediaAccess; source: PreviewSource } | { state: 'missing' };
export function resolveMedia(storage: Storage, projectId: string, media: readonly MediaEntry[]): Promise<Map<string, MediaStatus>>;
// features/editor/useAutosave.ts
export const AUTOSAVE_DELAY_MS = 800;
export type SaveState = 'saved' | 'saving' | 'error';
export function useAutosave(project: Project, storage: Storage): SaveState;
// features/editor/useEditor.ts and EditorContext.ts
export type SheetId = 'reframe' | 'overlay' | 'text' | 'clip' | 'export';
export interface EditorHandle { project: Project; dispatch(action: EditorAction): void; canUndo: boolean; canRedo: boolean;
  media: ReadonlyMap<string, MediaStatus>; refreshMedia(): Promise<void>; player: PreviewPlayer; preview: PreviewSnapshot;
  selection: ClipRef | null; select(ref: ClipRef | null): void; sheet: SheetId | null; openSheet(sheet: SheetId | null): void;
  toast(message: string, undoable?: boolean): void; saveState: SaveState; storage: Storage; platform: string }
export function useEditor(projectId: string, storage: Storage): { status: 'loading' } | { status: 'failed'; message: string } | ({ status: 'ready' } & EditorHandle);
export function useEditorContext(): EditorHandle;
// features/editor/sheets.ts and Sheet.tsx
export const SHEETS: Partial<Record<SheetId, ComponentType>>; // empty in this task; a tool or top-bar button whose sheet is absent is disabled
export function Sheet(props: { title: string; half?: boolean; footer?: ReactNode; onClose(): void; children: ReactNode }): JSX.Element; // the mockup's .sheet: bottom sheet on a phone, inspector from 900 px; its close button and Escape call onClose (an editor sheet that holds a gesture dispatches gestureCancel there, then openSheet(null))
// features/editor/Lane.tsx — one timeline row; trimming and moving are wired in Task 5
export interface LaneClip { ref: ClipRef; start: number; end: number; label: string; subRow: number } // subRow: 0, except for text clips that overlap in time (packRows)
// features/editor/clipActions.ts (pure) — the one place clip labels and row names come from
export function clipRange(project: Project, ref: ClipRef): { start: number; end: number; label: string; row: string } | null; // row: 'Video', 'Overlay 1', … or 'Text'
```

Flow rules:
- **Routes** in `App.tsx`: `#/` projects home; `#/project/<id>` editor; `#proof`, `#storage`, `#diagnostics` developer screens, reached from three small "Developer" links at the foot of the projects home (the mockup has no settings screen).
- **Projects home** (the mockup's `#v-home`): "New short" with its subtitle; "Projects" heading with a sort button that switches between "Last edited" and "Name"; each project shows its poster, name, `formatDuration` and `editedLabel`, and a "More" button offering Rename and Delete in a `Sheet` (kept visible on desktop too, where the mockup offers no other way to rename or delete). With no projects: the mockup's "Make your first short" block, whose two buttons both start a new short. `editedLabel`: under a minute "edited just now"; under an hour "edited N minutes ago"; later the same calendar day "edited N hours ago"; the previous calendar day "edited yesterday"; within the six days before that the weekday; otherwise day and month (singular "1 minute", "1 hour"; English names, day before month, local time — the tests fix `TZ`).
- **`importMedia`:** a file is an image when its MIME type starts with `image/` (copy mode) or its extension is `png`, `jpg`, `jpeg` or `webp` (link mode); anything else is probed as video. In `copy` mode, probe the `File` through `openBlobInput` first, apply `checkImportable`, and only then `copyMedia`; in `link` mode, `pickMedia`, then `accessMedia` and probe through `openMediaInput`. A refusal returns its message; a thrown probe error returns its message; an `AbortError` returns `'cancelled'`. The media id is `newId()`.
- **New short:** in `copy` mode call `chooseFile` directly in the tap handler (iOS opens a file picker only from a user gesture) and pass the file to `importMedia`; in `link` mode call `importMedia` with no file, which opens the dialog through `pickMedia`. Every later import ("Add video", an overlay's file, "Locate") chooses its file the same way. Create the project id first, import the video with role `'base'` while showing "Copying your video" with a progress bar and Cancel (the pattern of the mockup's `.gen` row), then `newProject` (named after the file without its extension, `clipId` from `newId()`), `saveProject`, `renderPoster` + `savePoster` (a poster failure is recorded with `recordError` and ignored), then open the editor. The poster is rendered again when the editor is left.
- **Editor** (the mockup's `#v-ed`): the top bar with "Back to projects", the project name, the save state ("Saved on this device", "Saving…", "Couldn't save your changes"), "Undo", "Redo" and "Export"; the preview canvas named "Preview, 1080 by 1920"; transport with "Play"/"Pause", `formatTime(time) / formatTime(duration)` and the selected clip's "Row: label"; the timeline with a ruler (a tick each second, a labelled one every 5 s), clips drawn at `pxPerSecond`, and a playhead that stays in view while playing; the tool bar (the rail from 900 px) with exactly "Split", "Delete", "Reframe", "Overlay", "Text". Timeline rows, top to bottom: "Video"; one row per overlay layer from the highest in use down to layer 0, named by layer + 1 ("Overlay 2", "Overlay 1"; "Overlay 1" is always there, and an unused layer under a used one keeps its empty row), each in the mockup's Overlays row style; "Text", which gains a sub-row for each level of `packRows` when text clips overlap in time. No Captions, Music or Volume tool and no Captions or Music row is rendered, not even disabled. Video clips are labelled "Take 1", "Take 2", … by position; a clip's accessible name is `<Row>: <label>, <formatTime(start)> to <formatTime(end)>`. Opening a sheet pauses playback; pressing an open tool again closes it, and pressing another tool or "Export" while a sheet is open first closes the open sheet exactly as its close button does (a held gesture is cancelled), then opens the new one.
- **`useEditor`:** load and `parseProject`; drop media entries that no clip and no overlay uses (not an undo step), then `sweepMedia` with the stored files of the entries that remain; `resolveMedia`, and again for any media id in `project.media` that has no entry in the map yet (media just added by "Add video" or an overlay), so that `media`, the preview and `SourceFrame` have it at once; create the player and keep `setProject` and `setSources` in step; a failed parse gives `status: 'failed'` with the parse message.
- **`useAutosave`:** saves `{ ...project, updatedAt: Date.now() }` `AUTOSAVE_DELAY_MS` after the last change, and at once when the document becomes hidden or on `pagehide`; a failed save gives `'error'` and is retried on the next change.

- [ ] **Step 1:** Read `docs/design/mockups/editor.html` in full. Copy its `:root` custom properties unchanged into `src/styles/tokens.css` (with a comment naming the mockup as their source), its icon symbols into `Icon.tsx`, and port the CSS of the parts built in this task, keeping its class structure and its `@container app (min-width: 900px)` rules. Check that `TEXT_FONT_FAMILY` and `UI_FONT_FAMILY` equal its `--f-num` and `--f-ui` (ignoring spaces after commas).
- [ ] **Step 2: Write the failing tests** (memory storage; engine modules mocked in jsdom):
  - format: `formatTime(7.4)` → `'0:07.4'`; `formatTime(72.04)` → `'1:12.0'`; `formatDuration(38)` → `'0:38'`; `pxPerSecond(760, 38)` → `24`; `pxPerSecond(300, 5)` → `60`; `editedLabel` for 30 s ago → `'edited just now'`, 12 minutes → `'edited 12 minutes ago'`, 3 hours earlier on the same day → `'edited 3 hours ago'`, the previous calendar day → `'edited yesterday'`, four days ago on a Tuesday → `'edited Tuesday'`, 6 December seen from 30 December → `'edited 6 December'`.
  - home: projects are listed newest `updatedAt` first with name, duration and edited label, and one with id `storage-check` is not listed; the sort button switches to name order; with none, "Make your first short" and both of its buttons show; an entry with `readable: false` shows "This project can't be opened" and offers only Delete; Rename calls `renameProject(id, 'New name')`; Delete asks for confirmation, then calls `deleteProject(id)`.
  - new short: choosing a file whose probe is a decodable 10 s 1920×1080 video calls `copyMedia` once, then `saveProject` with a value for which `parseProject` is ok and whose `segments` is one clip of that media from 0 to 10 with a fill reframe, then sets `location.hash` to `#/project/<id>`. With a `link`-mode storage, "New short" calls `pickMedia('video')` and `chooseFile` is not called.
  - Review Focus 2: when the probe is undecodable HEVC, the screen shows "This device cannot decode the video's hevc codec. Convert it to H.264 (MP4) and try again.", and `copyMedia` and `saveProject` are never called. With `hdr: true` the project is created and the HDR warning text is shown once.
  - importFlow: an aborted copy resolves `{ ok: 'cancelled' }`; in `link` mode `pickMedia` resolving `null` resolves `{ ok: 'cancelled' }`.
  - clipActions: `clipRange(p, { track: 'video', index: 1 })` → `{ start: 3, end: 5, label: 'Take 2', row: 'Video' }`; `clipRange(p, { track: 'overlay', id: 'o1' })` → `{ start: 1, end: 3, label: 'Channel A clip', row: 'Overlay 1' }`; `clipRange(p, { track: 'text', id: 't1' }).label` → `'Title banner'`; an unknown id → `null`.
  - editor (sample project, with `./sheets` mocked to an empty `SHEETS` so that later tasks do not change this test): a canvas named "Preview, 1080 by 1920"; buttons "Back to projects", "Play", "Undo" and "Redo" (both disabled) and "Export" (disabled, in the top bar); the tool bar holds exactly "Split", "Delete", "Reframe", "Overlay", "Text", all disabled, and nothing in the document is named "Captions", "Music" or "Volume"; the timeline has exactly the rows "Video", "Overlay 1", "Text"; clips named "Video: Take 1, 0:00.0 to 0:03.0", "Video: Take 2, 0:03.0 to 0:05.0", "Overlay 1: Channel A clip, 0:01.0 to 0:03.0" and "Text: Title banner, 0:00.0 to 0:05.0"; with an overlay o2 on layer 1 the rows are "Video", "Overlay 2", "Overlay 1", "Text" in that order; with a second text on 1–3 the two text clips sit on different sub-rows; the readout `0:00.0 / 0:05.0`; "Saved on this device". Pressing "Play" calls `player.play()` and the button becomes "Pause". Tapping "Video: Take 1" sets `aria-pressed="true"` on it and shows "Video: Take 1" in the transport. A stored project with `version: 2` shows "This project was made by a newer version of Social Sync." and a link back to the projects.
  - autosave (fake timers): one edit → `saveProject` is called once, 800 ms later, with the edited project; a second edit within the delay still gives one call; with an edit pending, a `visibilitychange` to hidden saves at once; a rejected save gives `'error'` and the editor shows "Couldn't save your changes".
  - mediaSession: an entry whose `accessMedia` resolves `null` → `{ state: 'missing' }`, and the editor shows "Missing file: talk.mp4".
  - errorLog: 51 `recordError` calls keep the last 50; `DiagnosticsScreen` lists them newest first.
  - poster (browser): for a `bands.mp4` project → an `image/jpeg` Blob that decodes to 270×480 with a green centre pixel.
- [ ] **Step 3:** Run the full check and browser check → the new tests fail.
- [ ] **Step 4:** Implement to match the mockup at both widths. Labels and row names come from `clipRange` alone (the rows, the transport and later the clip panel all use it): a video clip is "Take N" by position; an overlay clip is `<credit> clip` when it has a credit, otherwise the media name; a title is "Title banner"; free text is its first 24 characters. Update the directory map in `docs/architecture.md` for `src/features/{home,editor,export,dev,common}`, `src/styles` and `src/platform`.
- [ ] **Step 5:** Full check and browser check → pass. `npm run tauri build`; in the built app create a project from a real recording, play it, close and reopen the app, and reopen the project → it reopens with its clip and plays; record this in the commit body.
- [ ] **Step 6:** Commit: `feat(editor): add the designed projects home and editor shell with live preview`. Push the branch and open a draft pull request; all three `Build` jobs must be green.
- [ ] **Step 7: Show the maintainer (first show point).** Ask the maintainer to install the Windows installer and the `.ipa` from that run and report, with screenshots: (a) the projects home and the empty state look like the mockup; (b) "New short" → choose a video from the phone → "Copying your video" with progress → the editor opens with that video in the preview, upright; (c) Play gives moving picture with sound, Pause stops it, the timeline shows the clip and the playhead moves; (d) Split, Delete, Reframe, Overlay, Text and Export are visible and greyed out; (e) after closing the app from the app switcher and reopening it, the project is in the list with its poster and opens again; (f) the text shown by "Developer: storage check" after importing the same video, and again after "Check again" following a restart; (g) anything listed under "Developer: diagnostics". Record (f) in ADR 0006. If `video-element` or `mediabunny-url` fails on iOS, apply finding 3 below before starting Task 5.

### Task 5: Timeline editing — select, scrub, trim, split, delete, undo and redo

**Files:**
- Create: `src/features/editor/usePointerDrag.ts`, `useShortcuts.ts`
- Modify: `src/features/editor/Timeline.tsx`, `Lane.tsx`, `ToolBar.tsx`, `clipActions.ts`, `EditorScreen.tsx`
- Test: `src/features/editor/usePointerDrag.test.tsx`, `Timeline.test.tsx`; additions to `clipActions.test.ts`

**Interfaces:**
- Consumes: `useEditorContext`, `clipRange`, `LaneClip`; `EditorAction`, `ClipRef`; `MIN_CLIP_SECONDS`, `segmentStart`, `totalDuration`; `formatTime`, `pxPerSecond`; `newId`.
- Produces:

```ts
// usePointerDrag.ts
export interface DragHandlers { onStart?(): void; onMove(dx: number, dy: number): void; onEnd?(cancelled: boolean): void }
export function usePointerDrag(handlers: DragHandlers): { onPointerDown(event: React.PointerEvent): void }; // captures the pointer; deltas are from the start point, in CSS pixels
// clipActions.ts (added)
export function canSplit(project: Project, ref: ClipRef | null, time: number): boolean; // a clip is selected and `time` is at least MIN_CLIP_SECONDS inside it
export function canDelete(project: Project, ref: ClipRef | null): boolean;               // a clip is selected and it is not the only video clip
// Lane.tsx
export function Lane(props: { name: string; clips: readonly LaneClip[]; pxPerSecond: number; selected: ClipRef | null; movable: boolean;
  onSelect(ref: ClipRef | null): void; onSeek(time: number): void; onTrim(ref: ClipRef, edge: 'start' | 'end', deltaSeconds: number): void;
  onMove(ref: ClipRef, deltaSeconds: number): void; onGesture(phase: 'start' | 'end'): void }): JSX.Element;
// useShortcuts.ts
export function useShortcuts(): void; // Space play/pause; Delete or Backspace deletes the selection when no sheet is open; Escape closes the sheet; Ctrl/Cmd+Z undo; Ctrl/Cmd+Shift+Z redo; ignored in text fields
```

Behaviour (the mockup's timeline script is the reference; the rows and tools stay those of Task 4 — this task enables Split and Delete and adds nothing for Captions, Music or Volume): dragging on the ruler seeks, pausing first. Tapping a clip selects it, tapping it again or tapping an empty part of a row clears the selection, and the empty tap also seeks. A selected clip shows the mockup's accent end bars; each is a trim handle with a 44 px touch area and `touch-action: none`, while rows keep `touch-action: pan-x` so the timeline scrolls. A handle drag calls `onGesture('start')`, `onTrim` with the delta from the start, and `onGesture('end')` (also on `pointercancel`). For a Video trim each move dispatches `gestureCancel`, `gestureStart`, then the `trim`, so the trim is always applied to the project as it was when the drag began, and items rippled away come back when the handle moves back. While the Reframe, Overlay or Text sheet is open (each holds a gesture), clips can be selected but show no trim handles and do not move, and Split, Delete and the Delete key are disabled. The timeline turns a Video trim into a `trim` edit (`sourceTime` = the edge's source time at the start of the drag + delta) and an item trim or body drag into `trimItem` or `moveItem`; Video clips are not dragged. "Split" is enabled by `canSplit` and dispatches `split` with `newId()`, then shows the toast "Split at <formatTime>" with Undo. "Delete" is enabled by `canDelete`, dispatches `delete`, clears the selection and shows "Deleted <label>" with Undo.

- [ ] **Step 1: Write the failing tests.**
  - usePointerDrag: pointer down at (10, 10), move to (40, 25), up → `onStart` once, `onMove(30, 15)`, `onEnd(false)`; a `pointercancel` gives `onEnd(true)`; a second pointer going down mid-drag is ignored.
  - clipActions (sample project): `canSplit(p, { video, 0 }, 1)` → true, at `0.1` → false, at `4` → false, with `null` → false; `canSplit(p, { overlay, 'o1' }, 2)` → true; `canDelete(p, { video, 0 })` → true, and false for a project with one clip; `canDelete(p, { text, 't1' })` → true.
  - Timeline (jsdom; each case starts from the sample project, with the timeline's width stubbed to 300 px, which gives 60 px/s): with "Video: Take 1" selected and the playhead at 1 s, "Split" → clips "Take 1", "Take 2", "Take 3", the toast "Split at 0:01.0", and "Undo" enabled; the toast's Undo → two clips. Dragging Take 1's right handle by −60 px → segments `[{2,4},{8,10}]`, and one "Undo" restores `[{2,5},{8,10}]`; dragging that handle to −120 px and back to −60 px in one drag leaves o1 on `1–2`; with a sheet that holds a gesture open (`sheets.ts` mocked with a stub `reframe` sheet, opened through `openSheet('reframe')`) the selected clip has no handles and "Split" is disabled; dragging Take 2's left handle by −240 px → `[{2,5},{4,10}]` (it may reach back past where Take 1 ends). "Delete" with Take 1 selected → one Video clip, the toast "Deleted Take 1", and "Delete" disabled when the remaining clip is selected. "Split" is disabled with nothing selected. With the overlay clip selected, dragging its body by +30 px → o1 `1.5–3.5`; dragging its left handle by +30 px → `{ start 1.5, sourceStart 4.5 }`; "Delete" removes it. A pointer drag from x = 0 to x = 120 on the ruler calls `player.seek` with `2` last. Delete key with a clip selected deletes it; with a text field focused it does nothing. Ctrl+Z undoes; Ctrl+Shift+Z redoes.
- [ ] **Step 2:** `npm test` → fails. Implement. Full check → pass.
- [ ] **Step 3:** Commit: `feat(editor): add timeline selection, scrubbing, trim, split, delete and undo/redo`.

### Task 6: Clip panel, adding and reordering videos

**Files:**
- Create: `src/features/editor/ClipPanel.tsx`
- Modify: `src/features/editor/Timeline.tsx` (the "Add video" button), `Transport.tsx`, `clipActions.ts`, `sheets.ts` (register `clip`), `EditorScreen.tsx`
- Test: `src/features/editor/ClipPanel.test.tsx`, `AddVideo.test.tsx`; additions to `clipActions.test.ts`

**Interfaces:**
- Consumes: `useEditorContext`, `Sheet`, `clipRange`, `canSplit`, `canDelete`; `EditorAction` (`addClip`, `moveClip`, `split`, `delete`), `ClipRef`; `defaultReframe`, `mediaDisplaySize`, `segmentStart`; `importMedia`, `chooseFile`; `formatTime`; `newId`.
- Produces:

```ts
// clipActions.ts (added)
export function canMove(project: Project, ref: ClipRef | null, direction: -1 | 1): boolean; // a video clip is selected and is not already first (−1) or last (1)
// ClipPanel.tsx — the mockup's "Selected clip" inspector; registered in SHEETS as 'clip' for phones
export function ClipPanel(): JSX.Element;
```

Behaviour: an "Add video" button stands at the end of the Video row, after the last clip (the mockup has no control for this; it is its `.btn.ghost` with a plus icon, at clip height). It chooses the file as "New short" does and imports with role `'base'`, showing the same copy progress as "New short"; then it dispatches `addClip` with a clip of the whole file (`newId()`, 0 to its duration, `defaultReframe` of its display size) placed after the selected video clip, or at the end when none is selected, selects the new clip and shows "Added <file name>" with Undo. Overlays and texts that start at or after the insertion point move later by the clip's length; a refused import shows its message and adds nothing. `ClipPanel` is the mockup's "Selected clip" inspector (title "<Row> clip", Starts, Ends, Length, File or Credit, its own Split and Delete, the hint line), shown in the inspector from 900 px when no sheet is open, with the mockup's "Nothing selected" text otherwise; on a phone the transport's clip label becomes a button that keeps its "Row: label" text, is named "Clip details, <Row>: <label>", and opens the same panel as a half sheet titled "Selected clip". For a video clip the panel also has "Move earlier" and "Move later" (`moveClip`, enabled by `canMove`; the clip stays selected; toast "Clip moved earlier" or "Clip moved later" with Undo). Reordering moves no overlay or text: they stay at their times. While the Reframe, Overlay or Text sheet is open, "Add video" and the panel's buttons are disabled, as Split and Delete are (Task 5).

- [ ] **Step 1: Write the failing tests.**
  - clipActions (sample project): `canMove(p, { video, 0 }, -1)` → false and `canMove(p, { video, 0 }, 1)` → true; `canMove(p, { overlay, 'o1' }, 1)` → false; `canMove(p, null, 1)` → false.
  - ClipPanel (jsdom, sample project, "Video: Take 1" selected): the panel (its content only; the 900 px rule is CSS) shows "Video clip", Starts `0:00.0`, Ends `0:03.0`, Length `3.0 s`, File `talk.mp4`. Its "Split" and "Delete" do what the tool bar's do.
  - AddVideo (jsdom, sample project; `importMedia` mocked to return a new video m5 `b-roll.mp4`, 4 s, 1920×1080): "Add video" with nothing selected → a third clip "Video: Take 3, 0:05.0 to 0:09.0" that is selected, the toast "Added b-roll.mp4", a `ready` entry for m5 in the editor's media map, and one "Undo" removes the clip and m5; with Take 1 selected the new clip is "Video: Take 2, 0:03.0 to 0:07.0", o1 stays on `1–3` and a text that started at 3 now starts at 7; a refused import shows its message and adds nothing. With Take 1 selected, "Move later" → segments `[{8,10},{2,5}]`, the moved clip still selected and now named "Video: Take 2, 0:02.0 to 0:05.0", o1 still `1–3`, the toast "Clip moved later"; "Move earlier" is disabled for the first clip and "Move later" for the last. The button whose name starts with "Clip details" opens a dialog named "Selected clip" with the same buttons.
- [ ] **Step 2:** `npm test` → fails. Implement. Full check → pass.
- [ ] **Step 3:** Commit: `feat(editor): add the clip panel and adding and reordering videos`.

### Task 7: Reframe modes

**Files:**
- Create: `src/features/editor/reframe/ReframeSheet.tsx`; `src/features/editor/SourceFrame.tsx`
- Modify: `src/features/editor/sheets.ts` (register `reframe`)
- Test: `src/features/editor/reframe/ReframeSheet.test.tsx`, `src/features/editor/SourceFrame.test.tsx`

**Interfaces:**
- Consumes: `useEditorContext`, `usePointerDrag`, `Sheet`, `grabFrame`; `reframeFor`, `moveCrop`, `zoomCrop`, `zoomOf`, `defaultCrop`, `REFRAME_MAX_ZOOM`, `mediaDisplaySize`, `timelineToSource`, `clipRange`.
- Produces:

```ts
// SourceFrame.tsx — the mockup's .src16: one frame of a source with draggable windows over it
export interface SourceWindow { id: string; rect: NormRect; tag: string }
export function SourceFrame(props: { mediaId: string; sourceTime: number; windows: readonly SourceWindow[];
  onDrag(id: string, dx: number, dy: number): void }): JSX.Element; // dx, dy: fractions of the source, from the start of the drag
```

Behaviour (the mockup's Reframe sheet, a half sheet so the preview stays visible): a reframe belongs to one video clip — the selected one, or the clip under the playhead when no video clip is selected — fixed when the sheet opens, and the sheet names that clip ("Take 2") under its title. Opening it dispatches `gestureStart`, "Apply" dispatches `gestureEnd` and shows the toast "Reframe applied to <label>", "Cancel" and closing dispatch `gestureCancel`. Three mode buttons — "Crop to fill", "Fit with blur", "Stacked" — with the mockup's sub-labels; changing mode dispatches `setReframe` for that clip's index with `reframeFor` of its media's display size. The `SourceFrame` shows that clip's media at the playhead's source time when the playhead is inside the clip, otherwise at the clip's `sourceStart`: in crop mode one window tagged "9:16", moved by drag (`moveCrop` from the crop at the start of the drag) with a "Reframe zoom" slider from 100 to 200 (`zoomCrop` with `9/16`); in fit mode no window, the note "Everything in frame", and background chips "Blurred copy" and "Dark"; in stacked mode two windows tagged "Top" and "Bottom" and chips "Second part" and "Blurred copy" for the lower half (blurred sets `bottom` to `null` and hides its window). The label above the frame uses the mockup's three sentences. Every change shows at once in the preview.

- [ ] **Step 1: Write the failing tests** (jsdom; `grabFrame` mocked):
  - SourceFrame: with a 320×180 px frame and a window `{ x: 0.25, y: 0, width: 0.5, height: 1 }`, the window element is positioned at left 25 %, width 50 %; dragging it by (32, 18) px calls `onDrag(id, 0.1, 0.1)`; `grabFrame` is called with the media's access and the given `sourceTime`.
  - ReframeSheet (sample project): the "Reframe" tool is enabled and opens a dialog named "Reframe". With nothing selected and the playhead at 1, choosing "Fit with blur" makes s1's reframe `{ mode: 'fit', background: 'blur' }` and leaves s2's fill, and "Dark" makes it `'dark'`; with "Video: Take 2" selected the same press changes s2 only, and `grabFrame` is called for m1 at source time `8`. "Cancel" restores the fill reframe and leaves "Undo" disabled. In crop mode, dragging the window by +10 % of the frame's width changes that clip's `crop.x` from `0.341796875` to `0.441796875`; setting the slider to 200 gives `crop.height` `0.5`; "Apply" then shows "Reframe applied to Take 1" and leaves exactly one undo step, which restores the original crop. "Stacked" gives the two windows of `reframeFor('stacked', …)`; "Blurred copy" sets `bottom` to `null` and "Second part" restores a window. With the reframe changed and a stub `overlay` sheet registered for the test, pressing "Overlay" restores the original reframe, and "Undo" stays disabled.
- [ ] **Step 2:** `npm test` → fails. Implement. Full check → pass.
- [ ] **Step 3:** Commit: `feat(editor): add crop-to-fill, fit and stacked reframe modes`.

### Task 8: Selecting, moving and resizing overlays on the preview

**Files:**
- Create: `src/features/editor/canvasMath.ts`, `hitTest.ts`, `SelectionBox.tsx`
- Modify: `src/features/editor/PreviewCanvas.tsx`
- Test: `src/features/editor/canvasMath.test.ts`, `hitTest.test.ts`, `SelectionBox.test.tsx`, `PreviewCanvas.test.tsx`

**Interfaces:**
- Consumes: `useEditorContext`, `usePointerDrag`; `overlaysAt`, `moveFrame`, `resizeFrame`; `EditorAction` (`updateOverlay`), `ClipRef`, `CANVAS`.
- Produces:

```ts
// canvasMath.ts (pure)
export function canvasScale(clientWidth: number): number; // CANVAS.width / clientWidth
export function clientToCanvas(clientX: number, clientY: number, bounds: { left: number; top: number; width: number }): { x: number; y: number };
// hitTest.ts (pure)
export function hitTest(project: Project, time: number, point: { x: number; y: number }, textBoxOf: (item: TextItem) => Rect): ClipRef | null; // topmost active free text, else the active overlay on the highest layer that contains the point; titles and the Video row are not hit
// SelectionBox.tsx — DOM handles over the preview, never painted into the canvas
export function SelectionBox(props: { frame: Rect; scale: number; corners: boolean; onMove(dx: number, dy: number): void;
  onResize?(corner: 'nw' | 'ne' | 'sw' | 'se', dx: number): void; onGesture(phase: 'start' | 'end'): void }): JSX.Element;
```

Behaviour: on the preview, a tap selects through `hitTest` (the tap point through `clientToCanvas`) and a tap on nothing clears the selection. A selected overlay that is active at the playhead gets a `SelectionBox` with corners: the body moves its frame with `moveFrame` and a corner resizes it with `resizeFrame`, each move applying the delta to the frame as it was when the drag began and dispatching `updateOverlay`; one gesture per drag. While the Reframe, Overlay or Text sheet is open, that sheet's gesture covers the drag, so `onGesture` dispatches nothing. Until Task 10 the preview passes `hitTest` a function that returns an empty rectangle, so text is not hit yet.

- [ ] **Step 1: Write the failing tests.**
  - canvasMath: `canvasScale(360)` → `3`; `clientToCanvas(190, 420, { left: 10, top: 20, width: 360 })` → `{ x: 540, y: 1200 }`.
  - hitTest (sample project plus a free text `t2` on 1–3 for which `textBoxOf` returns `{ x: 340, y: 780, width: 400, height: 80 }`, and `{ x: 300, y: 620, width: 480, height: 90 }` for the title): at time 2, (540, 820) → `{ track: 'text', id: 't2' }`; (540, 300) → `{ track: 'overlay', id: 'o1' }`; (540, 640), on the title and inside the slot → `{ track: 'overlay', id: 'o1' }`; (540, 700), on the title below the slot → `null`; (540, 1500) → `null`; (540, 300) at time 4 → `null`. With o2 added (`layer 1`, on 2–4, frame `{ x: 540, y: 120, width: 480, height: 270 }`): at time 2.5, (800, 200) → o2 and (200, 300) → o1; with the two layers exchanged, (800, 200) → o1.
  - SelectionBox: at scale 3, dragging the body by (10, −20) CSS px calls `onMove(30, -60)`; dragging the `se` handle by (−10, 0) calls `onResize('se', -30)`; each drag calls `onGesture('start')` then `onGesture('end')`; with `corners: false` there are no corner handles.
  - PreviewCanvas (jsdom, sample project, a 360 px-wide preview, time 2): tapping the canvas point (540, 300) selects o1 and tapping (540, 1500) clears the selection; with o1 selected and no sheet open, dragging the box by (10, 10) CSS px → frame `{ x: 90, y: 150, width: 960, height: 540 }` as one undo step; dragging its `se` corner by (−160, 0) CSS px → frame `{ x: 60, y: 120, width: 480, height: 270 }`; at time 4, where o1 is not active, there is no box.
- [ ] **Step 2:** `npm test` → fails. Implement. Full check → pass.
- [ ] **Step 3:** Commit: `feat(editor): select, move and resize overlays on the preview`.

### Task 9: The overlay sheet and overlay layers

**Files:**
- Create: `src/features/editor/overlay/OverlaySheet.tsx`, `RangeSlider.tsx`
- Modify: `src/features/editor/sheets.ts` (register `overlay`), `ClipPanel.tsx` ("Bring forward" / "Send backward")
- Test: `src/features/editor/overlay/RangeSlider.test.tsx`, `overlay/OverlaySheet.test.tsx`; additions to `ClipPanel.test.tsx`

**Interfaces:**
- Consumes: `importMedia`, `chooseFile`, `useEditorContext`, `usePointerDrag`, `Sheet`, `SourceFrame`, `ClipPanel`; `defaultOverlay`, `MAX_OVERLAY_LAYERS`, `moveCrop`, `zoomCrop`, `zoomOf`, `OVERLAY_MAX_ZOOM`, `MIN_CLIP_SECONDS`; `EditorAction` (`addOverlay`, `updateOverlay`, `setOverlayLayer`); `formatTime`, `formatDuration`.
- Produces:

```ts
// overlay/RangeSlider.tsx — the mockup's .range with its two role="slider" handles
export function RangeSlider(props: { duration: number; start: number; end: number; minLength: number; maxLength: number; onChange(start: number, end: number): void }): JSX.Element;
```

Behaviour (the mockup's "Add overlay" sheet, "From file" pane only): a "Choose a video or image" button (the file is chosen as for "New short", Task 4) with the line "MP4, MOV, WebM, JPG or PNG from this device", and "Recent on this device" listing the videos and images already in this project's media table. Choosing either makes a draft: `gestureStart`, then `addOverlay` with `defaultOverlay` at the playhead, which lands on the lowest layer free for its span and so may open a new "Overlay N" row. Only when all `MAX_OVERLAY_LAYERS` layers are taken does it return `null`; then the toast "This spot already has 4 overlays, the most that can play at once. Move the playhead or delete one." shows and no draft is made. With a draft: "Part to use" (video only) is a `RangeSlider` over the source, its handles at `sourceStart` and `sourceStart + (end - start)`, with the readouts "From 0:12.0 to 0:19.5" and "7.5 s of 0:48" (`maxLength` is the room up to the timeline's end or the next overlay on the same layer; arrow keys move a handle by 0.5 s); "Crop to the slot (drag to move)" is a `SourceFrame` at `sourceStart` with one window tagged "16:9" and a "Crop zoom" slider from 100 to 250 (`moveCrop`, `zoomCrop` with the frame's aspect); "Source credit, shown bottom-left of the slot" is a text field. "Add to slot" dispatches `gestureEnd`, selects the overlay, closes the sheet and shows "Overlay added at <formatTime>" with Undo; "Cancel" and closing dispatch `gestureCancel`. Opened with an overlay selected, the same sheet is titled "Edit overlay", starts from that overlay, and its button reads "Done". "Edit overlay" and the clip panel both carry "Bring forward" and "Send backward" (`setOverlayLayer`): forward is disabled on layer `MAX_OVERLAY_LAYERS - 1` and backward on layer 0; the overlay moves one row and anything it overlapped there takes its old row; a press that changes nothing, because the swap has no room, shows the toast "Another overlay is in the way on that layer.". A new overlay always starts in `ABOVE_HEAD_SLOT`, also when another is already there; the person drags it on the preview (Task 8).

- [ ] **Step 1: Write the failing tests.**
  - RangeSlider (duration 48, 480 px wide, `maxLength` 20): the handles are named "Start" and "End" with `aria-valuenow` in seconds; dragging "End" by −48 px from 19.5 → `onChange(12, 14.7)`; ArrowRight on "Start" → `onChange(12.5, 19.5)`; "Start" cannot pass `end - minLength`; with `maxLength` 5, "End" cannot pass `start + 5`.
  - OverlaySheet (jsdom, `importMedia` mocked to return a new image entry m4 `photo.png`, 320×180): the "Overlay" tool opens a dialog named "Add overlay" with nothing named "From link" or "Images". After "Choose a video or image" the editor's media map has a `ready` entry for m4. With the playhead at 3.5, "Choose a video or image" then "Add to slot" → an overlay for m4 on `3.5–5` with frame `{ x: 60, y: 120, width: 960, height: 540 }`, the toast "Overlay added at 0:03.5", and one "Undo" removes both the overlay and the media entry. "Cancel" after choosing leaves the project unchanged and "Undo" disabled. With the playhead at 2, inside o1, the same steps add the overlay on `layer 1` over `2–5`, and a row "Overlay 2" appears above "Overlay 1"; with four overlays already covering the playhead, choosing a file shows the "already has 4 overlays" toast and adds nothing. With o2 on layer 1 over 2–4 and o1 selected, "Bring forward" in "Edit overlay" puts o1 on layer 1 and o2 on layer 0, one undo step once "Done" is pressed, and the clip panel's "Bring forward" does the same as one undo step of its own; "Send backward" is disabled for an overlay on layer 0; with o3 on layer 0 over 3.5–4.5 as well, "Bring forward" on o1 changes nothing and shows "Another overlay is in the way on that layer.". "Recent on this device" lists `talk.mp4` and `clip.mp4`, and not `card.png`, which nothing uses and which was dropped when the project loaded. Typing "Clips Daily" into the credit field sets `credit` on the draft. With the playhead at 3, choosing `clip.mp4` from the recent list drafts an overlay on `3–5` with handles at 0 and 2; dragging "End" to 1 gives `3–4`; ArrowRight on "Start" then gives `sourceStart 0.5` and `3–3.5`; "End" cannot pass `sourceStart + 2`. Setting "Crop zoom" to 200 halves `crop.width`. With o1 selected the dialog is named "Edit overlay" and "Done" keeps one undo step. A refused import shows its message and makes no draft.
- [ ] **Step 2:** `npm test` → fails. Implement. Full check → pass.
- [ ] **Step 3:** Commit: `feat(editor): add the overlay sheet with part, crop, credit and layers`.

### Task 10: Title banner and free text

**Files:**
- Create: `src/features/editor/text/TextSheet.tsx`, `measure.ts`
- Modify: `src/features/editor/sheets.ts` (register `text`), `PreviewCanvas.tsx`
- Test: `src/features/editor/text/TextSheet.test.tsx`; additions to `src/features/editor/PreviewCanvas.test.tsx`

**Interfaces:**
- Consumes: `defaultText`, `textRangeFor`, `ShowFor`, `TEXT_STYLES`, `textOpBox`, `TextOp`, `hitTest`, `SelectionBox`, `Sheet`, `useEditorContext`, `newId`, `CANVAS`.
- Produces: `export function textBoxOf(item: TextItem): Rect` in `text/measure.ts` (calls `textOpBox` on one shared 2D context, so it measures with the font the painter uses; unrotated), passed to `hitTest`.

Behaviour (the mockup's Text sheet, a half sheet): a "Title banner" / "Free text" switch; a "Words" field of at most 120 characters with the mockup's hints, except that free text's reads "Drag free text anywhere on the preview. Drag a corner to resize."; "Style" with the four presets "Banner", "Tape", "Outline", "Shadow", each shown in its own look; "Show for" chips "3 s", "Until overlay ends" and "Whole video", which are shortcuts that set the item's `start` and `end` from the pure helper `textRangeFor` (Task 1), "Until overlay ends" being disabled when no overlay is active at the item's start; "Cancel" and "Done". Opening dispatches `gestureStart`. The item being edited is the selected text clip, else the item of the chosen kind active at the playhead, else a new one from `defaultText`, added with the first character typed. "Done" dispatches `gestureEnd`, removes an item left with empty words, and shows "Title updated" or "Text updated"; "Cancel" and closing dispatch `gestureCancel`. On the preview a selected free text gets a `SelectionBox` with corners around `textBoxOf`: the body drags `center` (kept inside the canvas) and a corner scales the text about its centre — `scale` is multiplied by `(width + 2 × dx) / width` for an outward `dx`, kept between 0.5 and 3. Titles stay at `TITLE_CENTER` and are not draggable.

- [ ] **Step 1: Write the failing tests** (jsdom; canvas `measureText` stubbed to 10 px per character): on a project with no texts, typing "Hello" under "Title banner" then "Done" → a text `{ role: 'title', text: 'Hello', start: 0, end: 5, center: { x: 540, y: 660 }, scale: 1, styleId: 'banner' }` (not upper-cased) as one undo step and the toast "Title updated". Opening the sheet again edits that title rather than adding one. "Free text" with the playhead at 4, typing "hi" → `{ role: 'text', start: 4, end: 5, center: { x: 540, y: 820 }, styleId: 'tape' }`. The style buttons are named "Banner", "Tape", "Outline", "Shadow"; choosing "Shadow" sets `styleId 'shadow'`. On the sample project with t1 selected: "3 s" with the playhead at 1 sets `1–4`; "Whole video" sets `0–5`; after `1–4`, "Until overlay ends" sets `1–3`; for a text starting at 4 that chip is disabled. "Cancel" after typing leaves the project unchanged. "Done" with the words cleared removes the item. The 121st character is not accepted. PreviewCanvas: tapping a free text inside its box selects it; dragging its box by (10, 10) CSS px on a 360 px preview → `center` `{ x: 570, y: 850 }` as one undo step; dragging the `se` corner outward by an eighth of the box's width → `scale 1.25`; tapping the title selects nothing.
- [ ] **Step 2:** `npm test` → fails. Implement. Full check → pass.
- [ ] **Step 3:** Commit: `feat(editor): add the title banner and free text with style presets`.

### Task 11: Project exporter

**Files:**
- Create: `src/engine/exportCore.ts`, `exportAudio.ts`, `pauseGate.ts`, `exportProject.ts`
- Modify: `src/engine/proofExport.ts` (move `createCanvas`, `context2d`, `failure`, `silence`, `ExportStage`, `ExportUnsupportedError` and the encoder/output set-up into `exportCore.ts`, and re-export the public ones so existing imports keep working; behaviour and its 13 tests unchanged), `src/engine/paint.ts` (its scratch canvases use `exportCore`'s `createCanvas`, and `exportCore` takes `Context2D` from `paint.ts`, so there is one copy of each), `scripts/make-fixtures.mjs` (add `vfr.mp4`: 2 s, 320×180, variable frame rate — alternating 1/30 s and 1/10 s frame gaps, written with `-fps_mode vfr` — with an AAC tone (48 kHz stereo); the script checks with `ffprobe` that `r_frame_rate` and `avg_frame_rate` differ)
- Test: `src/engine/exportAudio.test.ts`, `pauseGate.test.ts`, `exportProject.test.ts` (node); `src/engine/exportProject.browser.test.ts`

**Interfaces:**
- Consumes: `buildScene`, `MediaOp`, `drawScene`, `FrameProvider`; `openMediaInput`, `readMediaBlob`, `loadImageLayer`; `detectCapabilities`, `planExport`, `findH264CodecString`, the `EXPORT_*` constants; `frameCount`, `frameTime`; `totalDuration`; `MediaAccess`; `DESKTOP_PLATFORMS`.
- Produces:

```ts
// exportAudio.ts (pure)
export type AudioStep = { kind: 'copy'; mediaId: string; sourceStart: number; sourceEnd: number } | { kind: 'silence'; seconds: number };
export function audioSteps(segments: readonly Segment[], audio: ReadonlyMap<string, { start: number; end: number }>): AudioStep[]; // `audio`: each media's decodable audio range, absent when it has no usable sound; adjacent silences merged
// pauseGate.ts
export interface PauseGate { readonly paused: boolean; readonly interruptions: number; whenResumed(): Promise<void> }
export function createVisibilityPauseGate(doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>): PauseGate & { dispose(): void };
// exportProject.ts
export type ExportBlockReason = 'missing-media' | 'too-long';
export class ExportBlockedError extends Error { readonly reason: ExportBlockReason }
export class ExportCancelledError extends Error {}
export class ExportInterruptedError extends Error {}
export function exportLimitSeconds(platform: string): number; // 900 on DESKTOP_PLATFORMS, 300 elsewhere
export function estimateExportBytes(durationSeconds: number): number; // duration × (EXPORT_VIDEO_BITRATE + EXPORT_AUDIO_BITRATE) / 8
export function checkExportable(project: Project, available: ReadonlySet<string>, platform: string): { ok: true } | { ok: false; reason: ExportBlockReason; message: string };
export function describeFailure(error: unknown, interruptions: number): Error;
export interface ExportRequest { project: Project; access: ReadonlyMap<string, MediaAccess>; platform: string }
export interface ExportOptions { onProgress?: (fraction: number, stage: ExportStage) => void; signal?: AbortSignal; pauseGate?: PauseGate }
export interface ExportResult { file: Blob; plan: RunnablePlan; durationSeconds: number }
export function exportProject(request: ExportRequest, options?: ExportOptions): Promise<ExportResult>;
```

What the signatures do not settle:
- **Limit:** the whole MP4 is held in memory until it is saved or shared, so length is capped: 300 s on phones (about 305 MB at the export bitrates), 900 s on desktop. `checkExportable` looks only at media that a clip or an overlay uses. Its messages: `Can't export: "<name>" is missing. Locate it or remove it from the project.` and `This video is <m> min <s> s long. This device can export up to <limit / 60> minutes.`
- **Video:** for each frame `i` in `frameCount(totalDuration, FPS)`: wait on the pause gate; throw `ExportCancelledError` if the signal is aborted; `ops = buildScene(project, frameTime(i, FPS))`; for each distinct `key` among the media ops pull the next canvas from that key's stream; `drawScene`; add the canvas to the encoder at `frameTime(i, FPS)` for `1 / FPS`. Keys are segment ids and overlay ids, so there is one stream per clip and per overlay: `CanvasSink.canvasesAtTimestamps` fed by a generator that walks the same frames and yields the `sourceTime` of that key's op (plus the track's first timestamp) for each frame that has one. A stream is opened at the first frame that needs its key and closed (`return()`) after the last, so each clip is decoded once, forwards, and only where it is used, whatever order the clips come in and however often a file is reused; at most one clip stream and `MAX_OVERLAY_LAYERS` overlay streams are open at a time. Clips and overlays of the same media share one `Input`; each stream has its own `CanvasSink`, which applies the file's rotation, scales so the longer side is at most 1920, and uses `poolSize: 1`. Images are loaded once with `loadImageLayer`. The frame provider returns the canvas or bitmap for the op's `key`. Pull each stream with explicit `next()` calls (never two in flight on one stream) and draw its `.canvas` before that stream's next pull, since `poolSize: 1` reuses the canvas. Set only the sink's longer dimension (setting both needs `fit`). Treat a `null` value as a missing frame. `return()` each stream after its last frame, and every open stream on failure or cancel, before disposing the inputs.
- **Audio:** built clip by clip from each clip's own media. `audioSteps` gives the plan from each media's audio range (its audio track's first timestamp to its end; a media with no audio track, or one this device cannot decode, is left out of the map). `copy` steps are decoded with that media's `AudioSampleSink.samples`, converted by the exporter itself to 48 kHz stereo `f32-planar` before they reach the `AudioSampleSource`, which is created without a `transform` (Mediabunny's source throws `Audio parameters must remain constant` when the rate or channel count changes between samples, and its resampler is not exported): stereo is kept, mono is duplicated, more channels are mixed down to two, and the rate is converted by interpolation that carries its position across samples; and re-timestamped on a running frame count so cuts add no drift, each step trimmed or padded to `round(stepEnd × 48000)` total frames, so sound and picture end together whatever mix of files is used. Overlay audio is never mixed.
- **Failure:** `describeFailure` returns the error unchanged when `interruptions` is 0, and otherwise an `ExportInterruptedError` with `The export was interrupted when Social Sync went to the background. Keep the app open and try again.` and the original as `cause`. On any failure or cancel the output is cancelled and every input disposed, as in `exportProofClip`.

- [ ] **Step 1: Write the failing node tests.**
  - audioSteps (segments `[{2,5},{8,10}]` of m1): with m1's audio 0–9 → `[copy m1 2–5, copy m1 8–9, silence 1]`; with an empty map → `[silence 5]`; with m1's audio 3–20 → `[silence 1, copy m1 3–5, copy m1 8–10]`. Segments `[{2,5},{m2: 0,2}]` with only m1 in the map (0–10) → `[copy m1 2–5, silence 2]`; with m2 too (0–8) → `[copy m1 2–5, copy m2 0–2]`. Segments `[{8,10},{2,5}]` with m1's audio 0–10 → `[copy m1 8–10, copy m1 2–5]`.
  - pauseGate (a fake document): `paused` follows `visibilityState === 'hidden'`; `whenResumed()` settles only after a change back to `visible`; `interruptions` counts each time it became hidden; after `dispose()` no listener is left.
  - exportProject: `exportLimitSeconds('ios')` → `300`, `('windows')` → `900`; `estimateExportBytes(38)` → `38608000`; `checkExportable(sample, new Set(['m1']), 'ios')` → `{ ok: false, reason: 'missing-media', message: 'Can\'t export: "clip.mp4" is missing. Locate it or remove it from the project.' }`, and ok with `new Set(['m1', 'm2'])` although m3 is absent; a project whose one clip runs 0–400 s on `ios` → `too-long` with `This video is 6 min 40 s long. This device can export up to 5 minutes.`, and ok on `windows`; `describeFailure(e, 0)` is `e`; `describeFailure(e, 1)` is an `ExportInterruptedError` whose `cause` is `e` (Review Focus 4).
- [ ] **Step 2:** `npm test` → fails. Implement `exportAudio.ts`, `pauseGate.ts` and the pure parts of `exportProject.ts`; move the shared helpers into `exportCore.ts`. `npm test` → passes; `npm run test:export` → the 13 proof tests still pass.
- [ ] **Step 3:** Run `node scripts/make-fixtures.mjs`; commit only `vfr.mp4`.
- [ ] **Step 4: Write the failing browser tests** (media through `/asset-sim/…` with `transport: 'url'` unless stated; results checked with `probeMp4` and by decoding a frame, colours as in Task 3):
  - *trimmed and split:* `long.mp4`, segments `[{1,2},{22,23}]` → 1080×1920, `avc…`, an `mp4a…` track, duration `2 ± 0.1`, 60 video frames; centre pixel red at 0.5 s and blue at 1.5 s; the last `onProgress` call is `(1, 'finalising')`.
  - *two files in series:* clips `long.mp4` `{1,2}` then `bands.mp4` `{0,1}` → duration `2 ± 0.1`, 60 video frames, centre pixel red at 0.5 s and green at 1.5 s, and the audio track's duration within 0.05 s of the video's although the second file has no sound.
  - *two sound formats:* clips `landscape.mp4` `{0,1}` then `long.mp4` `{1,2}` → no error, an `mp4a…` track, and an audio duration within 0.05 s of 2.
  - *backwards in one file:* `long.mp4`, segments `[{22,23},{1,2}]` → centre pixel blue at 0.5 s and red at 1.5 s, 60 video frames, audio duration within 0.05 s of 2.
  - *reframe per clip:* two `bands.mp4` clips, `{0,0.5}` with the default fill and `{0.5,1}` with fit-with-blur → (100, 960) is green at 0.25 s and red at 0.75 s.
  - *reads by range only*, Review Focus 3: after that export every `__log` entry has a non-null `range`; the same export with `transport: 'ipc'` succeeds with no `__log` entry for the file.
  - *reframe modes:* `bands.mp4` in fit-with-blur and in stacked give the pixels listed for the painter in Task 3.
  - *overlay and credit:* base `long.mp4` `[{0,2}]`, overlay `card.png` on 0–1 s in `ABOVE_HEAD_SLOT` with credit `Proof` → at 0.5 s (540, 390) is not red, (62, 122) is red, and a near-white pixel exists in `{ x: 85, y: 542, width: 120, height: 48 }`; at 1.5 s (540, 390) is red.
  - *overlay crop:* the same base with `bands.mp4` as a video overlay in `ABOVE_HEAD_SLOT` with crop `{ x: 0.5, y: 0.25, width: 0.5, height: 0.5 }` → at 0.5 s (300, 390) is green and (780, 390) is blue.
  - *two overlays in layer order:* the same base with `bands.mp4` on `layer 0` in `ABOVE_HEAD_SLOT` and `card.png` on `layer 1` in `{ x: 540, y: 120, width: 480, height: 270 }`, both on 0–1 s → at 0.5 s (400, 500) is green and (900, 250) is not blue; with the two layers exchanged (900, 250) is blue.
  - *title:* a `'banner'` title → `#3FD0B4` within 14 per channel 8 px inside the left edge of its box, at mid-height, at 0.5 s.
  - *upright*, Review Focus 1: `rotated.mp4` as base → (540, 200) red and (540, 1700) blue; as an overlay over `long.mp4` (its lime part, segments `[{12,13}]`) with crop `defaultCrop({180,320}, 16/9)` → the slot shows the middle band of the upright clip: (540, 300) red and (540, 480) blue.
  - *variable frame rate*, Review Focus 2: `vfr.mp4`, one segment 0–2 → exactly 60 video frames and an audio duration within 0.05 s of 2.
  - *silent base:* `bands.mp4` → an `mp4a…` track exists and the duration is `1 ± 0.1`.
  - *pause*, Review Focus 4: a gate that pauses at the tenth frame for 300 ms → the export completes with the same frame count and duration.
  - *cancel:* aborting after the first progress report rejects with `ExportCancelledError`, and no unhandled rejection is reported in the following 200 ms.
  - *blocked:* an `access` map without the overlay's media rejects with `ExportBlockedError` (`reason` `'missing-media'`) before any stage after `'checking the device'`.
  - *unsupported:* with `VideoEncoder` removed, rejects with `ExportUnsupportedError` (`reason` `'no-webcodecs'`).
- [ ] **Step 5:** `npm run test:export` → fails. Implement `exportProject`. Run again → passes. Full check → passes.
- [ ] **Step 6:** Commit: `feat(engine): add the project exporter`.

### Task 12: Export sheet, description, share and save

**Files:**
- Create: `src/project/description.ts`; `src/features/export/ExportSheet.tsx`, `exportFileName.ts`; `src/platform/wakeLock.ts`, `revealFile.ts`; `src/features/common/useDiagnostics.ts` (moved from `features/proof/`; update its imports); `docs/using-the-editor.md`
- Modify: `src/features/editor/sheets.ts` (register `export`), `src/platform/saveFile.ts`, `src/features/proof/ProofScreen.tsx` (use `wakeLock.ts`), `src/features/proof/ResultSection.tsx` (its `shareableFile` moves to `features/common/` with a file-name parameter, and the export sheet uses it), `src-tauri/Cargo.toml` (crate `tauri-plugin-opener`, desktop only), `src-tauri/src/lib.rs`, `src-tauri/capabilities/desktop.json` (permission `opener:allow-reveal-item-in-dir`), `package.json` (`@tauri-apps/plugin-opener`), `THIRD_PARTY_NOTICES.md`, `README.md`
- Test: `src/project/description.test.ts`, `src/features/export/exportFileName.test.ts`, `ExportSheet.test.tsx`, `src/platform/revealFile.test.ts`, `saveFile.test.ts`

**Interfaces:**
- Consumes: `exportProject`, `checkExportable`, `estimateExportBytes`, `ExportBlockedError`, `ExportCancelledError`, `ExportInterruptedError`, `createVisibilityPauseGate`, `ExportStage`; `useEditorContext`, `Sheet`; `saveFile`; `useStallNotice`, `messageOf`, `STALL_SECONDS`; `formatTime`; `DESKTOP_PLATFORMS`.
- Produces:

```ts
// project/description.ts (pure)
export function creditedSources(project: Project): string[]; // trimmed, empty ones dropped, first spelling kept, compared without regard to case, in order of start time, then layer
export function buildDescription(project: Project): string;   // the project name; then, if there are credits, a blank line, 'Clips used:' and one credit per line
// features/export/exportFileName.ts
export function exportFileName(projectName: string): string; // characters \ / : * ? " < > | and control characters become spaces, runs of spaces collapse, trimmed, at most 80 characters, 'Social Sync video' if empty, then '.mp4'
export function exportStep(stage: ExportStage): 0 | 1 | 2;   // 'encoding' → 1, 'finalising' → 2, the earlier stages → 0
// platform/wakeLock.ts
export function holdWakeLock(): Promise<() => void>;
// platform/revealFile.ts
export function revealFile(path: string): Promise<void>; // desktop only; does nothing elsewhere
```

Behaviour (the mockup's Export sheet): the top bar's "Export" opens it and the export starts at once, unless `checkExportable` fails, in which case its message is shown instead. While exporting the title is "Exporting": the progress ring with its percentage, the line "1080 by 1920, 30 fps, about <n> MB" from `estimateExportBytes`, and the steps "Checking this device", "Rendering video and sound", "Writing the file" (the mockup's step list with the steps this milestone has) marked done, now or waiting by `exportStep`; a wake lock, a visibility pause gate and the 20 s stall notice run with it. When done the title is "Your short is ready": "Ready to post", the name, "<formatTime(duration)>, <size> MB", a player for the result; "Share" where `navigator.canShare({ files })` is true (`navigator.share({ files: [file] })`, an `AbortError` ignored) and "Save copy" on desktop (`saveFile`), followed once a path is known by "Saved to <path>" and "Show in folder"; then "Description" with "Copy" (`navigator.clipboard.writeText`, then "Copied"; if that rejects, select the text and show "Select and copy"), the text itself and "<n> characters". On failure: the message and "Try again"; an `ExportInterruptedError` shows its sentence as written. Closing the sheet during an export cancels it without an error. Object URLs are revoked when replaced and on unmount. `saveFile` must stop reading the whole file into memory: pass `data.stream()` to the fs plugin's `writeFile`, read in `node_modules/@tauri-apps/plugin-fs/dist-js/index.js` which commands that form invokes, and add exactly those permissions to `desktop.json`.

- [ ] **Step 1: Write the failing tests.**
  - description (project named `My short`): overlay credits `['Channel A', ' channel a ', '', 'Clips Daily']` → `creditedSources` `['Channel A', 'Clips Daily']` and `buildDescription` `'My short\n\nClips used:\nChannel A\nClips Daily'`; no credits → `'My short'`.
  - exportFileName: `'My: Short/1'` → `'My Short 1.mp4'`; `'   '` → `'Social Sync video.mp4'`; a 200-character name → 84 characters in all. `exportStep('opening inputs')` → `0`; `('encoding')` → `1`; `('finalising')` → `2`.
  - ExportSheet (jsdom; `exportProject` and `probeMp4` mocked; sample project named `My short`): the top bar's "Export" is enabled and opens a dialog named "Export" titled "Exporting"; `exportProject` and `holdWakeLock` were called; a progress report of `(0.5, 'encoding')` shows "50%" and marks "Rendering video and sound" as the current step. On success the title is "Your short is ready", there is a `<video>` with an object URL, the description reads `My short`, a blank line, `Clips used:`, `Channel A`, and "Copy" calls `clipboard.writeText` with it and then reads "Copied"; when `writeText` rejects it reads "Select and copy". On platform `ios` with `canShare` true: "Share" calls `navigator.share` with one `File` named `My short.mp4` of type `video/mp4`, and there is no "Save copy". On `windows`: "Save copy" calls `saveFile('My short.mp4', blob)`; when it resolves `C:\\out\\a.mp4`, "Saved to C:\out\a.mp4" and "Show in folder" appear, and the latter calls `revealFile` with that path. Review Focus 5: with a missing media the sheet shows the `missing-media` message and `exportProject` is not called. Closing during an export aborts the signal passed to `exportProject` and shows no error. Review Focus 4: a rejection with `ExportInterruptedError` shows "The export was interrupted when Social Sync went to the background. Keep the app open and try again." and "Try again", which starts a new export; the wake lock is released after success, failure and cancel alike. With no progress for 20 s (fake timers) the stall notice shows.
  - revealFile: on `windows` it calls the opener plugin's `revealItemInDir` with the path; on `ios` it calls nothing. saveFile: `writeFile` receives a `ReadableStream`, and the Blob's `arrayBuffer()` is never called.
- [ ] **Step 2:** `npm test` → fails. Implement. Full check → pass.
- [ ] **Step 3:** Write `docs/using-the-editor.md` for a person using the app, in the order they meet things: projects; starting a short from a video (what "copying" means on a phone, formats that work, the HEVC and HDR messages); the preview and timeline (select, scrub, split, trim, delete, undo); adding more videos and changing their order; reframing each clip; overlays (part, crop, credit — with the spec's note that a credit is not permission to reuse a clip — and layers: bring forward, send backward, and why at most four can show at once: a phone can decode only a few videos at the same time); title and text; exporting, the length limits, keeping the app open, sharing or saving, the description. Link it from `README.md` and update the README's status line.
- [ ] **Step 4:** `npm run tauri build`; in the built app export a project, press "Save copy", then "Show in folder"; run `ffprobe` on the saved file → `h264`, `1080x1920`, `aac`.
- [ ] **Step 5:** Commit: `feat(export): add the export sheet with description, share and save`.

### Task 13: Missing media, relinking and failure surfaces

**Files:**
- Create: `src/features/editor/MissingMediaNotice.tsx`, `relink.ts`
- Modify: `src/features/editor/EditorScreen.tsx`, `src/engine/previewPlayer.ts`, typed `PreviewPlayer` mocks in earlier tests (they gain `onSourceError`), `docs/using-the-editor.md`
- Test: `src/features/editor/relink.test.ts`, `MissingMediaNotice.test.tsx`; additions to `src/engine/previewPlayer.browser.test.ts`

**Interfaces:**
- Consumes: `useEditorContext`, `EditorHandle`, `importMedia`, `chooseFile`, `EditorAction` (`relink`, `removeMedia`), `applyEdit`, `StorageError`, `PreviewPlayer`.
- Produces:

```ts
// relink.ts
export function usedSourceEnd(project: Project, mediaId: string): number; // the latest source time the project reads from that media
export function relinkProblem(project: Project, mediaId: string, replacement: MediaEntry): string | null;
export function relinkMedia(handle: EditorHandle, mediaId: string, file?: File): Promise<{ ok: true } | { ok: false; message: string } | { ok: 'cancelled' }>;
// previewPlayer.ts (added to PreviewPlayer)
onSourceError(listener: (mediaId: string, message: string) => void): () => void;
```

Behaviour: the notice replaces Task 4's plain "Missing file" line, styled with the mockup's `--c-danger` on a `--c-surface` bar under the top bar. It lists each missing media that a clip or an overlay uses, by name, with "Locate" and "Remove from project", the latter whenever `applyEdit` with `removeMedia` would change the project — always for a media only overlays use, and for a Video-row media when clips from other files would remain — which removes its clips and overlays as one undo step. "Locate" imports a replacement (file dialog on desktop, file input and copy on phones), checks it with `relinkProblem` — a different kind gives `Choose a video file to replace "<name>".` (or `an image file`), a video whose display aspect differs from the old one by more than 1 % gives `That file has a different shape from "<name>".` (the stored crops would be drawn stretched), and a video shorter than `usedSourceEnd` gives `That file is shorter than the part of "<name>" this project uses.` — then dispatches `relink` with the replacement entry and calls `refreshMedia()`. A `<video>` `error` event during preview reaches `onSourceError`; the editor shows `"<name>" stopped playing: <message>` with "Reload", which calls `refreshMedia()`. A failed copy shows the `StorageError` message (for `no-space`: "Not enough free space to copy this file.") and leaves the project unchanged.

- [ ] **Step 1: Write the failing tests.**
  - relink: `usedSourceEnd(sample, 'm1')` → `10`; `usedSourceEnd(sample, 'm2')` → `6`, and `7` once a clip `{m2: 0,7}` is appended; `relinkProblem` with an image replacing m1 → `Choose a video file to replace "talk.mp4".`; with a 9 s video replacing m1 → `That file is shorter than the part of "talk.mp4" this project uses.`; with a 12 s 1080×1920 video → `That file has a different shape from "talk.mp4".`; with a 12 s 1920×1080 video → `null`.
  - MissingMediaNotice (jsdom, memory storage with m2's file absent), Review Focus 5: the editor opens; the notice reads `Missing file: clip.mp4` with "Locate" and "Remove from project"; the preview and timeline still render. "Locate" with a 12 s replacement → m2's storage changes, the notice disappears, and "Undo" is still disabled. "Locate" with a 2 s replacement → the "shorter" message and the notice stays. "Remove from project" removes o1 and m2 as one undo step and the notice disappears; a missing media that nothing uses is not listed; with a clip `{m2: 0,2}` appended first, it also removes that clip, leaving segments `[{2,5},{8,10}]`. With m1 missing (every clip uses it) there is no "Remove from project"; with that m2 clip appended and m1 missing there is, and it leaves the m2 clip alone on the Video row. A copy rejecting with `new StorageError('no-space', 'Not enough free space to copy this file.')` shows "Not enough free space to copy this file."
  - previewPlayer (browser): a source whose URL returns 404 → `onSourceError` is called with that media id and a non-empty message, and `play()` does not reject.
- [ ] **Step 2:** Full check and browser check → fail. Implement. Run again → pass.
- [ ] **Step 3:** Add "If a file is missing" and "If something goes wrong" (where the diagnostics screen is and what to copy from it) to `docs/using-the-editor.md`.
- [ ] **Step 4:** Commit: `feat(editor): handle missing media with relinking and clear failure messages`.

### Task 14: Device proof

**Files:**
- Create: `scripts/proof-m1.mjs`, `docs/proofs/2026-12-milestone-1-editor.md`
- Modify: `docs/building.md` (how to run the script), `docs/adr/0006-media-and-project-storage.md` and `docs/adr/0002-webcodecs-mediabunny-rendering.md` (evidence), `README.md` (status)

**Interfaces:**
- Consumes: the built app; `SOCIAL_SYNC_AUTOMATION_PICKS`; WebView2 remote debugging (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`), as in the Milestone 0 proof; `playwright`'s `chromium.connectOverCDP`.
- Produces: `node scripts/proof-m1.mjs --base <16:9 recording, at least 2 minutes> --base2 <second video> --clip <video> --out <directory>`, which exits non-zero on any failed check and writes `m1-windows.mp4`, `description.txt` and `run.json` (step timings, export time, the diagnostics log) to the output directory.

- [ ] **Step 1:** Write the script. It starts `src-tauri/target/release/social-sync.exe` with the two environment variables (the pick queue holds the base, the second base and the clip, in that order), connects, and drives the interface by accessible name only: "New short" → wait for the editor → Reframe: "Fit with blur", Apply; Reframe: "Crop to fill", Apply → select "Video: Take 1", seek to 10 s, Split; seek to 20 s, Split; select "Video: Take 2", Delete → Undo, Redo → "Add video" (the second base), "Move earlier" on it, and Reframe: "Fit with blur", Apply for that clip → seek to 2 s, Overlay: choose the clip, set the credit to `Proof Channel`, set "Crop zoom" to 150, "Add to slot" → tap the selected overlay clip on the timeline again to clear the selection → Overlay again at the same playhead (the dialog is "Add overlay"), choosing the clip from "Recent on this device", "Add to slot"; assert that a row "Overlay 2" exists; select the first overlay and "Bring forward" → Text: "Title banner", words `Proof run`, Done → seek to 3 s and assert the preview canvas is not blank → Export → wait for "Your short is ready" → read the description text → copy the exported Blob out through the page and write `m1-windows.mp4` → quit; start the app again and assert the project is listed and reopens with three Video clips, two overlays on two rows and one title; assert the diagnostics log is empty.
- [ ] **Step 2:** `npm run tauri build`, then run the script with a real 16:9 recording of at least two minutes, a second real video of another size or orientation for `--base2`, and a third for `--clip`. Run `ffprobe -v error -show_entries stream=codec_name,profile,width,height,r_frame_rate,duration,sample_rate,channels -of compact m1-windows.mp4`. Expected: `h264`, `1080x1920`, `30/1`, `aac`, `48000`, 2 channels, both durations within 0.1 s of the project's length; `description.txt` is the project name, a blank line, `Clips used:` and `Proof Channel`.
- [ ] **Step 3:** By hand on Windows, in the same project: press "Save copy" and "Show in folder" (the script cannot drive native dialogs); play the saved file and confirm speech stays in step with the lips to the end; narrow the window below 900 px and confirm the phone layout appears.
- [ ] **Step 4:** Push; all `CI` and `Build` jobs green. Ask the maintainer to install the `.ipa` and fill in the checklist below on their iPhone, with screenshots of anything that differs from the mockup.

| iPhone check | Result |
|---|---|
| iPhone model and iOS version | |
| New short from a video shot upright on the phone: copy progress shown; preview upright | |
| New short from a 16:9 recording: Crop to fill, Fit with blur and Stacked each look right; dragging the windows works | |
| Timeline: select, scrub, split, trim both ends, delete, undo, redo with a finger | |
| Add a second video from the phone and move it earlier: the cut between the two files plays without a stall, with sound from both | |
| Overlay: add a video and a photo; set part, crop and credit; drag and resize on the preview | |
| Two, then four video overlays at the same moment: all play in the preview and in the export; a fifth is refused with the message; "Bring forward" / "Send backward" change which is on top | |
| Title and free text: add, restyle (Banner, Tape, Outline, Shadow), drag, resize | |
| Play: picture and sound in step; overlays appear at the right time | |
| Export a project of at least 60 s: time taken; step and percentage if it stalled | |
| Result plays in the sheet; "Share" → "Save Video"; plays with sound in Photos; lips in step at the end | |
| Description shows the credit; "Copy" pastes correctly in Notes | |
| Switch to another app for 10 s during an export: what the sheet shows on return | |
| Close the app from the app switcher, reopen: the project is listed and opens as it was left | |
| "Developer: storage check" and "Developer: diagnostics" text | |
| Any picked video that was refused, and the message shown | |

- [ ] **Step 5:** Write `docs/proofs/2026-12-milestone-1-editor.md` in the form of the Milestone 0 proof: a status table (Windows, iOS, Android — "builds in CI; not proven on real hardware"), the Windows set-up, inputs, timings, `ffprobe` output and description, what the script does not cover, the iPhone table as filled in, and a "Known limits" list (export length caps; at most four overlays at once; overlay sound not mixed; storage use of copied media on phones; anything the iPhone run found). Add the iOS storage evidence to ADR 0006 and what the run showed about sound on the tested iOS version to ADR 0002; its open decision about iOS versions without `AudioDecoder` stays open, with the `audio-undecodable` warning as the behaviour until the maintainer decides.
- [ ] **Step 6:** Commit: `docs: record the milestone 1 editor proof`.

---

## Plan-time findings

Checked against the installed sources (`tauri` 2.13.1, `wry` 0.58.2, `mediabunny` 1.66.7), the Tauri v2 documentation and the mockup on 2026-12-13. Decisions 2–7 stand, tightened by findings 1–8. Decision 1 was changed by the maintainer on 2026-12-13 (findings 9 and 10). Findings 11 and 12 are smaller places where the mockup, the spec and the decisions differ, for the maintainer to confirm; 13 records what was checked about playback on phones.

1. **The asset protocol does serve byte ranges.** `tauri/src/protocol/asset.rs` answers a `Range` request with `206`, `Content-Range` and at most 1 024 000 bytes, exposes `Content-Range` to cross-origin `fetch`, and sets `Access-Control-Allow-Origin` to the window's origin. A request without `Range` reads the whole file into memory, so nothing in the app may fetch a video without one. Mediabunny's `UrlSource` always sends `Range` and continues after a short response, so it works against this unchanged (`tests/support/assetSim.ts` reproduces the behaviour for the tests). It needs the `protocol-asset` Cargo feature, `assetProtocol.enable`, a scope, and `asset:` / `http://asset.localhost` in `img-src`, `media-src` and `connect-src`.
2. **Android is the weak point, and nobody can test it.** A Tauri discussion (tauri-apps discussions 12243) reports later range requests failing in the Android web view, unresolved and attributed to the web view. Decision 4 is therefore built with two read transports from the start: Mediabunny reads through `media_read` on Android (`transportFor`), and through the URL elsewhere. `<video>` playback on Android still depends on the asset URL; if it fails on real hardware the next step is a loopback HTTP server in the Rust core, recorded in ADR 0006 and not built now.
3. **If the iPhone storage check fails** (`video-element` or `mediabunny-url`): switch `transportFor('ios')` to `'ipc'` for Mediabunny, and for `<video>` replace the asset URL with a Rust-registered URI scheme (`register_asynchronous_uri_scheme_protocol`) that streams ranges without the 1 MB cap and always sends `Accept-Ranges`; `Storage.accessMedia` is the only place that changes.
4. **Android has no raw request bodies.** Tauri's IPC script never uses the custom protocol on Android, so each copied chunk is JSON-encoded. The copy still works but is slow; chunks are 1 MiB there. Picking through the dialog plugin and copying inside Rust is the documented improvement once someone has a device.
5. **No `ctx.filter` for the blurred background:** WebKit does not ship it, so the painter blurs by scaling down and up.
6. **Canvas tainting:** media comes from a different origin than the page. The preview only draws, so its `<video>` elements carry no `crossOrigin` attribute; everything that reads pixels or feeds the encoder (export frames, posters, source frames, images) comes from Mediabunny or from `fetch` + `createImageBitmap`, which are origin-clean.
7. **Export is held in memory** (decision 7 reuses `saveFile` and `navigator.share`, both of which take a Blob), hence the 5-minute phone and 15-minute desktop limits. Streaming the output to disk is the follow-up if longer videos are wanted.
8. **ADR 0002's open decision** (iOS versions without `AudioDecoder`) is not settled here: on such a device a video's sound cannot be read, the import says so, and the export is silent.
9. **Several videos in series, a reframe per clip** — maintainer decision, 2026-12-13, replacing decision 1's one base video and one reframe. The Video row is an ordered list of clips, each from any video in the media table and each with its own reframe, as the mockup's sample timeline and its "Reframe screen recording" sheet show. Clips are added with "Add video" and reordered with "Move earlier" / "Move later"; reordering by dragging is left for later. Adding a clip moves later overlays and texts by its length; reordering moves none.
10. **Several overlays at once, in layers** — maintainer decision, 2026-12-13, replacing the mockup's one overlay at a time. Up to `MAX_OVERLAY_LAYERS = 4` overlays show together, one timeline row per layer, ordered with "Bring forward" / "Send backward"; the limit exists because phones run only a few video decoders at once. The overlay crop stays the mockup's move-and-zoom 16:9 window rather than the spec's drawn rectangle (accepted); `crop` is stored as a rectangle, so a free rectangle could be added later without a migration.
11. **Desktop save.** The mockup's finished state says "Saved to Videos / Social Sync". Decision 7 (save through the dialog, then show in folder) is what is planned; nothing is written to disk until "Save copy" is pressed.
12. **Smaller choices where the mockup goes beyond the spec or the plan departs from it:** the "Dark" fit background, "Show for" chips, toasts with Undo, apply/cancel sheets and the desktop clip panel are in the mockup and are planned; stacked mode is two equal halves as the mockup draws it; the timeline fits its width with no zoom control or thumbnails, as in the mockup; free text uses the same font and size as titles and is resized with corner handles (the mockup's hint says pinch, and shows it smaller); the export step list names this milestone's real steps; stacked mode's "Second part" / "Blurred copy" chips are not in the mockup (the spec asks for the choice; they follow its fit-mode background chips); file access lives in `src-tauri/src/storage/` where the spec's sketch says `media/`; the mockup's slot (950×535 at 65, 163) differs slightly from `ABOVE_HEAD_SLOT`, which is kept.

13. **Playback without a tap, and how many videos at once.** wry 0.58.2 sets `mediaTypesRequiringUserActionForPlayback` to none on iOS when its `autoplay` attribute is on (`wry-0.58.2/src/wkwebview/mod.rs`, lines 434–437); the attribute defaults to `true` (`src/lib.rs`, line 882) and `tauri-runtime-wry` never changes it; Android gets `setMediaPlaybackRequiresUserGesture(false)` the same way (`src/android/main_pipe.rs`, lines 208–213). So the next file's `<video>` and overlay videos can start, with sound, outside the Play tap, and the player does not have to prime every element inside it. What cannot be checked without the device is how many videos iOS decodes at once: the worst case here is the playing clip, a pre-rolled next clip and four overlays in the preview (six `<video>` elements, and up to ten for a moment when the next clip and four more overlays are being pre-rolled) and one clip plus four overlays in the export (five WebCodecs decoders). Task 14's iPhone checklist measures it; if fewer work, `MAX_OVERLAY_LAYERS` is one constant to lower.
