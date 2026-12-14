import { describe, expect, it } from 'vitest';
import { defaultReframe } from '../../project/reframe';
import { sampleProject, sampleProjectWithMusic } from '../../project/sampleProject';
import type { MediaEntry } from '../../project/schema';
import { defined } from '../../project/testHelpers';
import { relinkProblem, usedSourceEnd } from './relink';

/**
 * A replacement video for the sample's m1, "talk.mp4".
 *
 * @param durationSeconds - Its length.
 * @param width - Its coded width.
 * @param height - Its coded height.
 * @returns The media entry.
 */
function video(durationSeconds: number, width: number, height: number): MediaEntry {
  return {
    id: 'm9',
    kind: 'video',
    name: 'found.mp4',
    durationSeconds,
    codedSize: { width, height },
    rotation: 0,
    hasAudio: true,
    storage: { kind: 'stored', file: 'm9.mp4' },
  };
}

describe('usedSourceEnd', () => {
  it('is the latest source time a clip or an overlay reads from the media', () => {
    const sample = sampleProject();
    expect(usedSourceEnd(sample, 'm1')).toBe(10);
    expect(usedSourceEnd(sample, 'm2')).toBe(6);
    sample.segments.push({
      id: 's3',
      mediaId: 'm2',
      sourceStart: 0,
      sourceEnd: 7,
      reframe: defaultReframe({ width: 1920, height: 1080 }),
    });
    expect(usedSourceEnd(sample, 'm2')).toBe(7);
  });

  it('is 0 for a media nothing uses', () => {
    expect(usedSourceEnd(sampleProject(), 'm3')).toBe(0);
  });
});

describe('relinkProblem', () => {
  const sample = sampleProject();

  it('refuses a replacement of music that is not a sound file, with its own sentence', () => {
    const withMusic = sampleProjectWithMusic();
    expect(relinkProblem(withMusic, 'a1', video(30, 1, 1))).toBe(
      'Choose a music file to replace this one.',
    );
  });

  it('refuses a file of another kind', () => {
    const image = { ...video(0, 320, 180), kind: 'image' as const };
    expect(relinkProblem(sample, 'm1', image)).toBe('Choose a video file to replace "talk.mp4".');
    expect(relinkProblem(sample, 'm3', video(5, 320, 180))).toBe(
      'Choose an image file to replace "card.png".',
    );
  });

  it('refuses a video shorter than the part the project uses', () => {
    expect(relinkProblem(sample, 'm1', video(9, 1920, 1080))).toBe(
      'That file is shorter than the part of "talk.mp4" this project uses.',
    );
  });

  it('refuses a video of another shape', () => {
    expect(relinkProblem(sample, 'm1', video(12, 1080, 1920))).toBe(
      'That file has a different shape from "talk.mp4".',
    );
  });

  it('compares the upright shape, after rotation', () => {
    const rotated = { ...video(12, 1080, 1920), rotation: 90 as const };
    expect(relinkProblem(sample, 'm1', rotated)).toBeNull();
  });

  it('accepts a video of the same shape within 1 %, and long enough', () => {
    expect(relinkProblem(sample, 'm1', video(12, 1920, 1080))).toBeNull();
    expect(relinkProblem(sample, 'm1', video(10, 1920, 1088))).toBeNull();
    expect(relinkProblem(sample, 'm1', video(10, 1920, 1100))).toBe(
      'That file has a different shape from "talk.mp4".',
    );
  });

  it('refuses an image of another shape for an image, and accepts one of the same shape', () => {
    // m3 is "card.png", 320 by 180.
    expect(defined(sample.media[2]).kind).toBe('image');
    const image = (width: number, height: number) => ({
      ...video(0, width, height),
      kind: 'image' as const,
    });
    expect(relinkProblem(sample, 'm3', image(100, 100))).toBe(
      'That file has a different shape from "card.png".',
    );
    expect(relinkProblem(sample, 'm3', image(1600, 900))).toBeNull();
    expect(relinkProblem(sample, 'm3', image(1600, 905))).toBeNull();
    expect(relinkProblem(sample, 'm3', image(1600, 920))).toBe(
      'That file has a different shape from "card.png".',
    );
  });
});
