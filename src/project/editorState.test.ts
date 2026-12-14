import { describe, expect, it } from 'vitest';
import { defined } from './testHelpers';
import { applyEdit, overlayRoom, type EditAction } from './edits';
import {
  editorReducer,
  HISTORY_LIMIT,
  initialEditorState,
  type EditorAction,
  type EditorState,
} from './editorState';
import { ABOVE_HEAD_SLOT } from './layout';
import { sampleProject } from './sampleProject';
import { defaultReframe } from './reframe';
import {
  parseProject,
  type MediaEntry,
  type OverlayItem,
  type Project,
  type Segment,
} from './schema';

const reframe = defaultReframe({ width: 1920, height: 1080 });
const o1 = defined(sampleProject().overlays[0]);

/** A second overlay of m3. */
function overlay(id: string, layer: number, start: number, end: number): OverlayItem {
  return { ...o1, id, mediaId: 'm3', layer, start, end, sourceStart: 0 };
}

/** A copy of the sample project with extra overlays. */
function withOverlays(...extra: OverlayItem[]): Project {
  const project = sampleProject();
  return { ...project, overlays: [...project.overlays, ...extra] };
}

/** The `[sourceStart, sourceEnd]` pairs of a project's segments. */
function ranges(project: Project): [string, number, number][] {
  return project.segments.map((s) => [s.mediaId, s.sourceStart, s.sourceEnd]);
}

/** Looks an overlay up by id. */
function overlayOf(project: Project, id: string): OverlayItem {
  return defined(project.overlays.find((o) => o.id === id));
}

const m2Clip: Segment = { id: 's3', mediaId: 'm2', sourceStart: 0, sourceEnd: 2, reframe };

