import { describe, expect, it } from 'vitest';
import { containRect, coverCrop, displaySize } from './geometry';
import { ABOVE_HEAD_SLOT } from './layout';

describe('containRect', () => {
  it('fits a landscape clip into the above-head slot', () => {
    expect(containRect({ width: 1920, height: 1080 }, ABOVE_HEAD_SLOT)).toEqual({
      x: 60,
      y: 120,
      width: 960,
      height: 540,
    });
  });

  it('centres a portrait clip horizontally inside the slot', () => {
    expect(containRect({ width: 1080, height: 1920 }, ABOVE_HEAD_SLOT)).toEqual({
      x: 388.125,
      y: 120,
      width: 303.75,
      height: 540,
    });
  });

  it('centres a square clip vertically inside a wide frame', () => {
    expect(
      containRect({ width: 1000, height: 1000 }, { x: 0, y: 0, width: 1000, height: 500 }),
    ).toEqual({
      x: 250,
      y: 0,
      width: 500,
      height: 500,
    });
  });

  it.each([
    [{ width: 0, height: 1080 }, ABOVE_HEAD_SLOT],
    [{ width: 1920, height: -1 }, ABOVE_HEAD_SLOT],
    [{ width: Number.NaN, height: 1080 }, ABOVE_HEAD_SLOT],
    [
      { width: 1920, height: 1080 },
      { x: 0, y: 0, width: 0, height: 540 },
    ],
    [
      { width: 1920, height: 1080 },
      { x: 0, y: 0, width: 960, height: Number.POSITIVE_INFINITY },
    ],
  ])('throws RangeError for a zero, negative or non-finite dimension (%#)', (content, frame) => {
    expect(() => containRect(content, frame)).toThrow(RangeError);
  });
});

describe('coverCrop', () => {
  it('crops the sides of a landscape clip to a 9:16 region', () => {
    expect(coverCrop({ width: 1920, height: 1080 }, 9 / 16)).toEqual({
      x: 656.25,
      y: 0,
      width: 607.5,
      height: 1080,
    });
  });

  it('returns the whole clip when it already matches the target aspect', () => {
    expect(coverCrop({ width: 1080, height: 1920 }, 9 / 16)).toEqual({
      x: 0,
      y: 0,
      width: 1080,
      height: 1920,
    });
  });

  it.each([
    [{ width: 0, height: 1080 }, 9 / 16],
    [{ width: 1920, height: -1080 }, 9 / 16],
    [{ width: 1920, height: 1080 }, 0],
    [{ width: 1920, height: 1080 }, -1],
    [{ width: 1920, height: 1080 }, Number.NaN],
  ])('throws RangeError for an invalid size or aspect (%#)', (content, aspect) => {
    expect(() => coverCrop(content, aspect)).toThrow(RangeError);
  });
});

describe('displaySize', () => {
  it('swaps width and height for a 90 degree rotation', () => {
    expect(displaySize({ width: 1920, height: 1080 }, 90)).toEqual({ width: 1080, height: 1920 });
  });

  it('swaps width and height for a 270 degree rotation', () => {
    expect(displaySize({ width: 1920, height: 1080 }, 270)).toEqual({ width: 1080, height: 1920 });
  });

  it('keeps the size for a 180 degree rotation', () => {
    expect(displaySize({ width: 1920, height: 1080 }, 180)).toEqual({ width: 1920, height: 1080 });
  });

  it('keeps the size for no rotation', () => {
    expect(displaySize({ width: 1920, height: 1080 }, 0)).toEqual({ width: 1920, height: 1080 });
  });
});
