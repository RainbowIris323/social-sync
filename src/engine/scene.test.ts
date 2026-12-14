import { describe, expect, it } from 'vitest';
import { ABOVE_HEAD_SLOT } from '../project/layout';
import { reframeFor } from '../project/reframe';
import type { OverlayItem, Project, Reframe } from '../project/schema';
import { sampleProject } from '../project/sampleProject';
import { defined } from '../project/testHelpers';
import { buildScene, type DrawOp, type MediaOp } from './scene';

const CANVAS_RECT = { x: 0, y: 0, width: 1080, height: 1920 };
const WHOLE = { x: 0, y: 0, width: 1, height: 1 };

/**
 * Picks the media ops out of a scene.
 *
 * @param ops - The scene.
 * @returns Its media ops, in drawing order.
 */
function mediaOps(ops: readonly DrawOp[]): MediaOp[] {
  return ops.filter((op): op is MediaOp => op.kind === 'media');
}

/**
 * Gives the first clip of the sample project another reframe.
 *
 * @param project - The project to change.
 * @param reframe - The new reframe.
 * @returns The changed project.
 */
function withFirstReframe(project: Project, reframe: Reframe): Project {
  const [first, ...rest] = project.segments;
  return { ...project, segments: [{ ...defined(first), reframe }, ...rest] };
}

/**
 * Makes a second overlay, o2, on layer 1 from 2 to 4 s.
 *
 * @param mediaId - Its media.
 * @returns The overlay.
 */
function secondOverlay(mediaId: string): OverlayItem {
  return {
    id: 'o2',
    mediaId,
    layer: 1,
    start: 2,
    end: 4,
    sourceStart: 0,
    crop: { ...WHOLE },
    frame: { x: 540, y: 120, width: 480, height: 270 },
    credit: '',
    muted: true,
  };
}