describe('applyEdit: Video row', () => {
  it('trims a clip and ripples the removed range', () => {
    const result = applyEdit(sampleProject(), {
      type: 'trim',
      index: 0,
      edge: 'end',
      sourceTime: 4,
    });
    expect(ranges(result)).toEqual([
      ['m1', 2, 4],
      ['m1', 8, 10],
    ]);
    expect(result.overlays[0]).toMatchObject({ start: 1, end: 2 });
    expect(result.texts[0]).toMatchObject({ start: 0, end: 4 });
  });

  it('inserts time when a trim lengthens a clip', () => {
    const result = applyEdit(sampleProject(), {
      type: 'trim',
      index: 0,
      edge: 'start',
      sourceTime: 1,
    });
    expect(result.overlays[0]).toMatchObject({ start: 2, end: 4 });
  });

  it('deletes a clip, rippling its range', () => {
    const result = applyEdit(sampleProject(), {
      type: 'delete',
      target: { track: 'video', index: 0 },
    });
    expect(ranges(result)).toEqual([['m1', 8, 10]]);
    expect(result.overlays).toEqual([]);
    expect(result.texts[0]).toMatchObject({ start: 0, end: 2 });
  });

  it('splits without moving overlays, and ignores a split near an edge', () => {
    const project = sampleProject();
    const split = applyEdit(project, {
      type: 'split',
      target: { track: 'video', index: 0 },
      time: 1,
      newId: 's9',
    });
    expect(split.segments).toHaveLength(3);
    expect(split.overlays).toEqual(project.overlays);
    const near = applyEdit(project, {
      type: 'split',
      target: { track: 'video', index: 0 },
      time: 0.1,
      newId: 's9',
    });
    expect(near).toBe(project);
  });

  it('sets the reframe of one clip only, and a later split keeps it', () => {
    const fit = { mode: 'fit', background: 'blur' } as const;
    const project = applyEdit(sampleProject(), { type: 'setReframe', index: 1, reframe: fit });
    expect(defined(project.segments[1]).reframe).toEqual(fit);
    expect(defined(project.segments[0]).reframe).toEqual(reframe);
    const split = applyEdit(project, {
      type: 'split',
      target: { track: 'video', index: 1 },
      time: 4,
      newId: 's9',
    });
    expect(split.segments.slice(1).map((s) => s.reframe)).toEqual([fit, fit]);
  });

  it('adds a clip at the front, rippling items', () => {
    const result = applyEdit(sampleProject(), {
      type: 'addClip',
      segment: m2Clip,
      media: defined(sampleProject().media[1]),
      index: 0,
    });
    expect(ranges(result)).toEqual([
      ['m2', 0, 2],
      ['m1', 2, 5],
      ['m1', 8, 10],
    ]);
    expect(result.overlays[0]).toMatchObject({ start: 3, end: 5 });
    expect(result.texts[0]).toMatchObject({ start: 2, end: 7 });
  });

  it('adds a clip at the end without moving items, and adds new media', () => {
    const m5: MediaEntry = { ...defined(sampleProject().media[1]), id: 'm5', name: 'new.mp4' };
    const result = applyEdit(sampleProject(), {
      type: 'addClip',
      segment: { ...m2Clip, mediaId: 'm5' },
      media: m5,
      index: 2,
    });
    expect(result.segments).toHaveLength(3);
    expect(result.overlays).toEqual(sampleProject().overlays);
    expect(result.texts[0]).toMatchObject({ start: 0, end: 5 });
    expect(result.media.map((m) => m.id)).toContain('m5');
  });

  it('moves a clip without moving items', () => {
    const project = sampleProject();
    const result = applyEdit(project, { type: 'moveClip', index: 1, direction: -1 });
    expect(ranges(result)).toEqual([
      ['m1', 8, 10],
      ['m1', 2, 5],
    ]);
    expect(result.overlays).toEqual(project.overlays);
    expect(result.texts).toEqual(project.texts);
    expect(applyEdit(project, { type: 'moveClip', index: 0, direction: -1 })).toBe(project);
  });

  it('removes media with its clips and overlays, but never the last clip', () => {
    const project = sampleProject();
    const without = applyEdit(project, { type: 'removeMedia', mediaId: 'm2' });
    expect(without.overlays).toEqual([]);
    expect(without.media.some((m) => m.id === 'm2')).toBe(false);
    expect(applyEdit(project, { type: 'removeMedia', mediaId: 'm1' })).toBe(project);

    const added = applyEdit(project, {
      type: 'addClip',
      segment: m2Clip,
      media: defined(project.media[1]),
      index: 2,
    });
    const removed = applyEdit(added, { type: 'removeMedia', mediaId: 'm2' });
    expect(ranges(removed)).toEqual([
      ['m1', 2, 5],
      ['m1', 8, 10],
    ]);
    expect(removed.overlays).toEqual([]);
  });
});

