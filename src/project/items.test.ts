import { describe, expect, it } from 'vitest';
import { defined } from './testHelpers';
import {
  defaultOverlay,
  defaultText,
  freeLayer,
  moveFrame,
  overlaysAt,
  packRows,
  resizeFrame,
  rippleInsert,
  rippleRemove,
  shiftOverlayLayer,
  textRangeFor,
} from './items';
import { ABOVE_HEAD_SLOT } from './layout';
import { sampleProject } from './sampleProject';
import { parseProject, type MediaEntry, type OverlayItem } from './schema';

const sample = sampleProject();
const o1 = defined(sample.overlays[0]);
const t1 = defined(sample.texts[0]);
const m2 = defined(sample.media.find((m) => m.id === 'm2'));
const m3 = defined(sample.media.find((m) => m.id === 'm3'));

/** An overlay of m3 on `layer` from `start` to `end`. */
function overlay(id: string, layer: number, start: number, end: number): OverlayItem {
  return { ...o1, id, mediaId: 'm3', layer, start, end, sourceStart: 0 };
}

describe('ripple', () => {
  it('removes a range from the front and shifts what follows', () => {
    const result = rippleRemove(sample, 0, 2);
    expect(result.overlays[0]).toMatchObject({ start: 0, end: 1, sourceStart: 5 });
    expect(result.texts[0]).toMatchObject({ start: 0, end: 3 });
  });

  it('deletes items wholly inside the removed range', () => {
    expect(rippleRemove(sample, 1, 3).overlays).toEqual([]);
  });

  it('leaves items that end before the removed range and moves later ones earlier', () => {
    const result = rippleRemove(
      { overlays: [overlay('a', 0, 0, 1), overlay('b', 0, 4, 5)], texts: [] },
      2,
      3,
    );
    expect(result.overlays.map((o) => [o.start, o.end])).toEqual([
      [0, 1],
      [3, 4],
    ]);
  });

  it('lands edges within EPSILON of the cut exactly on its start, never past it', () => {
    // a ends a hair after the cut starts; b starts a hair before it ends.
    const result = rippleRemove(
      { overlays: [overlay('a', 0, 0, 2 + 1e-12), overlay('b', 0, 3 - 1e-12, 5)], texts: [] },
      2,
      3,
    );
    expect(result.overlays.map((o) => [o.start, o.end])).toEqual([
      [0, 2],
      [2, 4],
    ]);
    // From 0, a start a hair before the cut's end lands on 0, not a rounding error below it.
    const front = rippleRemove(
      { overlays: [], texts: [{ ...t1, start: 0.3 - 1e-16, end: 2 }] },
      0,
      0.3,
    );
    expect(defined(front.texts[0]).start).toBe(0);
  });

  it('inserts time only before items that start at or after the point', () => {
    const after = rippleInsert(sample, 2, 1);
    expect(after.overlays[0]).toMatchObject({ start: 1, end: 3 });
    expect(after.texts[0]).toMatchObject({ start: 0, end: 5 });
    expect(rippleInsert(sample, 1, 1).overlays[0]).toMatchObject({ start: 2, end: 4 });
  });
});

describe('layers', () => {
  it('finds the lowest free layer', () => {
    expect(freeLayer(sample.overlays, 0, 1)).toBe(0);
    expect(freeLayer(sample.overlays, 2, 4)).toBe(1);
  });

  it('lists the overlays active at a time, lowest layer first', () => {
    const o2 = overlay('o2', 1, 2, 4);
    expect(overlaysAt([o2, o1], 2.5).map((o) => o.id)).toEqual(['o1', 'o2']);
    expect(overlaysAt([o1, o2], 3).map((o) => o.id)).toEqual(['o2']);
  });

  it('swaps layers when the target has an overlapping overlay with room', () => {
    const o2 = overlay('o2', 1, 2, 4);
    const result = defined(shiftOverlayLayer([o1, o2], 'o1', 1));
    expect(defined(result.find((o) => o.id === 'o1')).layer).toBe(1);
    expect(defined(result.find((o) => o.id === 'o2')).layer).toBe(0);
    expect(shiftOverlayLayer([o1, o2], 'o1', -1)).toBeNull();
  });

  it('refuses a swap when the old layer has no room for the displaced overlay', () => {
    const o2 = overlay('o2', 1, 2, 4);
    const o3 = overlay('o3', 0, 3.5, 4.5);
    expect(shiftOverlayLayer([o1, o2, o3], 'o1', 1)).toBeNull();
  });

  it('moves to an empty layer, and not past the last', () => {
    expect(defined(shiftOverlayLayer([o1], 'o1', 1)).map((o) => o.layer)).toEqual([1]);
    expect(shiftOverlayLayer([overlay('x', 3, 0, 1)], 'x', 1)).toBeNull();
  });
});

