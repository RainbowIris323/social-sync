import { DESKTOP_PLATFORMS } from '../platform/appInfo';
import type { Project } from '../project/schema';
import { EPSILON, totalDuration } from '../project/timeline';
import { EXPORT_AUDIO_BITRATE, EXPORT_VIDEO_BITRATE } from './capabilities';

/** Why a project cannot be exported as it is: a media file is missing, or it is too long. */
export type ExportBlockReason = 'missing-media' | 'too-long';

/** Thrown by `exportProject` when the project cannot be exported as it is. */
export class ExportBlockedError extends Error {
  /** Why the export is blocked. */
  readonly reason: ExportBlockReason;

  /**
   * Creates the error.
   *
   * @param reason - Why the export is blocked.
   * @param message - The reason as a sentence a person can read.
   */
  constructor(reason: ExportBlockReason, message: string) {
    super(message);
    this.name = 'ExportBlockedError';
    this.reason = reason;
  }
}

/** Thrown by `exportProject` when its signal is aborted. */
export class ExportCancelledError extends Error {
  /** Creates the error. */
  constructor() {
    super('The export was cancelled.');
    this.name = 'ExportCancelledError';
  }
}

/** An export failure that happened after the app went to the background, from {@link describeFailure}. */
export class ExportInterruptedError extends Error {
  /**
   * Creates the error.
   *
   * @param message - A sentence a person can read.
   * @param options - The original failure, as `cause`.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ExportInterruptedError';
  }
}

/** The longest export on a phone, in seconds: about 305 MB at the export bitrates. */
const PHONE_LIMIT_SECONDS = 300;

/** The longest export on a desktop, in seconds. */
const DESKTOP_LIMIT_SECONDS = 900;

/**
 * Gives the longest video a device can export. The whole MP4 is held in memory until it is saved
 * or shared, so its length is capped, lower on phones.
 *
 * @param platform - The platform, as `AppInfo.platform` reports it.
 * @returns 900 seconds on desktop platforms, 300 elsewhere.
 */
export function exportLimitSeconds(platform: string): number {
  return DESKTOP_PLATFORMS.includes(platform) ? DESKTOP_LIMIT_SECONDS : PHONE_LIMIT_SECONDS;
}

/**
 * Estimates an export's size from the export bitrates.
 *
 * @param durationSeconds - The video's length, in seconds.
 * @returns The size in bytes: duration × (video bitrate + audio bitrate) / 8.
 */
export function estimateExportBytes(durationSeconds: number): number {
  return (durationSeconds * (EXPORT_VIDEO_BITRATE + EXPORT_AUDIO_BITRATE)) / 8;
}

/**
 * Says how long a video is, in whole minutes and seconds.
 *
 * @param seconds - The length in seconds.
 * @returns For example `6 min 40 s`, or `40 s` under a minute.
 */
function minutesAndSeconds(seconds: number): string {
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole - minutes * 60;
  return minutes > 0 ? `${String(minutes)} min ${String(rest)} s` : `${String(rest)} s`;
}

/**
 * Checks whether a project can be exported on this device: every media that a clip or an overlay
 * uses must be available, and the video must be no longer than {@link exportLimitSeconds}.
 *
 * @param project - The project.
 * @param available - The ids of the media files that can be read.
 * @param platform - The platform, as `AppInfo.platform` reports it.
 * @returns `ok`, or the reason and a sentence saying what to do.
 */
export function checkExportable(
  project: Project,
  available: ReadonlySet<string>,
  platform: string,
): { ok: true } | { ok: false; reason: ExportBlockReason; message: string } {
  const used = new Set([
    ...project.segments.map((segment) => segment.mediaId),
    ...project.overlays.map((overlay) => overlay.mediaId),
  ]);
  for (const mediaId of used) {
    if (!available.has(mediaId)) {
      const name = project.media.find((media) => media.id === mediaId)?.name ?? mediaId;
      return {
        ok: false,
        reason: 'missing-media',
        message: `Can't export: "${name}" is missing. Locate it or remove it from the project.`,
      };
    }
  }
  const duration = totalDuration(project.segments);
  const limit = exportLimitSeconds(platform);
  if (duration > limit + EPSILON) {
    return {
      ok: false,
      reason: 'too-long',
      message: `This video is ${minutesAndSeconds(duration)} long. This device can export up to ${String(limit / 60)} minutes.`,
    };
  }
  return { ok: true };
}

/** What to say when an export failed after the app went to the background. */
const INTERRUPTED_MESSAGE =
  'The export was interrupted when Social Sync went to the background. Keep the app open and try again.';

/**
 * Explains an export failure. When the app went to the background during the export, the system
 * may have stopped its encoders, so the failure is put down to that and the person is told to
 * keep the app open and try again.
 *
 * @param error - The failure.
 * @param interruptions - How many times the export was sent to the background, from the
 * `PauseGate`.
 * @returns `error` itself when `interruptions` is 0; otherwise an {@link ExportInterruptedError}
 * whose `cause` is `error` (or `error` itself when it already is one).
 */
export function describeFailure(error: unknown, interruptions: number): Error {
  if (interruptions === 0 || error instanceof ExportInterruptedError) {
    return error instanceof Error ? error : new Error(String(error));
  }
  return new ExportInterruptedError(INTERRUPTED_MESSAGE, { cause: error });
}
