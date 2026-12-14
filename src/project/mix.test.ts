import { describe, expect, it } from 'vitest';
import { DECLICK_SECONDS, fadeGain, mixParts, type MixPart } from './mix';
import { sampleProject, sampleProjectWithMusic } from './sampleProject';
import type { Project } from './schema';

/** The sample project with one 10 s clip of m1 and an 8 s video m2 as the overlay's media. */
function tenSeconds(): Project {
  const project = sampleProject();
  const [first] = project.segments;
  if (!first) {
    throw new Error('The sample project has a clip.');
  }
  return { ...project, segments: [{ ...first, sourceStart: 0, sourceEnd: 10 }], overlays: [] };
}

const FULL = new Map([
  ['m1', { start: 0, end: 10 }],
  ['m2', { start: 0, end: 8 }],
  ['a1', { start: 0, end: 30 }],
]);

describe('mixParts', () => {
  it('gives a voice part over the sound of a clip', () => {
    const parts = mixParts(tenSeconds(), new Map([['m1', { start: 0.4, end: 10 }]]));
    expect(parts).toEqual([
      {
        group: 'voice',
        mediaId: 'm1',
        start: 0.4,
        end: 10,
        sourceStart: 0.4,
        fadeIn: 0,
        fadeOut: 0,
      },
    ]);
  });

  it('places the voice of later clips by their timeline start', () => {
    const parts = mixParts(sampleProject(), FULL);
    expect(parts.map((p) => [p.start, p.end, p.sourceStart])).toEqual([
      [0, 3, 2],
      [3, 5, 8],
    ]);
  });

  it('gives nothing for a media without sound', () => {
    expect(mixParts(tenSeconds(), new Map())).toEqual([]);
  });

  it('gives no part for a muted overlay and one for an unmuted video overlay', () => {
    const project = sampleProject();
    expect(mixParts(project, FULL).some((p) => p.group === 'overlay')).toBe(false);
    const [overlay] = project.overlays;
    if (!overlay) {
      throw new Error('The sample project has an overlay.');
    }
    const unmuted = { ...project, overlays: [{ ...overlay, muted: false }] };
    const part = mixParts(unmuted, FULL).find((p) => p.group === 'overlay');
    expect(part).toEqual({
      group: 'overlay',
      mediaId: 'm2',
      start: 1,
      end: 3,
      sourceStart: 4,
      fadeIn: DECLICK_SECONDS,
      fadeOut: DECLICK_SECONDS,
    });
  });

  it('never gives a part for an image overlay', () => {
    const project = sampleProject();
    const [overlay] = project.overlays;
    if (!overlay) {
      throw new Error('The sample project has an overlay.');
    }
    const image = { ...project, overlays: [{ ...overlay, mediaId: 'm3', muted: false }] };
    const audio = new Map([...FULL, ['m3', { start: 0, end: 5 }]]);
    expect(mixParts(image, audio).some((p) => p.group === 'overlay')).toBe(false);
  });

  it('cuts a music item to the end of the video', () => {
    const base = sampleProjectWithMusic();
    const [first] = base.segments;
    const [item] = base.music;
    if (!first || !item) {
      throw new Error('The sample has a clip and music.');
    }
    const project: Project = {
      ...base,
      segments: [{ ...first, mediaId: 'm2', sourceStart: 0, sourceEnd: 8 }],
      overlays: [],
      music: [{ ...item, start: 0, end: 12, sourceStart: 0 }],
    };
    const part = mixParts(project, FULL).find((p) => p.group === 'music');
    expect(part?.start).toBe(0);
    expect(part?.end).toBe(8);
  });

  it('cuts a music item to the sound of its media', () => {
    const base = sampleProjectWithMusic();
    const [item] = base.music;
    if (!item) {
      throw new Error('The sample has music.');
    }
    const project: Project = {
      ...base,
      music: [{ ...item, start: 0, end: 6, sourceStart: 3 }],
    };
    const parts = mixParts(project, new Map([...FULL, ['a1', { start: 0, end: 5 }]]));
    const part = parts.find((p) => p.group === 'music');
    expect(part?.start).toBe(0);
    expect(part?.end).toBe(2);
    expect(part?.sourceStart).toBe(3);
  });

  it('keeps at least a declick fade on music and the item fades beyond it', () => {
    const base = sampleProjectWithMusic();
    const [item] = base.music;
    if (!item) {
      throw new Error('The sample has music.');
    }
    const short = { ...base, music: [{ ...item, fadeIn: 0, fadeOut: 0 }] };
    const part = mixParts(short, FULL).find((p) => p.group === 'music');
    expect(part?.fadeIn).toBe(DECLICK_SECONDS);
    expect(part?.fadeOut).toBe(DECLICK_SECONDS);
    const long = mixParts(base, FULL).find((p) => p.group === 'music');
    expect(long?.fadeIn).toBe(0.5);
    expect(long?.fadeOut).toBe(1.5);
  });

  it('orders by start, then voice before overlay before music', () => {
    const base = sampleProjectWithMusic();
    const [overlay] = base.overlays;
    const [item] = base.music;
    if (!overlay || !item) {
      throw new Error('The sample has an overlay and music.');
    }
    const project: Project = {
      ...base,
      overlays: [{ ...overlay, muted: false, start: 0, end: 2 }],
      music: [{ ...item, start: 0, end: 2 }],
    };
    const groups = mixParts(project, FULL).map((p) => `${p.group}@${String(p.start)}`);
    expect(groups).toEqual(['voice@0', 'overlay@0', 'music@0', 'voice@3']);
  });

  it('drops parts shorter than EPSILON', () => {
    const project = tenSeconds();
    expect(mixParts(project, new Map([['m1', { start: 10, end: 12 }]]))).toEqual([]);
  });
});

describe('fadeGain', () => {
  const part: MixPart = {
    group: 'music',
    mediaId: 'a1',
    start: 2,
    end: 10,
    sourceStart: 0,
    fadeIn: 1.5,
    fadeOut: 1.5,
  };

  it('is 1 in the middle, 0 at the start and half way through the fade in', () => {
    expect(fadeGain(part, 6)).toBe(1);
    expect(fadeGain(part, 2)).toBe(0);
    expect(fadeGain(part, 2.75)).toBeCloseTo(0.5, 12);
  });

  it('fades out to 0 at the end and never goes below 0', () => {
    expect(fadeGain(part, 10)).toBe(0);
    expect(fadeGain(part, 9.25)).toBeCloseTo(0.5, 12);
    expect(fadeGain(part, 11)).toBe(0);
    expect(fadeGain(part, 1)).toBe(0);
  });

  it('gives 1 at the edge of a zero fade', () => {
    const hard = { ...part, fadeIn: 0, fadeOut: 0 };
    expect(fadeGain(hard, 2)).toBe(1);
    expect(fadeGain(hard, 10)).toBe(1);
  });
});
