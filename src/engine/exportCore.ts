import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
} from 'mediabunny';
import { FPS } from '../project/layout';
import {
  detectCapabilities,
  EXPORT_AUDIO_BITRATE,
  EXPORT_CHANNELS,
  EXPORT_SAMPLE_RATE,
  EXPORT_VIDEO_BITRATE,
  type ExportCapabilities,
  findH264CodecString,
  planExport,
  type RunnablePlan,
  UNSUPPORTED_MESSAGES,
  type UnsupportedReason,
} from './capabilities';
import type { Context2D } from './paint';

/**
 * What an export is doing, in words that can be shown beside the progress percentage:
 * checking the device's encoders, loading the bundled AAC encoder (only on devices without a
 * native one), opening the input files, encoding frames and audio, and writing the MP4 file.
 */
export type ExportStage =
  'checking the device' | 'loading the AAC encoder' | 'opening inputs' | 'encoding' | 'finalising';

/** Thrown by an export when the device lacks an encoder that export needs. */
export class ExportUnsupportedError extends Error {
  /** The named reason, as in `ExportPlan`. */
  readonly reason: UnsupportedReason;

  /**
   * Creates the error for a named reason.
   *
   * @param reason - Why the device cannot export.
   */
  constructor(reason: UnsupportedReason) {
    super(UNSUPPORTED_MESSAGES[reason]);
    this.name = 'ExportUnsupportedError';
    this.reason = reason;
  }
}

/** A canvas an export or the painter draws on: offscreen where the web view has them. */
export type ExportCanvas = HTMLCanvasElement | OffscreenCanvas;

/**
 * Creates a canvas, preferring an `OffscreenCanvas` and falling back to a detached `<canvas>`.
 *
 * @param width - Width in pixels.
 * @param height - Height in pixels.
 * @returns The canvas.
 */
export function createCanvas(width: number, height: number): ExportCanvas {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Returns an opaque 2D context for a canvas.
 *
 * @param canvas - The canvas.
 * @returns The context.
 * @throws Error if the web view cannot provide a 2D canvas context.
 */
export function context2d(canvas: ExportCanvas): Context2D {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) {
    throw new Error(
      'This device could not create a drawing canvas. Close other apps and try again.',
    );
  }
  return context;
}

/**
 * Rewraps a failure with a sentence saying which part of the export failed.
 *
 * @param what - The part of the export, for example "Reading the video".
 * @param error - The failure.
 * @returns An error whose message starts with `what` and whose cause is the original failure.
 */
export function failure(what: string, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  return new Error(`${what} failed: ${detail}`, { cause: error });
}

/**
 * Creates a block of silence.
 *
 * @param frames - The number of audio frames.
 * @param sampleRate - Sample rate in hertz.
 * @param channels - Number of channels.
 * @param startFrame - Where the silence starts, in frames from the start of the clip.
 * @returns The silent sample, in `f32-planar` format; the caller closes it.
 */
export function silence(
  frames: number,
  sampleRate: number,
  channels: number,
  startFrame: number,
): AudioSample {
  return new AudioSample({
    data: new Float32Array(frames * channels),
    format: 'f32-planar',
    numberOfChannels: channels,
    sampleRate,
    timestamp: startFrame / sampleRate,
  });
}

/** What an export learns about the device before it starts. */
export interface PreparedEncoders {
  /** The plan the export runs with. */
  plan: RunnablePlan;
  /** The device's encoders and decoders. */
  caps: ExportCapabilities;
  /** The H.264 codec string to encode with. */
  codecString: string;
}

/**
 * Checks that the device can export and loads the bundled AAC encoder when it has no native one.
 *
 * @param enter - Called with `'loading the AAC encoder'` before the add-on is loaded.
 * @returns The plan, the capabilities and the H.264 codec string.
 * @throws {@link ExportUnsupportedError} when the device lacks WebCodecs or an H.264 encoder.
 * @throws Error when the bundled AAC encoder cannot be loaded.
 */
