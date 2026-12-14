// A property test of the editor's reducer: long random sequences of edits, shaped as the editor's
// controls dispatch them (drags, sheet sessions, undo and redo, relinking), must only ever give
// projects that the loader reads back strictly, with nothing to repair. The loader's tolerance is
// for files already written, not an allowance for the reducer.
import { describe, expect, it } from 'vitest';
import { overlayRoom, type EditAction, type ItemRef } from './edits';
import {
  editorReducer,
  initialEditorState,
  type EditorAction,
  type EditorState,
} from './editorState';
import { defaultOverlay, defaultText, moveFrame, resizeFrame, textRangeFor } from './items';
import { defaultMusic } from './music';
import { defaultReframe, moveCrop, reframeFor, zoomCrop } from './reframe';
import {
  mediaDisplaySize,
  newProject,
  parseProject,
  type MediaEntry,
  type Project,
} from './schema';
import { MIN_CLIP_SECONDS, segmentStart, totalDuration } from './timeline';

/** The seed of the random sequences; fixed, so a failure can be run again. */
const SEED = 20261214;
/** How many sequences run, each from a new project. */
const SEQUENCES = 400;
/** How many UI steps each sequence takes; a drag or a sheet session is one step of several actions. */
const STEPS = 150;
/** How many steps of every other sequence only split clips and add overlays, to crowd it first. */
const BUSY_STEPS = 24;

/**
 * Makes a seeded random number generator (mulberry32).
 *
 * @param seed - The seed.
 * @returns A function giving numbers in [0, 1).
 */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Makes a video media entry; the test's lengths are odd and unrounded, as real files' are.
 *
 * @param id - The media id.
 * @param durationSeconds - Its length.
 * @param width - Its coded width.
 * @param height - Its coded height.
 * @returns The entry.
 */
function video(id: string, durationSeconds: number, width: number, height: number): MediaEntry {
  return {
    id,
    kind: 'video',
    name: `${id}.mp4`,
    durationSeconds,
    codedSize: { width, height },
    rotation: 0,
    hasAudio: true,
    storage: { kind: 'stored', file: `${id}.mp4` },
  };
}

const BASE = video('m1', 93.4166, 1920, 1080);
const PORTRAIT = video('m2', 15.0333, 1080, 1920);
const BROLL = video('m3', 20.02, 1920, 1080);
const SHORT_BROLL = video('m4', 3.7, 1920, 1080);
/** Shorter than a clip may be: adding it as a clip or an overlay must change nothing. */
const TINY = video('m5', 0.133, 1920, 1080);
/** Makes an audio media entry, as importing a music file does. */
function audio(id: string, durationSeconds: number): MediaEntry {
  return {
    id,
    kind: 'audio',
    name: `${id}.mp3`,
    durationSeconds,
    codedSize: { width: 1, height: 1 },
    rotation: 0,
    hasAudio: true,
    storage: { kind: 'stored', file: `${id}.mp3` },
  };
}

const TRACK = audio('a1', 47.3333);
const SHORT_TRACK = audio('a2', 6.1);
const IMAGE: MediaEntry = {
  id: 'img',
  kind: 'image',
  name: 'card.png',
  durationSeconds: 0,
  codedSize: { width: 1600, height: 900 },
  rotation: 0,
  hasAudio: false,
  storage: { kind: 'stored', file: 'img.png' },
};

/**
 * Tells whether a project, written out and read back as autosave and the loader do, is valid
 * strictly: the loader accepts it and has nothing to repair.
 *
 * @param project - The project.
 * @returns `null` when it is, otherwise the loader's message.
 */
function strictProblem(project: Project): string | null {
  const parsed = parseProject(JSON.parse(JSON.stringify(project)));
  if (!parsed.ok) {
    return parsed.message;
  }
  return parsed.repairs.length > 0 ? `needed repair: ${parsed.repairs.join('; ')}` : null;
}

/** One UI step: a label for the report and the actions it dispatches, in order. */
interface Step {
  kind: string;
  actions: EditorAction[];
}

/**
 * Builds random UI-shaped steps for a project, as the editor's controls dispatch them.
 *
 * @param rnd - The random source.
 * @returns A function from the editor state to the next step; with `busy`, the step only splits
 *   clips or adds overlays, to build a project with many cuts and overlays side by side.
 */
