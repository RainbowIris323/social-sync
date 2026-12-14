import type { Project } from '../project/schema';
import { segmentStart, timelineToSource } from '../project/timeline';
import { sceneTime } from './scene';

/** How far, in seconds, a playing `<video>` may drift from the preview clock before it is sought. */
export const SYNC_TOLERANCE_SECONDS = 0.12;

/** How long, in seconds, before it starts a video is loaded and sought to its first frame. */
export const PREROLL_SECONDS = 2;

/** The prefix of a Video-row playback key, before the media id. */
const BASE_PREFIX = 'base:';

/**
 * Names the decode stream of a media on the Video row: every clip of one media shares it.
 *
 * @param mediaId - The media.
 * @returns `'base:'` followed by the media id.
 */
export function baseKey(mediaId: string): string {
  return `${BASE_PREFIX}${mediaId}`;
}

/**
 * Tells a Video-row playback key from an overlay's, which is the overlay id.
 *
 * @param key - A playback target key.
 * @returns `true` for a key made by `baseKey`.
 */
export function isBaseKey(key: string): boolean {
  return key.startsWith(BASE_PREFIX);
}

/** The parts of a `<video>` element's state that tell whether it can show or play its frame. */
export interface MediaReadiness {
  /** Whether a seek is under way. */
  seeking: boolean;
  /** `HTMLMediaElement.readyState`, from 0 (nothing) to 4 (enough data). */
  readyState: number;
  /** Whether playback reached the end of the file. */
  ended: boolean;
}

/** `HTMLMediaElement.HAVE_CURRENT_DATA`: the frame at the current time can be drawn. */
const HAVE_CURRENT_DATA = 2;

/** `HTMLMediaElement.HAVE_FUTURE_DATA`: playback can go on from the current time. */
const HAVE_FUTURE_DATA = 3;

/**
 * Tells whether the preview clock must hold for the current clip's video. A playing clip waits
 * while it seeks or cannot play on (unless it has ended); a paused one only while it seeks or has
 * no current frame, since a web view may buffer no further than that while paused.
 *
 * @param video - The clip's element state.
 * @param playing - Whether the preview is playing.
 * @returns `true` while the clock should hold.
 */
export function clipWaiting(video: MediaReadiness, playing: boolean): boolean {
  if (video.seeking) {
    return true;
  }
  return playing
    ? video.readyState < HAVE_FUTURE_DATA && !video.ended
    : video.readyState < HAVE_CURRENT_DATA;
}

/** The parts of a `<video>` element's state that decide whether it must seek. */
export interface MediaPosition {
  /** `HTMLMediaElement.currentTime`, in seconds. */
  currentTime: number;
  /** `HTMLMediaElement.duration`: `NaN` before the metadata loads, `Infinity` for a stream. */
  duration: number;
  /** Whether a seek is under way. */
  seeking: boolean;
}

/**
 * Decides whether a video must seek to show a source time, and to where. The time is first
 * clamped to the element's duration when that is known and finite: an element clamps a seek past
 * its end to the end, so without this its current time would stay short of the target and it
 * would seek again on every frame. A seek already under way to within `tolerance` is left to
 * finish.
 *
 * @param video - The element's state.
 * @param sourceTime - The time in the media to show, in seconds.
 * @param pending - The time of the last seek asked for, or `null` before any.
 * @param tolerance - How far, in seconds, the element may be from the time and count as there.
 * @returns The time to seek to, or `null` when no seek is needed.
 */
export function seekTime(
  video: MediaPosition,
  sourceTime: number,
  pending: number | null,
  tolerance: number,
): number | null {
  const wanted = Number.isFinite(video.duration)
    ? Math.min(sourceTime, video.duration)
    : sourceTime;
  const alreadyGoing = video.seeking && pending !== null && Math.abs(pending - wanted) <= tolerance;
  return alreadyGoing || Math.abs(video.currentTime - wanted) <= tolerance ? null : wanted;
}

/**
 * A video that should be loaded, and where in it. `key` is `baseKey(mediaId)` (`'base:'` plus the
 * media id) for the Video row, so clips of one media share an element, or the overlay id for an
 * overlay.
 */
export interface PlaybackTarget {
  /** Which `<video>` element plays it. */
  key: string;
  /** The media played. */
  mediaId: string;
  /** The time in the media, in seconds. */
  sourceTime: number;
  /**
   * Whether its element is heard when the preview has no mixed sound (no Web Audio or no
   * `AudioDecoder`): only the Video row's current clip is. With mixed sound every element is muted.
   */
  audible: boolean;
}

/**
 * Lists the videos the preview needs at a time. Images never appear.
 *
 * @param project - The project.
 * @param time - The timeline time, in seconds; a time at or past the end holds the last frame.
 * @returns `active`: the current clip, audible, then each active video overlay, lowest layer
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
      key: baseKey(current.mediaId),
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
        key: baseKey(next.mediaId),
        mediaId: next.mediaId,
        sourceTime: next.sourceStart,
        audible: false,
      });
    }
  }
  return { active, upcoming };
}