export async function prepareEncoders(
  enter: (stage: ExportStage) => void,
): Promise<PreparedEncoders> {
  const caps = await detectCapabilities();
  const plan = planExport(caps);
  if (!plan.ok) {
    throw new ExportUnsupportedError(plan.reason);
  }
  if (caps === null) {
    // planExport refuses null capabilities; this only narrows the type.
    throw new ExportUnsupportedError('no-webcodecs');
  }
  const codecString = await findH264CodecString();
  if (codecString === null) {
    throw new ExportUnsupportedError('no-h264-encoder');
  }
  if (plan.audioEncoder === 'addon') {
    enter('loading the AAC encoder');
    try {
      // Loaded only when needed: the add-on carries a WebAssembly build of FFmpeg's AAC encoder.
      const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
      registerAacEncoder();
    } catch (error) {
      throw failure('Loading the bundled AAC encoder', error);
    }
  }
  return { plan, caps, codecString };
}

/** A started MP4 output with its H.264 and AAC sources. */
export interface ExportOutput {
  /** The output, writing into memory. */
  output: Output<Mp4OutputFormat, BufferTarget>;
  /** The video source, capturing the canvas it was made with. */
  video: CanvasSource;
  /** The audio source. */
  audio: AudioSampleSource;
}

/**
 * Starts an in-memory MP4 output with an H.264 track at 30 fps captured from a canvas and an AAC
 * track, at the export bitrates.
 *
 * @param canvas - The canvas each video frame is drawn on.
 * @param codecString - The H.264 codec string, from {@link prepareEncoders}.
 * @param resampleAudio - Whether the audio source converts its input to 48 kHz stereo itself.
 * Mediabunny's conversion needs every sample in one format; without it, every sample added must
 * already be 48 kHz stereo.
 * @returns The output and its sources.
 * @throws Error saying that starting the encoders failed; the output is cancelled first.
 */
export async function startOutput(
  canvas: ExportCanvas,
  codecString: string,
  resampleAudio: boolean,
): Promise<ExportOutput> {
  let output: Output<Mp4OutputFormat, BufferTarget> | null = null;
  try {
    const video = new CanvasSource(canvas, {
      codec: 'avc',
      fullCodecString: codecString,
      quality: new Quality({ bitrate: EXPORT_VIDEO_BITRATE }),
    });
    const audio = new AudioSampleSource({
      codec: 'aac',
      quality: new Quality({ bitrate: EXPORT_AUDIO_BITRATE }),
      ...(resampleAudio
        ? { transform: { numberOfChannels: EXPORT_CHANNELS, sampleRate: EXPORT_SAMPLE_RATE } }
        : {}),
    });
    output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new BufferTarget(),
    });
    output.addVideoTrack(video, { frameRate: FPS });
    output.addAudioTrack(audio);
    await output.start();
    return { output, video, audio };
  } catch (error) {
    await cancelOutput(output);
    throw failure('Starting the encoders', error);
  }
}

/**
 * Finishes an output and returns the MP4 file.
 *
 * @param output - The output, with every frame and sample added.
 * @returns The file.
 * @throws Error saying that writing the MP4 file failed.
 */
export async function finishOutput(output: Output<Mp4OutputFormat, BufferTarget>): Promise<Blob> {
  try {
    await output.finalize();
  } catch (error) {
    throw failure('Writing the MP4 file', error);
  }
  const buffer = output.target.buffer;
  if (!buffer) {
    throw new Error('Writing the MP4 file failed: the file came out empty.');
  }
  return new Blob([buffer], { type: 'video/mp4' });
}

/**
 * Cancels an output that has not finished, releasing its encoders. A failure to cancel is ignored,
 * so that it cannot hide the error that caused the cancel.
 *
 * @param output - The output, or `null` when none was made.
 */
export async function cancelOutput(
  output: Output<Mp4OutputFormat, BufferTarget> | null,
): Promise<void> {
  if (output && output.state !== 'finalized' && output.state !== 'canceled') {
    await output.cancel().catch(() => undefined);
  }
}