function stepMaker(rnd: () => number): (state: EditorState, busy: boolean) => Step {
  let n = 0;
  const id = (): string => `x${String((n += 1))}`;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)] as T;
  const edit = (action: EditAction): EditorAction => ({ type: 'edit', action });
  /** A drag offset: mostly small, sometimes far enough to hit whatever stops it. */
  const delta = (): number => (rnd() < 0.25 ? pick([-1, 1]) * 200 : (rnd() - 0.5) * 8);

  /**
   * A timeline drag as `Timeline` dispatches it: each move re-applies the edit to the project as
   * the drag began; it ends or is cancelled.
   */
  const drag = (kind: string, moves: (() => EditAction)[]): Step => {
    const actions: EditorAction[] = [{ type: 'gestureStart' }];
    for (const move of moves) {
      actions.push({ type: 'gestureCancel' }, { type: 'gestureStart' }, edit(move()));
    }
    actions.push({ type: rnd() < 0.85 ? 'gestureEnd' : 'gestureCancel' });
    return { kind, actions };
  };
  /** A sheet session: the gesture opens as the sheet does, then ends (Done) or is cancelled. */
  const sheet = (kind: string, edits: EditAction[]): Step => ({
    kind,
    actions: [
      { type: 'gestureStart' },
      ...edits.map(edit),
      { type: rnd() < 0.8 ? 'gestureEnd' : 'gestureCancel' },
    ],
  });
  const moves = <T>(make: () => T): T[] => Array.from({ length: 1 + Math.floor(rnd() * 4) }, make);

  return (state, busy) => {
    const project = state.present;
    const duration = totalDuration(project.segments);
    const time = rnd() * duration;
    const items: ItemRef[] = [
      ...project.overlays.map((o) => ({ track: 'overlay' as const, id: o.id })),
      ...project.texts.map((t) => ({ track: 'text' as const, id: t.id })),
    ];
    const clipIndex = Math.floor(rnd() * project.segments.length);
    const overlay = project.overlays.length > 0 ? pick(project.overlays) : null;
    const text = project.texts.length > 0 ? pick(project.texts) : null;
    // Weighted towards the edits that move edges against limits: trims, moves and "Part to use".
    const kind = busy
      ? pick(['splitClip', 'addOverlay'] as const)
      : pick([
          'addClip',
          'splitClip',
          'trimClipStart',
          'trimClipEnd',
          'trimClipEnd',
          'deleteClip',
          'moveClip',
          'addOverlay',
          'addOverlay',
          'moveItem',
          'moveItem',
          'moveItem',
          'trimItemStart',
          'trimItemStart',
          'trimItemEnd',
          'trimItemEnd',
          'splitItem',
          'resizeOverlay',
          'moveOverlayFrame',
          'cropOverlay',
          'layer',
          'setPart',
          'setPart',
          'addText',
          'editText',
          'deleteItem',
          'addMusic',
          'addMusic',
          'moveMusic',
          'moveMusic',
          'moveMusic',
          'trimMusicStart',
          'trimMusicStart',
          'trimMusicEnd',
          'trimMusicEnd',
          'splitMusic',
          'editMusic',
          'deleteMusic',
          'setMix',
          'toggleOverlaySound',
          'reframe',
          'undo',
          'undo',
          'redo',
          'relink',
          'removeMedia',
          'rename',
        ] as const);
    switch (kind) {
      case 'addClip': {
        const media = pick([BASE, PORTRAIT, BROLL, TINY]);
        return {
          kind,
          actions: [
            edit({
              type: 'addClip',
              index: rnd() < 0.5 ? project.segments.length : clipIndex + 1,
              media,
              segment: {
                id: id(),
                mediaId: media.id,
                sourceStart: 0,
                sourceEnd: media.durationSeconds,
                reframe: defaultReframe(mediaDisplaySize(media)),
              },
            }),
          ],
        };
      }
      case 'splitClip': {
        // At the playhead, sometimes right beside a cut.
        const start = segmentStart(project.segments, clipIndex);
        const at = rnd() < 0.3 ? start + pick([0.2, 0.2 + 1 / 60, 0.19, 0.21]) : time;
        return {
          kind,
          actions: [
            edit({
              type: 'split',
              target: { track: 'video', index: clipIndex },
              time: at,
              newId: id(),
            }),
          ],
        };
      }
      case 'trimClipStart':
      case 'trimClipEnd': {
        const edge = kind === 'trimClipStart' ? 'start' : 'end';
        const segment = project.segments[clipIndex];
        if (!segment) {
          return { kind, actions: [] };
        }
        const from = edge === 'start' ? segment.sourceStart : segment.sourceEnd;
        return drag(
          kind,
          moves(() => () => ({ type: 'trim', index: clipIndex, edge, sourceTime: from + delta() })),
        );
      }
      case 'deleteClip':
        return {
          kind,
          actions: [edit({ type: 'delete', target: { track: 'video', index: clipIndex } })],
        };
      case 'moveClip':
        return {
          kind,
          actions: [
            edit({ type: 'moveClip', index: clipIndex, direction: pick([-1, 1] as const) }),
          ],
        };
      case 'addOverlay': {
        const media = pick([BROLL, BROLL, SHORT_BROLL, IMAGE, TINY]);
        const made = defaultOverlay({
          id: id(),
          media,
          at: time,
          timelineDuration: duration,
          others: project.overlays,
        });
        return made
          ? sheet(kind, [{ type: 'addOverlay', overlay: made, media }])
          : { kind, actions: [] };
      }
      case 'moveItem':
      case 'trimItemStart':
      case 'trimItemEnd': {
        if (items.length === 0) {
          return { kind, actions: [] };
        }
        // Mostly overlays, which have neighbours to run into.
        const overlays = items.filter((ref) => ref.track === 'overlay');
        const target = pick(overlays.length > 0 && rnd() < 0.75 ? overlays : items);
        const found =
          target.track === 'overlay'
            ? project.overlays.find((o) => o.id === target.id)
            : project.texts.find((t) => t.id === target.id);
        if (!found) {
          return { kind, actions: [] };
        }
        if (kind === 'moveItem') {
          return drag(
            kind,
            moves(() => () => ({ type: 'moveItem', target, start: found.start + delta() })),
          );
        }
        const edge = kind === 'trimItemStart' ? 'start' : 'end';
        const from = edge === 'start' ? found.start : found.end;
        return drag(
          kind,
          moves(() => () => ({ type: 'trimItem', target, edge, time: from + delta() })),
        );
      }
      case 'splitItem':
        return items.length > 0
          ? { kind, actions: [edit({ type: 'split', target: pick(items), time, newId: id() })] }
          : { kind, actions: [] };
      case 'resizeOverlay':
      case 'moveOverlayFrame': {
        if (!overlay) {
          return { kind, actions: [] };
        }
        const { frame } = overlay;
        return {
          kind,
          actions: [
            { type: 'gestureStart' },
            ...moves(() =>
              edit({
                type: 'updateOverlay',
                id: overlay.id,
                patch: {
                  frame:
                    kind === 'resizeOverlay'
                      ? resizeFrame(frame, pick(['nw', 'ne', 'sw', 'se'] as const), delta() * 100)
                      : moveFrame(frame, delta() * 100, delta() * 100),
                },
              }),
            ),
            { type: rnd() < 0.85 ? 'gestureEnd' : 'gestureCancel' },
          ],
        };
      }
      case 'cropOverlay': {
        if (!overlay) {
          return { kind, actions: [] };
        }
        const media = project.media.find((m) => m.id === overlay.mediaId);
        if (!media) {
          return { kind, actions: [] };
        }
        const aspect = overlay.frame.width / overlay.frame.height;
        const crop =
          rnd() < 0.5
            ? moveCrop(overlay.crop, rnd() - 0.5, rnd() - 0.5)
            : zoomCrop(mediaDisplaySize(media), aspect, overlay.crop, 1 + rnd() * 2);
        return sheet(kind, [{ type: 'updateOverlay', id: overlay.id, patch: { crop } }]);
      }
      case 'layer':
        return overlay
          ? {
              kind,
              actions: [
                edit({
                  type: 'setOverlayLayer',
                  id: overlay.id,
                  direction: pick([-1, 1] as const),
                }),
              ],
            }
          : { kind, actions: [] };
      case 'setPart': {
        // The "Part to use" range slider: a start in the source, a length from the minimum to
        // the room the overlay has, sometimes pushed to either end.
        const media = overlay && project.media.find((m) => m.id === overlay.mediaId);
        if (!overlay || media?.kind !== 'video') {
          return { kind, actions: [] };
        }
        const room = overlayRoom(project, overlay.id);
        const edits = moves((): EditAction => {
          const length = Math.min(Math.max(MIN_CLIP_SECONDS, rnd() * room), media.durationSeconds);
          const start = pick([0, media.durationSeconds - length, rnd() * media.durationSeconds]);
          return {
            type: 'updateOverlay',
            id: overlay.id,
            patch: { sourceStart: start, end: overlay.start + length },
          };
        });
        return sheet(kind, edits);
      }
      case 'addText': {
        const made = defaultText({
          id: id(),
          role: pick(['title', 'text'] as const),
          at: time,
          timelineDuration: duration,
        });
        return sheet(kind, [
          { type: 'addText', text: made },
          { type: 'updateText', id: made.id, patch: { text: 'Hello' } },
        ]);
      }
      case 'editText': {
        if (!text) {
          return { kind, actions: [] };
        }
        const range = textRangeFor(
          pick(['three-seconds', 'overlay-end', 'whole-video'] as const),
          project,
          text,
          time,
        );
        return sheet(kind, [
          { type: 'updateText', id: text.id, patch: { text: 'Edited', styleId: 'outline' } },
          ...(range ? [{ type: 'updateText' as const, id: text.id, patch: range }] : []),
          {
            type: 'updateText',
            id: text.id,
            patch: { center: { x: rnd() * 1300 - 100, y: rnd() * 2100 - 100 }, scale: rnd() * 4 },
          },
        ]);
      }
      case 'deleteItem':
        return items.length > 0
          ? { kind, actions: [edit({ type: 'delete', target: pick(items) })] }
          : { kind, actions: [] };
      case 'addMusic': {
        const media = pick([TRACK, SHORT_TRACK]);
        const made = defaultMusic({
          id: id(),
          media,
          music: project.music,
          duration,
          playhead: time,
        });
        return made
          ? sheet(kind, [{ type: 'addMusic', music: made, media }])
          : { kind, actions: [] };
      }
      case 'moveMusic':
      case 'trimMusicStart':
      case 'trimMusicEnd': {
        if (project.music.length === 0) {
          return { kind, actions: [] };
        }
        const found = pick(project.music);
        const target = { track: 'music' as const, id: found.id };
        if (kind === 'moveMusic') {
          return drag(
            kind,
            moves(() => () => ({ type: 'moveItem', target, start: found.start + delta() })),
          );
        }
        const edge = kind === 'trimMusicStart' ? 'start' : 'end';
        const from = edge === 'start' ? found.start : found.end;
        return drag(
          kind,
          moves(() => () => ({ type: 'trimItem', target, edge, time: from + delta() })),
        );
      }
      case 'splitMusic':
        return project.music.length > 0
          ? {
              kind,
              actions: [
                edit({
                  type: 'split',
                  target: { track: 'music', id: pick(project.music).id },
                  time,
                  newId: id(),
                }),
              ],
            }
          : { kind, actions: [] };
      case 'editMusic': {
        if (project.music.length === 0) {
          return { kind, actions: [] };
        }
        const found = pick(project.music);
        return sheet(kind, [
          {
            type: 'updateMusic',
            id: found.id,
            patch: { credit: `Credit ${id()}`, fadeIn: delta(), fadeOut: rnd() * 5 },
          },
        ]);
      }
      case 'deleteMusic':
        return project.music.length > 0
          ? {
              kind,
              actions: [
                edit({ type: 'delete', target: { track: 'music', id: pick(project.music).id } }),
              ],
            }
          : { kind, actions: [] };
      case 'setMix':
        // A slider drag, now and then past either end of its range.
        return drag(
          kind,
          moves(() => (): EditAction => ({
            type: 'setMix',
            patch: {
              [pick(['voice', 'overlays', 'music'] as const)]: (rnd() - 0.1) * 1.8,
              ...(rnd() < 0.3 ? { duck: rnd() < 0.5 } : {}),
            },
          })),
        );
      case 'toggleOverlaySound':
        return overlay
          ? sheet(kind, [
              { type: 'updateOverlay', id: overlay.id, patch: { muted: !overlay.muted } },
            ])
          : { kind, actions: [] };
      case 'reframe': {
        const segment = project.segments[clipIndex];
        const media = segment && project.media.find((m) => m.id === segment.mediaId);
        if (!media) {
          return { kind, actions: [] };
        }
        const display = mediaDisplaySize(media);
        let reframe = reframeFor(pick(['fill', 'fit', 'stacked'] as const), display);
        if (reframe.mode === 'fill') {
          const moved = moveCrop(reframe.crop, rnd() - 0.5, rnd() - 0.5);
          reframe = { mode: 'fill', crop: zoomCrop(display, 1080 / 1920, moved, 1 + rnd()) };
        }
        return sheet(kind, [{ type: 'setReframe', index: clipIndex, reframe }]);
      }
      case 'undo':
      case 'redo':
        return { kind, actions: [{ type: kind }] };
      case 'relink': {
        // A replacement found by Relink: same shape, at least as long as the old file.
        const media = pick(project.media);
        return {
          kind,
          actions: [
            {
              type: 'relink',
              mediaId: media.id,
              replacement: {
                ...media,
                id: id(),
                name: `found-${media.name}`,
                durationSeconds: media.durationSeconds + (media.kind === 'image' ? 0 : rnd() * 3),
                storage: { kind: 'stored', file: `${id()}.bin` },
              },
            },
          ],
        };
      }
      case 'removeMedia':
        return { kind, actions: [edit({ type: 'removeMedia', mediaId: pick(project.media).id })] };
      case 'rename':
        return { kind, actions: [edit({ type: 'rename', name: `Name ${id()}` })] };
    }
  };
}