describe('defaults', () => {
  it('places a new overlay on the lowest free layer', () => {
    const at35 = defined(
      defaultOverlay({
        id: 'n',
        media: m2,
        at: 3.5,
        timelineDuration: 5,
        others: [o1],
      }),
    );
    expect(at35).toMatchObject({
      start: 3.5,
      end: 5,
      layer: 0,
      crop: { x: 0, y: 0, width: 1, height: 1 },
      frame: { x: 60, y: 120, width: 960, height: 540 },
      sourceStart: 0,
      credit: '',
      muted: true,
    });
    const at0 = defined(
      defaultOverlay({ id: 'n', media: m2, at: 0, timelineDuration: 5, others: [o1] }),
    );
    expect(at0).toMatchObject({ start: 0, end: 5, layer: 1 });
    expect(at0.frame).toEqual(ABOVE_HEAD_SLOT);
  });

  it('returns null when every layer is taken for the span', () => {
    const four = [0, 1, 2, 3].map((layer) => overlay(`x${String(layer)}`, layer, 1, 3));
    expect(
      defaultOverlay({ id: 'n', media: m2, at: 2, timelineDuration: 5, others: four }),
    ).toBeNull();
  });

  it('crops a portrait source to a 16:9 window', () => {
    const portrait: MediaEntry = { ...m2, codedSize: { width: 1080, height: 1920 } };
    const result = defined(
      defaultOverlay({
        id: 'n',
        media: portrait,
        at: 0,
        timelineDuration: 5,
        others: [],
      }),
    );
    expect(result.crop).toEqual({ x: 0, y: 0.341796875, width: 1, height: 0.31640625 });
  });

  it('is heard only when its media is a video with sound', () => {
    const made = (media: typeof m2): boolean =>
      defined(defaultOverlay({ id: 'n', media, at: 0, timelineDuration: 10, others: [] })).muted;
    expect(made({ ...m2, hasAudio: true })).toBe(false);
    expect(made({ ...m2, hasAudio: false })).toBe(true);
    expect(made(m3)).toBe(true);
    expect(made({ ...m3, hasAudio: true })).toBe(true);
  });

  it('uses the default length for an image', () => {
    const result = defined(
      defaultOverlay({ id: 'n', media: m3, at: 0, timelineDuration: 10, others: [] }),
    );
    expect(result.end).toBe(5);
  });

  it('gives a title the whole timeline and free text three seconds', () => {
    expect(defaultText({ id: 'a', role: 'title', at: 2, timelineDuration: 5 })).toMatchObject({
      start: 0,
      end: 5,
      styleId: 'banner',
      center: { x: 540, y: 660 },
      scale: 1,
    });
    expect(defaultText({ id: 'b', role: 'text', at: 4, timelineDuration: 5 })).toMatchObject({
      start: 4,
      end: 5,
      styleId: 'tape',
      center: { x: 540, y: 820 },
      scale: 1,
    });
  });
});

describe('textRangeFor', () => {
  it('covers three seconds, the end of the overlay beneath, or the whole video', () => {
    expect(textRangeFor('three-seconds', sample, t1, 1)).toEqual({ start: 1, end: 4 });
    expect(textRangeFor('overlay-end', sample, { ...t1, start: 1.5 }, 0)).toEqual({
      start: 1.5,
      end: 3,
    });
    expect(textRangeFor('overlay-end', sample, { ...t1, start: 4 }, 0)).toBeNull();
    expect(textRangeFor('whole-video', sample, t1, 2)).toEqual({ start: 0, end: 5 });
  });
});

describe('frames and rows', () => {
  it('keeps a moved frame inside the canvas', () => {
    expect(moveFrame(ABOVE_HEAD_SLOT, -500, 0).x).toBe(0);
  });

  it('resizes from a corner keeping the aspect, the opposite corner and the minimum', () => {
    expect(resizeFrame(ABOVE_HEAD_SLOT, 'se', -480)).toEqual({
      x: 60,
      y: 120,
      width: 480,
      height: 270,
    });
    expect(resizeFrame(ABOVE_HEAD_SLOT, 'se', -2000).width).toBe(120);
  });

  it('packs overlapping clips into sub-rows', () => {
    expect(
      packRows([
        { start: 0, end: 5 },
        { start: 1, end: 3 },
        { start: 3, end: 4 },
        { start: 6, end: 7 },
      ]),
    ).toEqual([0, 1, 1, 0]);
  });
});

describe('defaults at the end of the timeline', () => {
  it('keeps a new overlay at least the minimum length long and valid', () => {
    for (const at of [4.9, 5]) {
      const made = defined(
        defaultOverlay({ id: 'n', media: m2, at, timelineDuration: 5, others: [o1] }),
      );
      expect(made).toMatchObject({ start: 4.8, end: 5 });
      expect(parseProject({ ...sample, overlays: [o1, made] })).toMatchObject({
        ok: true,
        repairs: [],
      });
    }
  });

  it('keeps free text at least the minimum length long and valid', () => {
    for (const at of [4.9, 5]) {
      const made = defaultText({ id: 'n', role: 'text', at, timelineDuration: 5 });
      expect(made).toMatchObject({ start: 4.8, end: 5 });
      expect(parseProject({ ...sample, texts: [t1, made] })).toMatchObject({
        ok: true,
        repairs: [],
      });
    }
  });

  it('keeps a three-second range at least the minimum length long', () => {
    expect(textRangeFor('three-seconds', sample, t1, 5)).toEqual({ start: 4.8, end: 5 });
    expect(textRangeFor('three-seconds', sample, t1, 4.95)).toEqual({ start: 4.8, end: 5 });
  });
});