describe('applyEdit: items', () => {
  it('splits an overlay, advancing the source start of the copy', () => {
    const result = applyEdit(sampleProject(), {
      type: 'split',
      target: { track: 'overlay', id: 'o1' },
      time: 2,
      newId: 'o9',
    });
    expect(overlayOf(result, 'o1')).toMatchObject({ start: 1, end: 2, sourceStart: 4 });
    expect(overlayOf(result, 'o9')).toMatchObject({
      start: 2,
      end: 3,
      sourceStart: 5,
      layer: 0,
      credit: 'Channel A',
    });
  });

  it('trims an overlay start, moving the source start with it', () => {
    const result = applyEdit(sampleProject(), {
      type: 'trimItem',
      target: { track: 'overlay', id: 'o1' },
      edge: 'start',
      time: 2,
    });
    expect(overlayOf(result, 'o1')).toMatchObject({ start: 2, end: 3, sourceStart: 5 });
  });

  it('keeps a trimmed end inside the timeline', () => {
    const result = applyEdit(sampleProject(), {
      type: 'trimItem',
      target: { track: 'overlay', id: 'o1' },
      edge: 'end',
      time: 9,
    });
    expect(overlayOf(result, 'o1').end).toBe(5);
  });

  it('keeps the length when moving and stops at both ends', () => {
    const move = (start: number) =>
      overlayOf(
        applyEdit(sampleProject(), {
          type: 'moveItem',
          target: { track: 'overlay', id: 'o1' },
          start,
        }),
        'o1',
      );
    expect(move(2.5)).toMatchObject({ start: 2.5, end: 4.5, sourceStart: 4 });
    expect(move(4)).toMatchObject({ start: 3, end: 5 });
    expect(move(-1)).toMatchObject({ start: 0, end: 2 });
  });

  it('stops an overlay at its neighbour on the same layer', () => {
    const project = withOverlays(overlay('o2', 0, 3.5, 4.5));
    const trimmed = applyEdit(project, {
      type: 'trimItem',
      target: { track: 'overlay', id: 'o1' },
      edge: 'end',
      time: 4,
    });
    expect(overlayOf(trimmed, 'o1').end).toBe(3.5);
    const moved = applyEdit(project, {
      type: 'moveItem',
      target: { track: 'overlay', id: 'o1' },
      start: 2,
    });
    expect(overlayOf(moved, 'o1')).toMatchObject({ start: 1.5, end: 3.5 });
  });

  it('ignores neighbours on other layers', () => {
    const project = withOverlays(overlay('o2', 1, 3.5, 4.5));
    const trimmed = applyEdit(project, {
      type: 'trimItem',
      target: { track: 'overlay', id: 'o1' },
      edge: 'end',
      time: 4,
    });
    expect(overlayOf(trimmed, 'o1').end).toBe(4);
  });

  it('keeps a video overlay no longer than its source', () => {
    const result = applyEdit(sampleProject(), {
      type: 'trimItem',
      target: { track: 'overlay', id: 'o1' },
      edge: 'end',
      time: 5,
    });
    // m2 is 8 s long and o1 starts its source at 4 s, so it can run for 4 s at most.
    expect(overlayOf(result, 'o1').end).toBe(5);
    const longer = applyEdit(
      { ...sampleProject(), overlays: [{ ...o1, sourceStart: 6 }] },
      { type: 'trimItem', target: { track: 'overlay', id: 'o1' }, edge: 'end', time: 5 },
    );
    expect(overlayOf(longer, 'o1').end).toBe(3);
  });

  it('adds an overlay unless it overlaps another on its layer', () => {
    const project = sampleProject();
    const m3 = defined(project.media[2]);
    expect(
      applyEdit(project, { type: 'addOverlay', overlay: overlay('o2', 0, 2, 4), media: m3 }),
    ).toBe(project);
    const added = applyEdit(project, {
      type: 'addOverlay',
      overlay: overlay('o2', 1, 2, 4),
      media: m3,
    });
    expect(added.overlays).toHaveLength(2);
  });

  it('adds missing media with an overlay', () => {
    const project = sampleProject();
    const m6: MediaEntry = { ...defined(project.media[2]), id: 'm6', name: 'x.png' };
    const added = applyEdit(project, {
      type: 'addOverlay',
      overlay: { ...overlay('o2', 1, 2, 4), mediaId: 'm6' },
      media: m6,
    });
    expect(added.media.map((m) => m.id)).toContain('m6');
  });

  it('updates an overlay and a text, and deletes a text', () => {
    const project = sampleProject();
    const frame = { ...ABOVE_HEAD_SLOT, x: 100 };
    const updated = applyEdit(project, {
      type: 'updateOverlay',
      id: 'o1',
      patch: { frame, credit: 'B' },
    });
    expect(overlayOf(updated, 'o1')).toMatchObject({ frame, credit: 'B' });
    const text = applyEdit(project, { type: 'updateText', id: 't1', patch: { text: 'NEWS' } });
    expect(defined(text.texts[0]).text).toBe('NEWS');
    const added = applyEdit(project, {
      type: 'addText',
      text: { ...defined(project.texts[0]), id: 't2' },
    });
    expect(added.texts).toHaveLength(2);
    expect(
      applyEdit(project, { type: 'delete', target: { track: 'text', id: 't1' } }).texts,
    ).toEqual([]);
  });

  it('swaps layers', () => {
    const project = withOverlays(overlay('o2', 1, 2, 4));
    const result = applyEdit(project, { type: 'setOverlayLayer', id: 'o1', direction: 1 });
    expect(overlayOf(result, 'o1').layer).toBe(1);
    expect(overlayOf(result, 'o2').layer).toBe(0);
    expect(applyEdit(project, { type: 'setOverlayLayer', id: 'o1', direction: -1 })).toBe(project);
  });

  it('renames the project', () => {
    expect(applyEdit(sampleProject(), { type: 'rename', name: 'Other' }).name).toBe('Other');
  });
});