describe('the editor reducer, under random UI-shaped edits', () => {
  it('only ever makes projects the loader accepts without repair', () => {
    const rnd = seeded(SEED);
    const next = stepMaker(rnd);
    /** For each step kind: how often it ran, and how often it changed the project. */
    const seen = new Map<string, { ran: number; changed: number }>();
    /** The failures, by step kind and the loader's message with its numbers masked. */
    const failures = new Map<string, number>();
    /** The projects already checked: undo, redo and gestures bring the same objects back. */
    const checked = new WeakSet<Project>();
    let steps = 0;
    for (let sequence = 0; sequence < SEQUENCES; sequence += 1) {
      let state = initialEditorState(
        newProject({ id: 'p1', name: 'Short', base: BASE, clipId: 's1', now: 0 }),
      );
      for (let k = 0; k < STEPS; k += 1) {
        const step = next(state, sequence % 2 === 1 && k < BUSY_STEPS);
        const before = state.present;
        let problem: string | null = null;
        for (const action of step.actions) {
          state = editorReducer(state, action);
          // The project, and what autosave writes: the snapshot while a gesture is open.
          for (const project of [state.present, state.gesture]) {
            if (project && !checked.has(project)) {
              checked.add(project);
              problem ??= strictProblem(project);
            }
          }
          if (problem !== null) {
            break;
          }
        }
        steps += 1;
        const tally = seen.get(step.kind) ?? { ran: 0, changed: 0 };
        tally.ran += 1;
        tally.changed += state.present === before ? 0 : 1;
        seen.set(step.kind, tally);
        if (problem !== null) {
          const key = `${step.kind}: ${problem.replace(/\d+(\.\d+)?(e-?\d+)?/g, 'N').slice(0, 120)}`;
          failures.set(key, (failures.get(key) ?? 0) + 1);
          break;
        }
      }
    }
    expect([...failures].map(([key, count]) => `${String(count)} x ${key}`)).toEqual([]);
    // Every one of the 34 kinds of step ran, and each changed the project at least once.
    expect(seen.size).toBe(34);
    for (const [kind, tally] of seen) {
      expect.soft(tally.changed, kind).toBeGreaterThan(0);
    }
    expect(steps).toBe(SEQUENCES * STEPS);
    // About 2.5 s here (60 000 steps, some 214 000 actions); the limit leaves room for a slower
    // machine.
  }, 30_000);
});