describe('buildScene', () => {
  it('draws the black canvas, the clip by its reframe and the title', () => {
    const ops = buildScene(sampleProject(), 0.5);
    expect(ops).toEqual([
      { kind: 'fill', rect: CANVAS_RECT, color: '#000000' },
      {
        kind: 'media',
        key: 's1',
        role: 'base',
        mediaId: 'm1',
        sourceTime: 2.5,
        src: { x: 0.341796875, y: 0, width: 0.31640625, height: 1 },
        dst: CANVAS_RECT,
        blur: false,
        radius: 0,
      },
      {
        kind: 'text',
        itemId: 't1',
        text: 'BIG NEWS',
        styleId: 'banner',
        center: { x: 540, y: 660 },
        scale: 1,
      },
    ]);
  });

  it('draws no text for words that are empty or only spaces', () => {
    const project = sampleProject();
    for (const text of ['', '   ', '\n']) {
      project.texts = project.texts.map((t) => ({ ...t, text }));
      expect(buildScene(project, 0.5).some((op) => op.kind === 'text')).toBe(false);
    }
  });

  it('keeps the text as typed', () => {
    const project = sampleProject();
    project.texts = project.texts.map((t) => ({ ...t, text: 'Big news' }));
    const text = buildScene(project, 0.5).find((op) => op.kind === 'text');
    expect(text).toMatchObject({ text: 'Big news' });
  });

  it('draws an active overlay with its credit above the clip', () => {
    const ops = buildScene(sampleProject(), 2);
    expect(ops.map((op) => op.kind)).toEqual(['fill', 'media', 'media', 'credit', 'text']);
    expect(ops[2]).toEqual({
      kind: 'media',
      key: 'o1',
      role: 'overlay',
      mediaId: 'm2',
      sourceTime: 5,
      src: WHOLE,
      dst: ABOVE_HEAD_SLOT,
      blur: false,
      radius: 46,
    });
    expect(ops[3]).toEqual({ kind: 'credit', text: 'src: Channel A', frame: ABOVE_HEAD_SLOT });
  });

  it('leaves out an empty credit', () => {
    const project = sampleProject();
    project.overlays = project.overlays.map((o) => ({ ...o, credit: '  ' }));
    expect(buildScene(project, 2).map((op) => op.kind)).toEqual(['fill', 'media', 'media', 'text']);
  });

  it('draws the second clip once the first has ended, without the overlay', () => {
    const ops = buildScene(sampleProject(), 4);
    const media = mediaOps(ops);
    expect(media).toHaveLength(1);
    expect(media[0]).toMatchObject({ key: 's2', mediaId: 'm1', sourceTime: 9 });
  });

  it('fits a clip over its blurred self', () => {
    const project = withFirstReframe(sampleProject(), { mode: 'fit', background: 'blur' });
    const base = mediaOps(buildScene(project, 0.5));
    expect(base).toEqual([
      {
        kind: 'media',
        key: 's1',
        role: 'base',
        mediaId: 'm1',
        sourceTime: 2.5,
        src: { x: 0.341796875, y: 0, width: 0.31640625, height: 1 },
        dst: CANVAS_RECT,
        blur: true,
        radius: 0,
      },
      {
        kind: 'media',
        key: 's1',
        role: 'base',
        mediaId: 'm1',
        sourceTime: 2.5,
        src: WHOLE,
        dst: { x: 0, y: 656.25, width: 1080, height: 607.5 },
        blur: false,
        radius: 0,
      },
    ]);
    const later = mediaOps(buildScene(project, 4));
    expect(later).toHaveLength(1);
    expect(later[0]).toMatchObject({ key: 's2', blur: false, dst: CANVAS_RECT });
  });

  it('fits a clip over a dark background', () => {
    const project = withFirstReframe(sampleProject(), { mode: 'fit', background: 'dark' });
    const ops = buildScene(project, 0.5);
    expect(ops.map((op) => op.kind)).toEqual(['fill', 'fill', 'media', 'text']);
    expect(ops[1]).toEqual({ kind: 'fill', rect: CANVAS_RECT, color: '#0B0E10' });
  });

  it('stacks two windows of a clip', () => {
    const display = { width: 1920, height: 1080 };
    const stacked = reframeFor('stacked', display);
    const project = withFirstReframe(sampleProject(), stacked);
    const base = mediaOps(buildScene(project, 0.5));
    expect(base.map((op) => op.dst)).toEqual([
      { x: 0, y: 0, width: 1080, height: 960 },
      { x: 0, y: 960, width: 1080, height: 960 },
    ]);
    expect(base.map((op) => op.blur)).toEqual([false, false]);
    expect(base.every((op) => op.key === 's1' && op.radius === 0)).toBe(true);
    if (stacked.mode !== 'stacked') {
      throw new Error('expected a stacked reframe');
    }
    expect(base.map((op) => op.src)).toEqual([stacked.top, stacked.bottom]);

    const single = withFirstReframe(sampleProject(), { ...stacked, bottom: null });
    const blurred = mediaOps(buildScene(single, 0.5));
    expect(blurred.map((op) => op.blur)).toEqual([false, true]);
    expect(blurred[1]?.dst).toEqual({ x: 0, y: 960, width: 1080, height: 960 });
    expect(blurred[1]?.src.width).toBeCloseTo((1080 / 960) * (1080 / 1920), 9);
  });

  it('draws a clip from another media with that media', () => {
    const project = sampleProject();
    project.segments.push({
      id: 's3',
      mediaId: 'm2',
      sourceStart: 0,
      sourceEnd: 2,
      reframe: defined(project.segments[0]).reframe,
    });
    expect(mediaOps(buildScene(project, 6))[0]).toMatchObject({
      key: 's3',
      mediaId: 'm2',
      sourceTime: 1,
    });
  });

  it('draws overlays lowest layer first, an image at source time 0', () => {
    const project = sampleProject();
    project.overlays.push(secondOverlay('m3'));
    const ops = buildScene(project, 2.5);
    expect(ops.map((op) => op.kind)).toEqual(['fill', 'media', 'media', 'credit', 'media', 'text']);
    const media = mediaOps(ops);
    expect(media.map((op) => op.key)).toEqual(['s1', 'o1', 'o2']);
    expect(media[2]).toMatchObject({ role: 'overlay', sourceTime: 0, radius: 46 });

    project.overlays = project.overlays.map((o) => ({ ...o, layer: o.id === 'o1' ? 1 : 0 }));
    expect(mediaOps(buildScene(project, 2.5)).map((op) => op.key)).toEqual(['s1', 'o2', 'o1']);
  });

  it('shows the last frame at or past the end', () => {
    const project = sampleProject();
    expect(buildScene(project, 99)).toEqual(buildScene(project, 5 - 1 / 30));
    expect(buildScene(project, 5)).toEqual(buildScene(project, 5 - 1 / 30));
  });
});