describe('editorReducer', () => {
  const edit = (action: EditAction): EditorAction => ({ type: 'edit', action });
  const rename = (name: string) => edit({ type: 'rename', name });

  /** Runs a list of actions from a fresh state. */
  function run(project: Project, ...actions: EditorAction[]): EditorState {
    return actions.reduce(editorReducer, initialEditorState(project));
  }

  it('undoes and redoes an edit', () => {
    const project = sampleProject();
    const done = run(project, rename('A'));
    expect(done.past).toHaveLength(1);
    const undone = editorReducer(done, { type: 'undo' });
    expect(undone.present).toBe(project);
    expect(undone.future).toHaveLength(1);
    expect(editorReducer(undone, { type: 'redo' }).present.name).toBe('A');
  });

  it('clears the redo list on a new edit', () => {
    const state = run(sampleProject(), rename('A'), { type: 'undo' }, rename('B'));
    expect(state.future).toEqual([]);
  });

  it('records a gesture as one step', () => {
    const state = run(
      sampleProject(),
      { type: 'gestureStart' },
      edit({ type: 'updateOverlay', id: 'o1', patch: { credit: 'a' } }),
      edit({ type: 'updateOverlay', id: 'o1', patch: { credit: 'ab' } }),
      edit({ type: 'updateOverlay', id: 'o1', patch: { credit: 'abc' } }),
      { type: 'gestureEnd' },
    );
    expect(state.past).toHaveLength(1);
    expect(defined(state.present.overlays[0]).credit).toBe('abc');
    expect(state.gesture).toBeNull();
  });

  it('restores the snapshot when a gesture is cancelled', () => {
    const project = sampleProject();
    const state = run(project, { type: 'gestureStart' }, rename('A'), { type: 'gestureCancel' });
    expect(state.present).toBe(project);
    expect(state.past).toEqual([]);
  });

  it('ignores undo, redo and a second start during a gesture', () => {
    const started = run(sampleProject(), rename('A'), { type: 'gestureStart' });
    expect(editorReducer(started, { type: 'undo' })).toBe(started);
    expect(editorReducer(started, { type: 'redo' })).toBe(started);
    expect(editorReducer(started, { type: 'gestureStart' })).toBe(started);
  });

  it('ignores gestureEnd and gestureCancel when none is open', () => {
    const state = run(sampleProject(), rename('A'));
    expect(editorReducer(state, { type: 'gestureEnd' })).toBe(state);
    expect(editorReducer(state, { type: 'gestureCancel' })).toBe(state);
  });

  it('adds no step for an unchanged gesture or a no-op edit', () => {
    const idle = run(sampleProject(), { type: 'gestureStart' }, { type: 'gestureEnd' });
    expect(idle.past).toEqual([]);
    const noop = run(sampleProject(), edit({ type: 'moveClip', index: 0, direction: -1 }));
    expect(noop.past).toEqual([]);
  });

  it('records a layer swap as one step that undo reverses', () => {
    const project = withOverlays(overlay('o2', 1, 2, 4));
    const swapped = run(project, edit({ type: 'setOverlayLayer', id: 'o1', direction: 1 }));
    expect(swapped.past).toHaveLength(1);
    const back = editorReducer(swapped, { type: 'undo' }).present;
    expect(overlayOf(back, 'o1').layer).toBe(0);
    expect(overlayOf(back, 'o2').layer).toBe(1);
  });

  it('caps the history', () => {
    const actions = Array.from({ length: HISTORY_LIMIT + 1 }, (_, i) => rename(`n${String(i)}`));
    expect(run(sampleProject(), ...actions).past).toHaveLength(HISTORY_LIMIT);
  });

  it('loads a project with empty history', () => {
    const state = run(sampleProject(), rename('A'), { type: 'load', project: sampleProject() });
    expect(state.past).toEqual([]);
    expect(state.future).toEqual([]);
  });

  it('relinks media everywhere, taking the found file name, without adding a step', () => {
    const replacement: MediaEntry = {
      ...defined(sampleProject().media[0]),
      id: 'other',
      name: 'other.mp4',
      durationSeconds: 12,
      storage: { kind: 'stored', file: 'x.mp4' },
    };
    const state = run(sampleProject(), rename('A'), rename('B'), {
      type: 'relink',
      mediaId: 'm1',
      replacement,
    });
    const all = [...state.past, state.present, ...state.future];
    for (const project of all) {
      const m1 = defined(project.media.find((m) => m.id === 'm1'));
      expect(m1.storage).toEqual({ kind: 'stored', file: 'x.mp4' });
      expect(m1.durationSeconds).toBe(12);
      expect(m1.name).toBe('other.mp4');
      expect(m1.id).toBe('m1');
    }
    expect(state.past).toHaveLength(2);
  });
});

