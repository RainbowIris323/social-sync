import type { Project } from './schema';
import { EPSILON, segmentStart, totalDuration } from './timeline';

/** The shortest fade, in seconds, that keeps a part from starting or stopping with a click. */
export const DECLICK_SECONDS = 0.01;

/** Which kind of sound a part is: the Video row's own, an overlay's, or music. */
export type MixGroup = 'voice' | 'overlay' | 'music';

/** A stretch of one media's sound on the timeline: `sourceStart` is the media time heard at `start`. */
export interface MixPart {
  group: MixGroup;
  mediaId: string;
  start: number;
  end: number;
  sourceStart: number;
  fadeIn: number;
  fadeOut: number;
}

/** The order of the groups when parts start together. */
const GROUP_ORDER: Record<MixGroup, number> = { voice: 0, overlay: 1, music: 2 };

/**
 * Cuts a stretch of a media's sound to what that media can decode and to the timeline.
 *
 * @param part - The stretch as wanted.
 * @param range - The media's decodable sound range, in media seconds.
 * @param total - The length of the timeline.
 * @returns The part cut, or `null` when less than `EPSILON` is left.
 */
function cut(part: MixPart, range: { start: number; end: number }, total: number): MixPart | null {
  // The media time heard at a timeline time t is `sourceStart + (t - start)`.
  const offset = part.sourceStart - part.start;
  const start = Math.max(part.start, 0, range.start - offset);
  const end = Math.min(part.end, total, range.end - offset);
  if (end - start < EPSILON) {
    return null;
  }
  return { ...part, start, end, sourceStart: start + offset };
}

/**
 * Plans what sound plays when: the clips' own sound, the unmuted video overlays and the music.
 *
 * @param project - The project.
 * @param audio - Each media's decodable sound range, in media seconds. A media absent from it
 *   contributes nothing.
 * @returns The parts, each cut to its media's sound and to the timeline, ordered by start and then
 *   voice before overlay before music. Parts shorter than `EPSILON` are left out.
 */
export function mixParts(
  project: Project,
  audio: ReadonlyMap<string, { start: number; end: number }>,
): MixPart[] {
  const total = totalDuration(project.segments);
  const kindOf = new Map(project.media.map((m) => [m.id, m.kind]));
  const wanted: MixPart[] = [];
  project.segments.forEach((segment, index) => {
    const start = segmentStart(project.segments, index);
    wanted.push({
      group: 'voice',
      mediaId: segment.mediaId,
      start,
      end: start + (segment.sourceEnd - segment.sourceStart),
      sourceStart: segment.sourceStart,
      fadeIn: 0,
      fadeOut: 0,
    });
  });
  for (const overlay of project.overlays) {
    if (kindOf.get(overlay.mediaId) === 'video' && !overlay.muted) {
      wanted.push({
        group: 'overlay',
        mediaId: overlay.mediaId,
        start: overlay.start,
        end: overlay.end,
        sourceStart: overlay.sourceStart,
        fadeIn: DECLICK_SECONDS,
        fadeOut: DECLICK_SECONDS,
      });
    }
  }
  for (const item of project.music) {
    wanted.push({
      group: 'music',
      mediaId: item.mediaId,
      start: item.start,
      end: item.end,
      sourceStart: item.sourceStart,
      fadeIn: Math.max(item.fadeIn, DECLICK_SECONDS),
      fadeOut: Math.max(item.fadeOut, DECLICK_SECONDS),
    });
  }
  const parts: MixPart[] = [];
  for (const part of wanted) {
    const range = audio.get(part.mediaId);
    const result = range && cut(part, range, total);
    if (result) {
      parts.push(result);
    }
  }
  return parts.sort((a, b) => a.start - b.start || GROUP_ORDER[a.group] - GROUP_ORDER[b.group]);
}

/**
 * Finds a part's own fade at a timeline time: rising over `fadeIn` from its start and falling
 * over `fadeOut` to its end.
 *
 * @param part - The part.
 * @param time - The timeline time in seconds.
 * @returns The gain from 0 to 1. A fade of 0 gives 1 at its edge.
 */
export function fadeGain(part: MixPart, time: number): number {
  const rise = part.fadeIn > 0 ? (time - part.start) / part.fadeIn : Infinity;
  const fall = part.fadeOut > 0 ? (part.end - time) / part.fadeOut : Infinity;
  return Math.max(0, Math.min(1, rise, fall));
}
