import { describe, expect, it } from 'vitest';
import { defined } from './testHelpers';
import { defaultReframe } from './reframe';
import type { Segment } from './schema';
import {
  deleteSegment,
  insertSegment,
  moveSegment,
  segmentStart,
  snapToFrame,
  splitAt,
  timelineToSource,
  totalDuration,
  trimSegment,
} from './timeline';

const reframe = defaultReframe({ width: 1920, height: 1080 });

/** A clip of `mediaId` from `sourceStart` to `sourceEnd`. */
function clip(id: string, mediaId: string, sourceStart: number, sourceEnd: number): Segment {
  return { id, mediaId, sourceStart, sourceEnd, reframe };
}

/** The `[sourceStart, sourceEnd]` pairs of a list of segments. */
function ranges(segments: readonly Segment[]): [number, number][] {
  return segments.map((s) => [s.sourceStart, s.sourceEnd]);
}

const segments = [clip('s1', 'm1', 2, 5), clip('s2', 'm1', 8, 10)];

describe('timeline maths', () => {
  it('adds up durations and finds segment starts', () => {
    expect(totalDuration(segments)).toBe(5);
    expect(segmentStart(segments, 1)).toBe(3);
  });

  it('maps timeline time to source time, with a boundary belonging to the later clip', () => {
    expect(timelineToSource(segments, 4)).toEqual({ index: 1, mediaId: 'm1', sourceTime: 9 });
    expect(timelineToSource(segments, 3)).toEqual({ index: 1, mediaId: 'm1', sourceTime: 8 });
    expect(timelineToSource(segments, 5)).toBeNull();
    expect(timelineToSource(segments, -0.1)).toBeNull();
  });

  it('splits a clip into two that keep the media and the reframe', () => {
    const result = splitAt(segments, 1, 's9');
    expect(ranges(result)).toEqual([
      [2, 3],
      [3, 5],
      [8, 10],
    ]);
    expect(result.map((s) => s.id)).toEqual(['s1', 's9', 's2']);
    expect(defined(result[1]).reframe).toEqual(defined(segments[0]).reframe);
  });

  it('does not split too near an edge', () => {
    expect(splitAt(segments, 3, 's9')).toEqual(segments);
    expect(splitAt(segments, 0.1, 's9')).toEqual(segments);
  });

  it('trims either edge, limited only by the media and the minimum length', () => {
    expect(ranges(trimSegment(segments, 0, 'end', 4, 10))).toEqual([
      [2, 4],
      [8, 10],
    ]);
    expect(ranges(trimSegment(segments, 1, 'start', 4.5, 10))).toEqual([
      [2, 5],
      [4.5, 10],
    ]);
    expect(ranges(trimSegment(segments, 0, 'start', -1, 10))).toEqual([
      [0, 5],
      [8, 10],
    ]);
    expect(ranges(trimSegment(segments, 0, 'end', 12, 10))).toEqual([
      [2, 10],
      [8, 10],
    ]);
    expect(ranges(trimSegment(segments, 0, 'end', 2.01, 10))).toEqual([
      [2, 2.2],
      [8, 10],
    ]);
  });

  it('keeps trimmed edges on the frame grid, never past the media', () => {
    const [first] = trimSegment(segments, 0, 'end', 12, 10.013);
    expect(first?.sourceEnd).toBe(10);
    const [short] = trimSegment([clip('a', 'm1', 2.0333, 5)], 0, 'end', 2.05, 10);
    expect(short?.sourceEnd).toBe(snapToFrame(2.0333 + 0.2));
  });

  it('keeps a trimmed clip the minimum length when its other edge is off the frame grid', () => {
    // Rounding 15.0333 - 0.2 to the nearest frame would give 14.8333, leaving 0.19997 s.
    const [start] = trimSegment([clip('a', 'm2', 0, 15.0333)], 0, 'start', 20, 15.0333);
    expect(start?.sourceStart).toBe(14.8);
    // Rounding 1.01 + 0.2 to the nearest frame would give 1.2, leaving 0.19 s.
    const [end] = trimSegment([clip('a', 'm2', 1.01, 5)], 0, 'end', 0, 10);
    expect(end?.sourceEnd).toBe(37 / 30);
  });

  it('deletes a clip unless it is the last one', () => {
    expect(ranges(deleteSegment(segments, 0))).toEqual([[8, 10]]);
    const single = [clip('s2', 'm1', 8, 10)];
    expect(deleteSegment(single, 0)).toEqual(single);
  });

  it('inserts a clip from another video', () => {
    const result = insertSegment(segments, 1, clip('s3', 'm2', 0, 2));
    expect(result.map((s) => s.id)).toEqual(['s1', 's3', 's2']);
    expect(totalDuration(result)).toBe(7);
    expect(timelineToSource(result, 4)).toEqual({ index: 1, mediaId: 'm2', sourceTime: 1 });
  });

  it('moves a clip past its neighbour and stops at the ends', () => {
    expect(ranges(moveSegment(segments, 1, -1))).toEqual([
      [8, 10],
      [2, 5],
    ]);
    expect(moveSegment(segments, 0, -1)).toEqual(segments);
    expect(moveSegment(segments, 1, 1)).toEqual(segments);
  });

  it('snaps to the frame grid', () => {
    expect(snapToFrame(1.0101)).toBe(1);
  });
});