describe('edits keep the project valid', () => {
  const target = { track: 'overlay', id: 'o1' } as const;

  /** Asserts that a project, written out and read back, passes the schema with nothing to repair. */
  function expectValid(project: Project): void {
    expect(parseProject(JSON.parse(JSON.stringify(project)))).toMatchObject({
      ok: true,
      repairs: [],
    });
  }

  it('clamps an updated overlay end to the timeline, the neighbour, the media and the minimum', () => {
    const update = (project: Project, end: number) =>
      overlayOf(applyEdit(project, { type: 'updateOverlay', id: 'o1', patch: { end } }), 'o1').end;
    expect(update(sampleProject(), 9)).toBe(5);
    expect(update(sampleProject(), 0)).toBe(1.2);
    expect(update(withOverlays(overlay('o2', 0, 3.5, 4.5)), 4)).toBe(3.5);
    const shortSource = { ...sampleProject(), overlays: [{ ...o1, sourceStart: 6 }] };
    expect(update(shortSource, 5)).toBe(3);
    expectValid(applyEdit(sampleProject(), { type: 'updateOverlay', id: 'o1', patch: { end: 9 } }));
  });

  it('clamps an updated source start to the media', () => {
    const update = (sourceStart: number) =>
      applyEdit(sampleProject(), { type: 'updateOverlay', id: 'o1', patch: { sourceStart } });
    // o1 lasts 2 s and m2 is 8 s long.
    expect(overlayOf(update(7), 'o1').sourceStart).toBe(6);
    expect(overlayOf(update(-3), 'o1').sourceStart).toBe(0);
    expectValid(update(7));
  });

  it('ignores an added overlay that would be invalid', () => {
    const project = sampleProject();
    const m3 = defined(project.media[2]);
    const add = (item: OverlayItem) =>
      applyEdit(project, { type: 'addOverlay', overlay: item, media: m3 });
    expect(add(overlay('a', 4, 2, 4))).toBe(project);
    expect(add(overlay('a', -1, 2, 4))).toBe(project);
    expect(add(overlay('a', 1, 3, 3))).toBe(project);
    expect(add(overlay('a', 1, 4, 6))).toBe(project);
    expect(add(overlay('a', 1, -1, 2))).toBe(project);
    expectValid(add(overlay('a', 1, 4, 5)));
  });

  it('ignores an added clip whose media is not a video', () => {
    const project = sampleProject();
    const image = defined(project.media[2]);
    const result = applyEdit(project, {
      type: 'addClip',
      segment: { ...m2Clip, mediaId: image.id },
      media: image,
      index: 0,
    });
    expect(result).toBe(project);
  });

  it('adds no step for a reframe equal to the current one', () => {
    const same = editorReducer(initialEditorState(sampleProject()), {
      type: 'edit',
      action: { type: 'setReframe', index: 0, reframe: structuredClone(reframe) },
    });
    expect(same.past).toEqual([]);
  });

  it('adds no step when a gesture ends where it began', () => {
    const project = sampleProject();
    const state = [
      { type: 'gestureStart' },
      { type: 'edit', action: { type: 'updateOverlay', id: 'o1', patch: { credit: 'x' } } },
      { type: 'edit', action: { type: 'updateOverlay', id: 'o1', patch: { credit: 'Channel A' } } },
      { type: 'gestureEnd' },
    ].reduce(
      (acc, action) => editorReducer(acc, action as EditorAction),
      initialEditorState(project),
    );
    expect(state.past).toEqual([]);
    expect(state.present).toBe(project);
  });

  it('clears the redo list when a gesture with a change ends', () => {
    const actions: EditorAction[] = [
      { type: 'edit', action: { type: 'rename', name: 'A' } },
      { type: 'undo' },
      { type: 'gestureStart' },
      { type: 'edit', action: { type: 'rename', name: 'B' } },
      { type: 'gestureEnd' },
    ];
    const state = actions.reduce(editorReducer, initialEditorState(sampleProject()));
    expect(state.future).toEqual([]);
    expect(state.past).toHaveLength(1);
  });

  it('limits a start trim so a video overlay keeps a source start of at least 0', () => {
    const project = { ...sampleProject(), overlays: [{ ...o1, sourceStart: 0.5 }] };
    const result = applyEdit(project, { type: 'trimItem', target, edge: 'start', time: 0 });
    expect(overlayOf(result, 'o1')).toMatchObject({ start: 0.5, sourceStart: 0 });
    expectValid(result);
  });

  // The four ways the final review found to save a project the loader then refused.

  it('keeps the source start at exactly 0, not a rounding error below, at the far left of a start trim', () => {
    // 0.8 - 0.3 is 0.5 but 0.3 + (0.5 - 0.8) is -5.6e-17.
    const project = {
      ...sampleProject(),
      overlays: [{ ...o1, start: 0.8, end: 1.3, sourceStart: 0.3 }],
    };
    const result = applyEdit(project, { type: 'trimItem', target, edge: 'start', time: 0 });
    expect(overlayOf(result, 'o1')).toMatchObject({ start: 0.5, sourceStart: 0 });
    expectValid(result);
  });

  it('keeps two overlays apart through two trims of the clip end between them', () => {
    // m1 is 60 s; clip 1 is its first 10 s. a is early in clip 1 and b spans the cut.
    const base = sampleProject();
    const project: Project = {
      ...base,
      media: base.media.map((m) => (m.id === 'm1' ? { ...m, durationSeconds: 60 } : m)),
      segments: [
        { id: 's1', mediaId: 'm1', sourceStart: 0, sourceEnd: 10, reframe },
        { id: 's2', mediaId: 'm1', sourceStart: 0, sourceEnd: 10, reframe },
      ],
      overlays: [overlay('a', 0, 1, 3), overlay('b', 0, 8, 12)],
      texts: [],
    };
    const trim = (p: Project, sourceTime: number) =>
      applyEdit(p, { type: 'trim', index: 0, edge: 'end', sourceTime });
    const once = trim(project, 3.6);
    expectValid(once);
    const twice = trim(once, 1.1);
    expect(overlayOf(twice, 'a').end).toBeLessThanOrEqual(overlayOf(twice, 'b').start);
    expectValid(twice);
  });

  it('stops a moved overlay exactly at its neighbour, not a rounding error into it', () => {
    // 1.7 - 0.6 is 1.1 but 1.1 + 0.6 is 1.7000000000000002.
    const project = withOverlays();
    project.overlays = [overlay('a', 0, 0, 0.6), overlay('b', 0, 1.7, 5)];
    const result = applyEdit(project, {
      type: 'moveItem',
      target: { track: 'overlay', id: 'a' },
      start: 4,
    });
    expect(overlayOf(result, 'a')).toMatchObject({ start: 1.1, end: 1.7 });
    expectValid(result);
  });

  it('refuses a clip, or a video overlay, from a video shorter than the minimum', () => {
    const project = sampleProject();
    const tiny: MediaEntry = { ...defined(project.media[1]), id: 'm9', durationSeconds: 0.133 };
    const clip = applyEdit(project, {
      type: 'addClip',
      segment: { ...m2Clip, mediaId: 'm9', sourceEnd: 0.133 },
      media: tiny,
      index: 2,
    });
    expect(clip).toBe(project);
    const added = applyEdit(project, {
      type: 'addOverlay',
      overlay: { ...overlay('o9', 1, 1, 1.133), mediaId: 'm9' },
      media: tiny,
    });
    expect(added).toBe(project);
  });

  it('never trims or moves an item into its neighbour or before 0 to make it the minimum length', () => {
    // a is shorter than the minimum, between b and c on the same layer.
    const project = withOverlays();
    project.overlays = [overlay('b', 0, 0, 1), overlay('a', 0, 1, 1.05), overlay('c', 0, 1.05, 3)];
    const ref = { track: 'overlay', id: 'a' } as const;
    const end = applyEdit(project, { type: 'trimItem', target: ref, edge: 'end', time: 2 });
    expect(end).toBe(project);
    const start = applyEdit(project, { type: 'trimItem', target: ref, edge: 'start', time: 0 });
    expect(start).toBe(project);
    const part = applyEdit(project, { type: 'updateOverlay', id: 'a', patch: { end: 1.5 } });
    expect(overlayOf(part, 'a').end).toBe(1.05);
    expectValid(part);
    // A text shorter than the minimum at the very start stays at 0.
    const text = { ...defined(project.texts[0]), start: 0, end: 0.1 };
    const short = { ...project, texts: [text] };
    const trimmed = applyEdit(short, {
      type: 'trimItem',
      target: { track: 'text', id: 't1' },
      edge: 'start',
      time: -1,
    });
    expect(trimmed).toBe(short);
  });
});

