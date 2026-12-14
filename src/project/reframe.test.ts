import { describe, expect, it } from 'vitest';
import {
  defaultCrop,
  defaultReframe,
  moveCrop,
  reframeFor,
  stackRegions,
  zoomCrop,
  zoomOf,
} from './reframe';

const landscape = { width: 1920, height: 1080 };

describe('reframe', () => {
  it('keeps the whole frame of a portrait video by default', () => {
    expect(defaultReframe({ width: 1080, height: 1920 })).toEqual({
      mode: 'fill',
      crop: { x: 0, y: 0, width: 1, height: 1 },
    });
  });

  it('clamps a crop inside the frame when moving it', () => {
    const c = defaultCrop(landscape, 9 / 16);
    expect(moveCrop(c, -1, 0).x).toBe(0);
    expect(moveCrop(c, 1, 0).x).toBe(0.68359375);
  });

  it('never moves a crop a rounding error wider than the source to below 0', () => {
    const wide = { x: 0, y: 0, width: 1 + 2 ** -52, height: 1 + 2 ** -52 };
    expect(moveCrop(wide, 0.5, 0.5)).toMatchObject({ x: 0, y: 0 });
  });

  it('zooms about the centre and reads the zoom back', () => {
    const c = defaultCrop(landscape, 9 / 16);
    const zoomed = zoomCrop(landscape, 9 / 16, c, 2);
    expect(zoomed).toEqual({ x: 0.4208984375, y: 0.25, width: 0.158203125, height: 0.5 });
    expect(zoomOf(landscape, 9 / 16, zoomed)).toBe(2);
    expect(zoomCrop(landscape, 9 / 16, c, 0.5)).toEqual(c);
  });

  it('divides the canvas into two halves', () => {
    expect(stackRegions()).toEqual({
      top: { x: 0, y: 0, width: 1080, height: 960 },
      bottom: { x: 0, y: 960, width: 1080, height: 960 },
    });
  });

  it('builds the stacked and fit modes', () => {
    expect(reframeFor('stacked', landscape)).toEqual({
      mode: 'stacked',
      top: { x: 0.04, y: 0.12, width: 0.50625, height: 0.8 },
      bottom: { x: 0.46, y: 0.12, width: 0.50625, height: 0.8 },
    });
    expect(reframeFor('fit', landscape)).toEqual({ mode: 'fit', background: 'blur' });
  });
});
