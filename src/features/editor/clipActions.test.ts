import { describe, expect, it, vi } from 'vitest';
import type { ClipRef } from '../../project/edits';
import { sampleProject, sampleProjectWithMusic } from '../../project/sampleProject';
import type { Project } from '../../project/schema';
import { defined } from '../../project/testHelpers';
import {
  canDelete,
  canMove,
  canSplit,
  clipRange,
  holdsGesture,
  splitSelected,
} from './clipActions';
import type { EditorHandle } from './useEditor';

/**
 * Makes the parts of an editor that `splitSelected` uses, with the playhead at a time.
 *
 * @param project - The project.
 * @param selection - The selected clip.
 * @param time - The playhead.
 * @returns The editor, and its `dispatch`, `select` and `toast` mocks.
 */
function editorAt(project: Project, selection: ClipRef, time: number) {
  const dispatch = vi.fn();
  const select = vi.fn();
  const toast = vi.fn();
  const editor = {
    project,
    selection,
    player: { getSnapshot: () => ({ time }) },
    dispatch,
    select,
    toast,
  } as unknown as EditorHandle;
  return { editor, dispatch, select, toast };
}

describe('clipRange', () => {
  it('labels Video clips "Take N" by position', () => {
    expect(clipRange(sampleProject(), { track: 'video', index: 1 })).toEqual({
      start: 3,
      end: 5,
      label: 'Take 2',
      row: 'Video',
    });
  });

  it('labels an overlay by its credit and names its row by layer', () => {
    expect(clipRange(sampleProject(), { track: 'overlay', id: 'o1' })).toEqual({
      start: 1,
      end: 3,
      label: 'Channel A clip',
      row: 'Overlay 1',
    });
  });

  it('labels an overlay without a credit by its media name', () => {
    const project = sampleProject();
    const overlay = defined(project.overlays[0]);
    project.overlays = [{ ...overlay, credit: '  ', layer: 2 }];
    expect(clipRange(project, { track: 'overlay', id: 'o1' })).toMatchObject({
      label: 'clip.mp4',
      row: 'Overlay 3',
    });
  });

  it('labels a title "Title banner" and free text by its first 24 characters', () => {
    const project = sampleProject();
    expect(defined(clipRange(project, { track: 'text', id: 't1' })).label).toBe('Title banner');
    project.texts.push({
      ...defined(project.texts[0]),
      id: 't2',
      role: 'text',
      text: 'This sentence is longer than the label allows',
    });
    expect(defined(clipRange(project, { track: 'text', id: 't2' }))).toMatchObject({
      label: 'This sentence is longer ',
      row: 'Text',
    });
  });

  it('returns null for a clip that does not exist', () => {
    expect(clipRange(sampleProject(), { track: 'overlay', id: 'nope' })).toBeNull();
    expect(clipRange(sampleProject(), { track: 'video', index: 5 })).toBeNull();
  });
});

describe('canSplit', () => {
  it('needs a selected clip with the playhead at least 0.2 s inside it', () => {
    const project = sampleProject();
    const take1 = { track: 'video', index: 0 } as const;
    expect(canSplit(project, take1, 1)).toBe(true);
    expect(canSplit(project, take1, 0.1)).toBe(false);
    expect(canSplit(project, take1, 2.9)).toBe(false);
    expect(canSplit(project, take1, 4)).toBe(false);
    expect(canSplit(project, null, 1)).toBe(false);
    expect(canSplit(project, { track: 'overlay', id: 'o1' }, 2)).toBe(true);
    expect(canSplit(project, { track: 'overlay', id: 'nope' }, 2)).toBe(false);
  });
});

describe('splitSelected', () => {
  it('splits, selects the later half and offers Undo', () => {
    const { editor, dispatch, select, toast } = editorAt(
      sampleProject(),
      { track: 'video', index: 0 },
      1,
    );
    splitSelected(editor);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith({ track: 'video', index: 1 });
    expect(toast).toHaveBeenCalledWith('Split at 0:01.0', true);
  });

  it('does nothing visible when the split would change nothing', () => {
    // Take 1 starts 2.01 s into its source. At 0.2 s the split is allowed by the 0.2 s rule but
    // snaps to the frame at 2.2 s, 0.19 s in, so the reducer refuses it.
    const project = sampleProject();
    project.segments[0] = { ...defined(project.segments[0]), sourceStart: 2.01 };
    const take1 = { track: 'video', index: 0 } as const;
    expect(canSplit(project, take1, 0.2)).toBe(true);
    const { editor, dispatch, select, toast } = editorAt(project, take1, 0.2);
    splitSelected(editor);
    expect(dispatch).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });
});

describe('canDelete', () => {
  it('allows any selected clip except the only Video clip', () => {
    const project = sampleProject();
    expect(canDelete(project, { track: 'video', index: 0 })).toBe(true);
    expect(canDelete(project, { track: 'text', id: 't1' })).toBe(true);
    expect(canDelete(project, null)).toBe(false);
    project.segments = [defined(project.segments[0])];
    expect(canDelete(project, { track: 'video', index: 0 })).toBe(false);
    expect(canDelete(project, { track: 'overlay', id: 'o1' })).toBe(true);
  });
});

describe('holdsGesture', () => {
  it('is true for the sheets that hold a gesture', () => {
    expect(holdsGesture('reframe')).toBe(true);
    expect(holdsGesture('overlay')).toBe(true);
    expect(holdsGesture('text')).toBe(true);
    expect(holdsGesture('clip')).toBe(false);
    expect(holdsGesture('export')).toBe(false);
    expect(holdsGesture(null)).toBe(false);
  });
});

describe('canMove', () => {
  it('needs a Video clip that is not already first (earlier) or last (later)', () => {
    const project = sampleProject();
    const first = { track: 'video', index: 0 } as const;
    const last = { track: 'video', index: 1 } as const;
    expect(canMove(project, first, -1)).toBe(false);
    expect(canMove(project, first, 1)).toBe(true);
    expect(canMove(project, last, -1)).toBe(true);
    expect(canMove(project, last, 1)).toBe(false);
    expect(canMove(project, { track: 'video', index: 5 }, -1)).toBe(false);
  });

  it('is false for an overlay, a text, and no selection', () => {
    const project = sampleProject();
    expect(canMove(project, { track: 'overlay', id: 'o1' }, 1)).toBe(false);
    expect(canMove(project, { track: 'text', id: 't1' }, -1)).toBe(false);
    expect(canMove(project, null, 1)).toBe(false);
  });
});

describe('clipRange for music', () => {
  it('labels an item by its credit, or by its file when the credit is blank', () => {
    const project = sampleProjectWithMusic();
    expect(clipRange(project, { track: 'music', id: 'u1' })).toEqual({
      start: 1,
      end: 4,
      label: 'Artist - Song',
      row: 'Music',
    });
    const item = defined(project.music[0]);
    const blank = { ...project, music: [{ ...item, credit: '  ' }] };
    expect(clipRange(blank, { track: 'music', id: 'u1' })?.label).toBe('song.mp3');
    expect(clipRange(project, { track: 'music', id: 'nope' })).toBeNull();
  });

  it('allows split only strictly inside and delete always', () => {
    const project = sampleProjectWithMusic();
    const ref: ClipRef = { track: 'music', id: 'u1' };
    expect(canSplit(project, ref, 1)).toBe(false);
    expect(canSplit(project, ref, 2)).toBe(true);
    expect(canDelete(project, ref)).toBe(true);
  });
});