describe('text edits keep the text on the canvas', () => {
  const update = (patch: Partial<Omit<Project['texts'][number], 'id'>>): Project['texts'][number] =>
    defined(applyEdit(sampleProject(), { type: 'updateText', id: 't1', patch }).texts[0]);

  it('keeps the centre inside the canvas', () => {
    expect(update({ center: { x: -50, y: 5000 } }).center).toEqual({ x: 0, y: 1920 });
    expect(update({ center: { x: 2000, y: -1 } }).center).toEqual({ x: 1080, y: 0 });
    expect(update({ center: { x: 300, y: 900 } }).center).toEqual({ x: 300, y: 900 });
  });

  it('keeps the scale between 0.5 and 3', () => {
    expect(update({ scale: 0.1 }).scale).toBe(0.5);
    expect(update({ scale: 7 }).scale).toBe(3);
    expect(update({ scale: 1.25 }).scale).toBe(1.25);
  });

  it('leaves the other fields of the patch alone', () => {
    expect(update({ text: 'x', center: { x: -1, y: 10 } })).toMatchObject({
      text: 'x',
      center: { x: 0, y: 10 },
    });
  });
});

describe('overlayRoom', () => {
  it('runs to the timeline end, or to the next overlay on the same layer', () => {
    // The sample timeline is 5 s long and o1 runs 1 to 3 s on layer 0.
    expect(overlayRoom(sampleProject(), 'o1')).toBe(4);
    expect(overlayRoom(withOverlays(overlay('o2', 0, 3.5, 4.5)), 'o1')).toBe(2.5);
    expect(overlayRoom(withOverlays(overlay('o2', 0, 3, 4)), 'o1')).toBe(2);
  });

  it('ignores overlays on other layers and earlier ones, and is 0 for a missing overlay', () => {
    expect(
      overlayRoom(withOverlays(overlay('o2', 1, 3.5, 4.5), overlay('o3', 0, 0, 1)), 'o1'),
    ).toBe(4);
    expect(overlayRoom(sampleProject(), 'nope')).toBe(0);
  });

  it('agrees with the limit the reducer puts on the end', () => {
    const project = withOverlays(overlay('o2', 0, 3.5, 4.5));
    const edited = applyEdit(project, { type: 'updateOverlay', id: 'o1', patch: { end: 99 } });
    const o = defined(edited.overlays[0]);
    expect(o.end - o.start).toBeLessThanOrEqual(overlayRoom(project, 'o1'));
  });
});
