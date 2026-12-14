import { describe, expect, it } from 'vitest';
import { sampleProject } from '../../project/sampleProject';
import { defined } from '../../project/testHelpers';
import { clipRange } from './clipActions';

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
