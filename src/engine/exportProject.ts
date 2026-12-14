import { DESKTOP_PLATFORMS } from '../platform/appInfo';
import type { MediaAccess } from '../platform/storage';
import { CANVAS, FPS } from '../project/layout';
import { mixParts } from '../project/mix';
import type { Project } from '../project/schema';
import { EPSILON, totalDuration } from '../project/timeline';
import {
  EXPORT_AUDIO_BITRATE,
  EXPORT_SAMPLE_RATE,
  EXPORT_VIDEO_BITRATE,
  type RunnablePlan,
} from './capabilities';
import {
  createCanvas,
  type ExportStage,
  failure,
  finishOutput,
  prepareEncoders,
  startOutput,
} from './exportCore';
import { type HeldResources, openMedia, releaseHeld, soundRanges } from './exportMedia';
import { writeSound } from './exportSound';
import { writeVideo } from './exportVideo';
import { createMixer } from './mixer';
import { type PauseGate, whenResumedOrAborted } from './pauseGate';
import { frameCount } from './timing';

export { type ExportStage, ExportUnsupportedError } from './exportCore';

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
 * Says how long a video is, in whole minutes and seconds, rounded up so that a video just over a
 * limit never reads as exactly at it.
 *
 * @param seconds - The length in seconds.
 * @returns For example `6 min 40 s`, `5 min 1 s` for 300.4 s, or `40 s` under a minute.
 */
function minutesAndSeconds(seconds: number): string {
  const whole = Math.ceil(seconds - EPSILON);
  const minutes = Math.floor(whole / 60);
  const rest = whole - minutes * 60;
  return minutes > 0 ? `${String(minutes)} min ${String(rest)} s` : `${String(rest)} s`;
}

/**
 * Checks whether a project can be exported on this device: every media that a clip, an overlay or
 * a music item uses must be available, and the video must be no longer than {@link exportLimitSeconds}.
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
    ...project.music.map((item) => item.mediaId),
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
 * @returns `error` itself when `interruptions` is 0, when it is an {@link ExportCancelledError} (a
 * cancel the person asked for is not a failure) or already an {@link ExportInterruptedError};
 * otherwise an {@link ExportInterruptedError} whose `cause` is `error`.
 */
export function describeFailure(error: unknown, interruptions: number): Error {
  if (
    interruptions === 0 ||
    error instanceof ExportCancelledError ||
    error instanceof ExportInterruptedError
  ) {
    return error instanceof Error ? error : new Error(String(error));
  }
  return new ExportInterruptedError(INTERRUPTED_MESSAGE, { cause: error });
}

/** What to export. */
export interface ExportRequest {
  /** The project. */
  project: Project;
  /** A way to read each media file, by media id, from `Storage.accessMedia`. */
  access: ReadonlyMap<string, MediaAccess>;
  /** The platform, as `AppInfo.platform` reports it; it sets the length limit. */
  platform: string;
}

/** Options for {@link exportProject}. */
export interface ExportOptions {
  /**
   * Called as the export advances, with a fraction from 0 to 1 that never decreases, and the
   * current stage. It is also called, with an unchanged fraction, whenever the stage changes. The
   * last call on success is always `(1, 'finalising')`.
   */
  onProgress?: (fraction: number, stage: ExportStage) => void;
  /** Cancels the export, which then rejects with {@link ExportCancelledError}. */
  signal?: AbortSignal;
  /** Pauses the export while it is paused, for example while the app is in the background. */
  pauseGate?: PauseGate;
}

/** The outcome of a successful export. */
export interface ExportResult {
  /** The MP4 file, held in memory. */
  file: Blob;
  /** The plan the export ran with, including which AAC encoder was used. */
  plan: RunnablePlan;
  /** The video's length in seconds: the length of the Video row. */
  durationSeconds: number;
}

/**
 * Runs an export; {@link exportProject} races it against the abort signal.
 *
 * @param request - The project, a way to read its media, and the platform.
 * @param options - Progress, cancellation and a pause gate.
 * @param held - Receives what the export opens, so it can be released even if this never settles.
 * @returns The export.
 */
