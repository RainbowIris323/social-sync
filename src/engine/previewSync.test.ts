import { describe, expect, it } from 'vitest';
import type { Project } from '../project/schema';
import { sampleProject } from '../project/sampleProject';
import { defined } from '../project/testHelpers';
import { baseKey, clipWaiting, isBaseKey, playbackTargets, seekTime } from './previewSync';

/**
 * Appends a clip s3 of m2, 0 to 2 s, to the sample project: it plays from 5 to 7 s.
 *
 * @returns The project.
 */
function withSecondFile(): Project {
  const project = sampleProject();
  project.segments.push({
    id: 's3',
    mediaId: 'm2',
    sourceStart: 0,
    sourceEnd: 2,
    reframe: defined(project.segments[0]).reframe,
  });
  return project;
}

describe('playbackTargets', () => {
  it('plays the current clip, audible without mixed sound, and prepares an overlay about to start', () => {
    expect(playbackTargets(sampleProject(), 0.5)).toEqual({
      active: [{ key: 'base:m1', mediaId: 'm1', sourceTime: 2.5, audible: true }],
      upcoming: [{ key: 'o1', mediaId: 'm2', sourceTime: 4, audible: false }],
    });
  });

  it('plays an active video overlay, never audible from its element', () => {
    const { active, upcoming } = playbackTargets(sampleProject(), 2);
    expect(active).toEqual([
      { key: 'base:m1', mediaId: 'm1', sourceTime: 4, audible: true },
      { key: 'o1', mediaId: 'm2', sourceTime: 5, audible: false },
    ]);
    expect(upcoming).toEqual([]);
  });

  it('prepares nothing for a next clip from the same media', () => {
    expect(playbackTargets(sampleProject(), 2.9).upcoming).toEqual([]);
  });

  it('plays the second clip alone', () => {
    expect(playbackTargets(sampleProject(), 4)).toEqual({
      active: [{ key: 'base:m1', mediaId: 'm1', sourceTime: 9, audible: true }],
      upcoming: [],
    });
  });

  it('never plays an image overlay', () => {
    const project = sampleProject();
    project.overlays = project.overlays.map((o) => ({ ...o, mediaId: 'm3', sourceStart: 0 }));
    for (const time of [0.5, 2]) {
      const { active, upcoming } = playbackTargets(project, time);
      expect([...active, ...upcoming].map((t) => t.key)).toEqual(['base:m1']);
    }
  });

  it('prepares the next clip from another file at its start', () => {
    const project = withSecondFile();
    expect(playbackTargets(project, 4).upcoming).toEqual([
      { key: 'base:m2', mediaId: 'm2', sourceTime: 0, audible: false },
    ]);
    expect(playbackTargets(project, 5.5)).toEqual({
      active: [{ key: 'base:m2', mediaId: 'm2', sourceTime: 0.5, audible: true }],
      upcoming: [],
    });
  });

  it('plays every active video overlay, lowest layer first', () => {
    const project = sampleProject();
    project.overlays.push({
      ...defined(project.overlays[0]),
      id: 'o2',
      layer: 1,
      start: 2,
      end: 4,
      sourceStart: 0,
    });
    const { active } = playbackTargets(project, 2.5);
    expect(active.map((t) => t.key)).toEqual(['base:m1', 'o1', 'o2']);
    expect(active[2]).toEqual({ key: 'o2', mediaId: 'm2', sourceTime: 0.5, audible: false });
  });

  it('holds the last frame at the end', () => {
    const { active } = playbackTargets(sampleProject(), 99);
    expect(active).toHaveLength(1);
    expect(active[0]?.key).toBe('base:m1');
    expect(active[0]?.sourceTime).toBeCloseTo(10 - 1 / 30, 9);
  });
});

describe('baseKey and isBaseKey', () => {
  it('name the Video row element of a media, and tell it from an overlay id', () => {
    expect(baseKey('m1')).toBe('base:m1');
    expect(isBaseKey(baseKey('m1'))).toBe(true);
    expect(isBaseKey('o1')).toBe(false);
  });
});

describe('seekTime', () => {
  const video = (currentTime: number, duration = 10, seeking = false) => ({
    currentTime,
    duration,
    seeking,
  });

  it('seeks when the video is further from the time than the tolerance, and not otherwise', () => {
    expect(seekTime(video(2), 4, null, 0.001)).toBe(4);
    expect(seekTime(video(3.95), 4, null, 0.12)).toBeNull();
  });

  it('lets a seek under way to the time finish', () => {
    expect(seekTime(video(2, 10, true), 4, 4, 0.001)).toBeNull();
    expect(seekTime(video(2, 10, true), 4, 3, 0.001)).toBe(4);
  });

  it('seeks no further than the end, so a video held there by its element settles', () => {
    // The element keeps currentTime at its 9.9 s duration however far past it is asked to go.
    expect(seekTime(video(5, 9.9), 10, null, 0.001)).toBe(9.9);
    expect(seekTime(video(9.9, 9.9), 10, 9.9, 0.001)).toBeNull();
  });

  it('takes the time as it is while the duration is unknown or endless', () => {
    expect(seekTime(video(0, Number.NaN), 4, null, 0.001)).toBe(4);
    expect(seekTime(video(0, Infinity), 4, null, 0.001)).toBe(4);
  });
});

describe('clipWaiting', () => {
  const at = (readyState: number, seeking = false, ended = false) => ({
    readyState,
    seeking,
    ended,
  });

  it('holds a playing clip until it can play on', () => {
    expect(clipWaiting(at(2), true)).toBe(true);
    expect(clipWaiting(at(3), true)).toBe(false);
    expect(clipWaiting(at(4, true), true)).toBe(true);
    expect(clipWaiting(at(2, false, true), true)).toBe(false);
  });

  it('settles a paused clip once its current frame is there', () => {
    expect(clipWaiting(at(2), false)).toBe(false);
    expect(clipWaiting(at(1), false)).toBe(true);
    expect(clipWaiting(at(4, true), false)).toBe(true);
  });
});
