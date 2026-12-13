import { describe, expect, it } from 'vitest';
import { audioWindow, frameCount, frameTime } from './timing';

describe('frameCount', () => {
  it('counts whole frames for a duration at a frame rate', () => {
    expect(frameCount(5, 30)).toBe(150);
  });

  it('rounds to the nearest frame', () => {
    expect(frameCount(1.01, 30)).toBe(30);
  });
});

describe('frameTime', () => {
  it('maps a frame index to its time in seconds', () => {
    expect(frameTime(45, 30)).toBe(1.5);
  });
});

describe('audioWindow', () => {
  it('pads with silence when the source is shorter than the clip', () => {
    expect(audioWindow(2, 5)).toEqual({ copySeconds: 2, padSeconds: 3 });
  });

  it('truncates when the source is longer than the clip', () => {
    expect(audioWindow(8, 5)).toEqual({ copySeconds: 5, padSeconds: 0 });
  });

  it('pads the whole clip when the source has no audio length', () => {
    expect(audioWindow(0, 5)).toEqual({ copySeconds: 0, padSeconds: 5 });
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -3])(
    'treats a source length of %s as zero',
    (sourceSeconds) => {
      expect(audioWindow(sourceSeconds, 5)).toEqual({ copySeconds: 0, padSeconds: 5 });
    },
  );

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -3])(
    'treats a clip length of %s as zero',
    (clipSeconds) => {
      expect(audioWindow(2, clipSeconds)).toEqual({ copySeconds: 0, padSeconds: 0 });
    },
  );
});
