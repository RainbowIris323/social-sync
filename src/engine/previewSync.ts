import type { Project } from '../project/schema';
import { segmentStart, timelineToSource } from '../project/timeline';
import { sceneTime } from './scene';

/** How far, in seconds, a playing `<video>` may drift from the preview clock before it is sought. */
export const SYNC_TOLERANCE_SECONDS = 0.12;

/** How long, in seconds, before it starts a video is loaded and sought to its first frame. */
export const PREROLL_SECONDS = 2;

/**
 * A video that should be loaded, and where in it. `key` is `'base:'` plus the media id for the
 * Video row, so clips of one media share an element, or the overlay id for an overlay.
 */
export interface PlaybackTarget {
  /** Which `<video>` element plays it. */
  key: string;
  /** The media played. */
  mediaId: string;
  /** The time in the media, in seconds. */
  sourceTime: number;
  /** Whether its sound is heard: only the Video row's current clip is. */
  audible: boolean;
}

/**
 * Lists the videos the preview needs at a time. Images never appear.
 *
 * @param project - The project.
 * @param time - The timeline time, in seconds; a time at or past the end holds the last frame.
 * @returns `active`: the current clip, with sound, then each active video overlay, lowest layer
 * first. `upcoming`: video overlays starting within `PREROLL_SECONDS`, then the next clip when it
 * starts within `PREROLL_SECONDS` and comes from another media, each at its first source time.
 */
export function playbackTargets(
  project: Project,
  time: number,
): { active: PlaybackTarget[]; upcoming: PlaybackTarget[] } {
  const at = sceneTime(project, time);
  const isVideo = (mediaId: string): boolean =>
    project.media.find((m) => m.id === mediaId)?.kind === 'video';
  const active: PlaybackTarget[] = [];
  const upcoming: PlaybackTarget[] = [];

  const current = timelineToSource(project.segments, at);
  if (current) {
    active.push({
      key: `base:${current.mediaId}`,
      mediaId: current.mediaId,
      sourceTime: current.sourceTime,
      audible: true,
    });
  }

  const overlays = project.overlays
    .filter((o) => isVideo(o.mediaId) && o.start <= at + PREROLL_SECONDS && at < o.end)
    .sort((a, b) => a.layer - b.layer);
  for (const overlay of overlays) {
    const started = overlay.start <= at;
    (started ? active : upcoming).push({
      key: overlay.id,
      mediaId: overlay.mediaId,
      sourceTime: started ? overlay.sourceStart + at - overlay.start : overlay.sourceStart,
      audible: false,
    });
  }

  if (current) {
    const nextIndex = current.index + 1;
    const next = project.segments[nextIndex];
    if (
      next &&
      next.mediaId !== current.mediaId &&
      segmentStart(project.segments, nextIndex) - at <= PREROLL_SECONDS
    ) {
      upcoming.push({
        key: `base:${next.mediaId}`,
        mediaId: next.mediaId,
        sourceTime: next.sourceStart,
        audible: false,
      });
    }
  }
  return { active, upcoming };
}