async function runExport(
  request: ExportRequest,
  options: ExportOptions,
  held: HeldResources,
): Promise<ExportResult> {
  const { project, access, platform } = request;
  const { signal, pauseGate } = options;
  const durationSeconds = totalDuration(project.segments);
  // Nothing is reported once the export is cancelled, though stalled work may still be ending.
  const onProgress = (fraction: number, stage: ExportStage): void => {
    if (!signal?.aborted) {
      options.onProgress?.(fraction, stage);
    }
  };

  let lastFraction = 0;
  let stage: ExportStage = 'checking the device';
  let videoFraction = 0;
  let audioFraction = 0;
  const enter = (next: ExportStage): void => {
    stage = next;
    onProgress(lastFraction, stage);
  };
  const report = (): void => {
    // Held just below 1 until the file is finalised, and never moves backwards.
    const fraction = Math.min(0.99, (videoFraction + audioFraction) / 2);
    if (fraction > lastFraction) {
      lastFraction = fraction;
      onProgress(fraction, stage);
    }
  };
  const throwIfCancelled = (): void => {
    if (signal?.aborted) {
      throw new ExportCancelledError();
    }
  };

  enter('checking the device');
  throwIfCancelled();
  const verdict = checkExportable(project, new Set(access.keys()), platform);
  if (!verdict.ok) {
    throw new ExportBlockedError(verdict.reason, verdict.message);
  }
  const { plan, codecString } = await prepareEncoders(enter);
  throwIfCancelled();

  try {
    enter('opening inputs');
    const media = await openMedia(project, access, held.inputs, held.bitmaps);
    const parts = mixParts(project, await soundRanges(media.sounds));
    const totalFrames = Math.round(durationSeconds * EXPORT_SAMPLE_RATE);
    throwIfCancelled();

    const canvas = createCanvas(CANVAS.width, CANVAS.height);
    // Without a transform: the sound is converted to 48 kHz stereo before it reaches the source.
    const started = await startOutput(canvas, codecString, false);
    held.output = started.output;

    enter('encoding');
    // Video and audio run side by side so the muxer can interleave them as they arrive.
    // Shared by both, so that when one fails or is cancelled the other stops at its next step.
    const run: { failed: boolean; firstFailure: unknown } = { failed: false, firstFailure: null };
    const checkpoint = async (): Promise<boolean> => {
      throwIfCancelled();
      if (!run.failed && pauseGate?.paused) {
        await whenResumedOrAborted(pauseGate, signal);
        throwIfCancelled();
      }
      return !run.failed;
    };
    const guard = (task: () => Promise<void>, what: string): Promise<void> =>
      task().catch((error: unknown) => {
        if (!run.failed) {
          run.failed = true;
          run.firstFailure = error instanceof ExportCancelledError ? error : failure(what, error);
        }
      });
    await Promise.all([
      guard(
        () =>
          writeVideo({
            project,
            frames: frameCount(durationSeconds, FPS),
            tracks: media.videos,
            images: media.images,
            canvas,
            source: started.video,
            checkpoint,
            onFraction: (fraction) => {
              videoFraction = fraction;
              report();
            },
          }),
        'Processing the video',
      ),
      guard(
        () =>
          writeSound({
            mixer: createMixer({
              parts,
              tracks: media.sounds,
              settings: project.mix,
              totalFrames,
            }),
            totalFrames,
            source: started.audio,
            checkpoint,
            onFraction: (fraction) => {
              audioFraction = fraction;
              report();
            },
          }),
        'Processing the audio',
      ),
    ]);
    if (run.failed) {
      throw run.firstFailure;
    }

    enter('finalising');
    const file = await finishOutput(started.output);
    onProgress(1, stage);
    return { file, plan, durationSeconds };
  } finally {
    await releaseHeld(held);
  }
}

/**
 * Exports a project as a 1080×1920, 30 fps H.264/AAC MP4, held in memory. Every frame is
 * described by `buildScene` and painted by `drawScene`, as the preview paints it, from frames
 * decoded by Mediabunny; the sound is the mix of the clips' own sound, the unmuted video overlays'
 * and the music, from `mixParts` and `createMixer`. Media is read by byte range or in chunks,
 * never whole (images excepted).
 *
 * @param request - The project, a way to read its media, and the platform.
 * @param options - Progress, cancellation and a pause gate.
 * @returns The MP4 file, the plan it was made with and its length.
 * @throws {@link ExportBlockedError} when a media is missing or the video is too long, before
 * anything is opened.
 * @throws {@link ExportUnsupportedError} when the device lacks WebCodecs or an H.264 encoder.
 * @throws {@link ExportCancelledError} as soon as `signal` aborts, even when a decode or an encode
 * has stalled (as WebKit's can while the app is in the background); the clean-up then goes on in
 * the background.
 * @throws Error with a readable message for any other failure. In every case the output is
 * cancelled, every decode stream closed and every input disposed.
 */
export async function exportProject(
  request: ExportRequest,
  options: ExportOptions = {},
): Promise<ExportResult> {
  const { signal } = options;
  const held: HeldResources = { inputs: [], bitmaps: [], output: null };
  const work = runExport(request, options, held);
  if (!signal) {
    return work;
  }
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      reject(new ExportCancelledError());
    };
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
  try {
    return await Promise.race([work, aborted]);
  } catch (error) {
    if (!signal.aborted) {
      throw error;
    }
    // The work may be waiting on a decode or encode that never settles. Disposing the inputs ends
    // their decoding and the output is cancelled; the work's own ending is awaited by nobody.
    void work.catch(() => undefined);
    void releaseHeld(held);
    throw error instanceof ExportCancelledError ? error : new ExportCancelledError();
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
