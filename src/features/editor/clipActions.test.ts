import { describe, expect, it } from 'vitest';
import { sampleProject } from '../../project/sampleProject';
import { defined } from '../../project/testHelpers';
import { canDelete, canMove, canSplit, clipRange, holdsGesture } from './clipActions';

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
