import { FPS } from './layout';
import type { Segment } from './schema';

/** The shortest a clip or item may be, in seconds. */
export const MIN_CLIP_SECONDS = 0.2;

/**
 * Tolerance, in seconds or fractions, for comparing numbers that went through floating-point
 * arithmetic. Compare boundaries as `a <= b + EPSILON` rather than exactly.
 */
export const EPSILON = 1e-9;

/**
 * Rounds a time to the nearest frame.
 *
 * @param seconds - The time in seconds.
 * @returns The time of the nearest frame boundary at `FPS`.
 */
export function snapToFrame(seconds: number): number {
  return Math.round(seconds * FPS) / FPS;
}

/**
 * Returns how long a segment lasts on the timeline.
 *
 * @param segment - The segment.
 * @returns Its length in seconds.
 */
function lengthOf(segment: Segment): number {
  return segment.sourceEnd - segment.sourceStart;
}

/**
 * Adds up the lengths of the clips on the Video row.
 *
 * @param segments - The clips, in order.
 * @returns The length of the timeline in seconds.
 */
export function totalDuration(segments: readonly Segment[]): number {
  return segments.reduce((sum, segment) => sum + lengthOf(segment), 0);
}

/**
 * Finds the timeline time at which a clip starts.
 *
 * @param segments - The clips, in order.
 * @param index - The index of the clip.
 * @returns The sum of the lengths of the clips before it.
 */
export function segmentStart(segments: readonly Segment[], index: number): number {
  return totalDuration(segments.slice(0, index));
}

/**
 * Finds the clip playing at a timeline time and the time within its source.
 * A boundary time belongs to the later clip.
 *
 * @param segments - The clips, in order.
 * @param time - The timeline time in seconds.
 * @returns The clip's index and media id and the source time, or `null` outside the timeline.
 */
export function timelineToSource(
  segments: readonly Segment[],
  time: number,
): { index: number; mediaId: string; sourceTime: number } | null {
  let start = 0;
  for (const [index, segment] of segments.entries()) {
    const end = start + lengthOf(segment);
    if (time >= start && time < end) {
      return { index, mediaId: segment.mediaId, sourceTime: segment.sourceStart + (time - start) };
    }
    start = end;
  }
  return null;
}

/**
 * Splits the clip playing at a time into two. Both halves keep the media and the reframe.
 *
 * @param segments - The clips, in order.
 * @param time - The timeline time to split at, in seconds.
 * @param newId - The id of the later half.
 * @returns A new list with the clip split, or an unchanged copy when the time is within
 * `MIN_CLIP_SECONDS` of either edge of its clip or outside the timeline.
 */
export function splitAt(segments: readonly Segment[], time: number, newId: string): Segment[] {
  const found = timelineToSource(segments, time);
  const segment = found && segments[found.index];
  if (!found || !segment) {
    return [...segments];
  }
  const at = snapToFrame(found.sourceTime);
  if (
    at - segment.sourceStart < MIN_CLIP_SECONDS - EPSILON ||
    segment.sourceEnd - at < MIN_CLIP_SECONDS - EPSILON
  ) {
    return [...segments];
  }
  const result = [...segments];
  result.splice(
    found.index,
    1,
    { ...segment, sourceEnd: at },
    { ...segment, id: newId, sourceStart: at },
  );
  return result;
}

/**
 * Moves one edge of a clip within its source. Nothing but the media and the minimum length limit it.
 *
 * @param segments - The clips, in order.
 * @param index - The index of the clip.
 * @param edge - Which edge to move.
 * @param sourceTime - The wanted source time of the edge, in seconds.
 * @param mediaDuration - The duration of the clip's media, in seconds.
 * @returns A new list with the clip trimmed, snapped to a frame.
 */
export function trimSegment(
  segments: readonly Segment[],
  index: number,
  edge: 'start' | 'end',
  sourceTime: number,
  mediaDuration: number,
): Segment[] {
  const segment = segments[index];
  if (!segment) {
    return [...segments];
  }
  const wanted = snapToFrame(sourceTime);
  const trimmed =
    edge === 'start'
      ? {
          ...segment,
          sourceStart: Math.min(
            Math.max(wanted, 0),
            frameAtOrBefore(segment.sourceEnd - MIN_CLIP_SECONDS),
          ),
        }
      : {
          ...segment,
          sourceEnd: Math.max(
            // Floor to a frame, so the clip never runs past the end of the media.
            Math.min(wanted, frameAtOrBefore(mediaDuration)),
            frameAtOrAfter(segment.sourceStart + MIN_CLIP_SECONDS),
          ),
        };
  return segments.map((s, i) => (i === index ? trimmed : s));
}

/**
 * Finds the latest frame time at or before a time. A frame within `EPSILON` after it counts.
 *
 * @param seconds - The time.
 * @returns The frame time.
 */
function frameAtOrBefore(seconds: number): number {
  return Math.floor(seconds * FPS + EPSILON) / FPS;
}

/**
 * Finds the earliest frame time at or after a time. A frame within `EPSILON` before it counts.
 *
 * @param seconds - The time.
 * @returns The frame time.
 */
function frameAtOrAfter(seconds: number): number {
  return Math.ceil(seconds * FPS - EPSILON) / FPS;
}

/**
 * Removes a clip.
 *
 * @param segments - The clips, in order.
 * @param index - The index of the clip.
 * @returns A new list without the clip, or an unchanged copy when it is the only one.
 */
export function deleteSegment(segments: readonly Segment[], index: number): Segment[] {
  if (segments.length <= 1) {
    return [...segments];
  }
  return segments.filter((_, i) => i !== index);
}

/**
 * Inserts a clip.
 *
 * @param segments - The clips, in order.
 * @param index - Where the clip goes, from 0 to the number of clips.
 * @param segment - The clip to insert.
 * @returns A new list with the clip inserted.
 */
export function insertSegment(
  segments: readonly Segment[],
  index: number,
  segment: Segment,
): Segment[] {
  const result = [...segments];
  result.splice(index, 0, segment);
  return result;
}

/**
 * Swaps a clip with its neighbour.
 *
 * @param segments - The clips, in order.
 * @param index - The index of the clip to move.
 * @param direction - -1 to move it earlier, 1 to move it later.
 * @returns A new list with the clips swapped, or an unchanged copy at either end.
 */
export function moveSegment(
  segments: readonly Segment[],
  index: number,
  direction: -1 | 1,
): Segment[] {
  const other = index + direction;
  const a = segments[index];
  const b = segments[other];
  if (!a || !b) {
    return [...segments];
  }
  const result = [...segments];
  result[index] = b;
  result[other] = a;
  return result;
}
