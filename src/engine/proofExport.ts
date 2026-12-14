import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
  Mp4OutputFormat,
  Output,
  Quality,
  UnsupportedInputFormatError,
} from 'mediabunny';
import { containRect, coverCrop, displaySize, type Rect } from '../project/geometry';
import { ABOVE_HEAD_SLOT, CANVAS, FPS } from '../project/layout';
import {
  detectCapabilities,
  EXPORT_AUDIO_BITRATE,
  EXPORT_CHANNELS,
  EXPORT_SAMPLE_RATE,
  EXPORT_VIDEO_BITRATE,
  findH264CodecString,
  planExport,
  type RunnablePlan,
  UNSUPPORTED_MESSAGES,
  type UnsupportedReason,
} from './capabilities';
import { audioWindow, frameCount, frameTime } from './timing';

/** The three media files the proof clip is made from. */
export interface ProofInputs {
  /** The base video, drawn cover-cropped to the full canvas. Its own audio is ignored. */
  video: Blob;
  /** The image, drawn contained in the slot above the speaker's head. */
  image: Blob;
  /**
   * The file whose audio track becomes the clip's audio, padded with silence when it is shorter
   * than the clip. An audio file or a video file; a file with no audio track gives a silent clip.
   */
  audio: Blob;
}

/** The outcome of a successful proof export. */
export interface ProofResult {
  /** The exported MP4 file. */
  file: Blob;
  /** The plan the export ran with, including which AAC encoder was used. */
  plan: RunnablePlan;
}

/**
 * What an export is doing, in words that can be shown beside the progress percentage:
 * checking the device's encoders, loading the bundled AAC encoder (only on devices without a
 * native one), opening the input files, encoding frames and audio, and writing the MP4 file.
 */
export type ExportStage =
  'checking the device' | 'loading the AAC encoder' | 'opening inputs' | 'encoding' | 'finalising';

/** The facts about an MP4 file that the proof checks. */
export interface Mp4Summary {
  /** Display width in pixels, after rotation. */
  width: number;
  /** Display height in pixels, after rotation. */
  height: number;
  /** The end time of the longest track, in seconds. */
  durationSeconds: number;
  /** The video codec string, for example `avc1.640028`. */
  videoCodec: string;
  /** The audio codec string, for example `mp4a.40.2`, or `null` when there is no audio track. */
  audioCodec: string | null;
}

/** Thrown by {@link exportProofClip} when the device lacks an encoder that export needs. */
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

/** Options for {@link exportProofClip}. */
export interface ProofOptions {
  /** The clip length in seconds: 5 for the proof clip (the default) or 60 for the stress run. */
  durationSeconds?: 5 | 60;
  /**
   * Called as the export advances, with a fraction from 0 to 1 that never decreases, and the
   * current stage. It is also called, with an unchanged fraction, whenever the stage changes. The
   * last call on success is always `(1, 'finalising')`. A callback that takes only the fraction
   * works as before.
   */
  onProgress?: (fraction: number, stage: ExportStage) => void;
}

type Canvas = HTMLCanvasElement | OffscreenCanvas;
type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Creates a canvas, preferring an `OffscreenCanvas` and falling back to a detached `<canvas>`.
 *
 * @param width - Width in pixels.
 * @param height - Height in pixels.
 * @returns The canvas.
 */
function createCanvas(width: number, height: number): Canvas {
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
function context2d(canvas: Canvas): Context2D {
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
function failure(what: string, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  return new Error(`${what} failed: ${detail}`, { cause: error });
}

/**
 * Opens an input file, turning an unreadable format into a readable error.
 *
 * @param blob - The file.
 * @param label - What the file is, for example "video", used in error messages.
 * @param formatsHint - The formats to suggest when the file cannot be read.
 * @returns The input and its tracks.
 */
async function openInput(
  blob: Blob,
  label: string,
  formatsHint: string,
): Promise<{ input: Input; video: InputVideoTrack | null; audio: InputAudioTrack | null }> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const [video, audio] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);
    return { input, video, audio };
  } catch (error) {
    input.dispose();
    if (error instanceof UnsupportedInputFormatError) {
      throw new Error(
        `The ${label} file is not in a format Social Sync can read. Use ${formatsHint}.`,
        {
          cause: error,
        },
      );
    }
    throw failure(`Reading the ${label} file`, error);
  }
}

/**
 * Checks that the device can decode the base video's video track.
 *
 * @param track - The video track.
 * @throws Error naming the codec when the device cannot decode it.
 */
async function assertVideoDecodable(track: InputVideoTrack): Promise<void> {
  if (!(await track.canDecode())) {
    const codec = (await track.getCodec()) ?? 'unknown';
    throw new Error(
      `This device cannot decode the video file's ${codec} codec. Convert it to H.264 (MP4) and try again.`,
    );
  }
}

/**
 * Checks that the device can decode the audio track. Without a WebCodecs audio decoder only
 * uncompressed (PCM) audio can be read, and the message says so rather than blaming the file.
 *
 * @param track - The audio track.
 * @param hasAudioDecoder - Whether the web view has the WebCodecs `AudioDecoder` API.
 * @throws Error explaining what audio the device can read when it cannot decode this track.
 */
async function assertAudioDecodable(
  track: InputAudioTrack,
  hasAudioDecoder: boolean,
): Promise<void> {
  if (await track.canDecode()) {
    return;
  }
  const codec = (await track.getCodec()) ?? 'unknown';
  if (!hasAudioDecoder) {
    throw new Error(
      `This device can only read uncompressed WAV audio: its web view has no audio decoder, so the audio file's ${codec} audio cannot be read. Choose a WAV file as the audio.`,
    );
  }
  throw new Error(
    `This device cannot decode the audio file's ${codec} codec. Convert it to AAC (M4A) or WAV and try again.`,
  );
}

/**
 * Decodes the image and pre-scales it to its place in the above-head slot, so each frame draws a
 * small bitmap rather than a full-size photo.
 *
 * @param blob - The image file.
 * @returns The scaled image and where to draw it on the canvas.
 */
async function prepareImage(blob: Blob): Promise<{ layer: Canvas; rect: Rect }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch (error) {
    throw new Error('The image could not be decoded. Use a PNG, JPEG or WebP file.', {
      cause: error,
    });
  }
  try {
    const rect = containRect({ width: bitmap.width, height: bitmap.height }, ABOVE_HEAD_SLOT);
    const layer = createCanvas(
      Math.max(1, Math.round(rect.width)),
      Math.max(1, Math.round(rect.height)),
    );
    const context = context2d(layer);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, layer.width, layer.height);
    return { layer, rect };
  } finally {
    bitmap.close();
  }
}

/**
 * Returns a settled promise's value, or throws its rejection reason.
 *
 * @param result - The settled result.
 * @returns The value.
 */
function settledValue<T>(result: PromiseSettledResult<T>): T {
  if (result.status === 'rejected') {
    throw result.reason;
  }
  return result.value;
}

/** Shared state that lets one pipeline stop the other when it fails. */
interface Run {
  /** Set when either pipeline has failed. */
  failed: boolean;
}

/**
 * Draws and encodes every video frame: the base video cover-cropped to the canvas, holding its
 * last frame if it is shorter than the clip, with the image on top.
 *
 * @param track - The base video track.
 * @param image - The pre-scaled image and its rectangle.
 * @param clipSeconds - The clip length.
 * @param source - The canvas source feeding the encoder.
 * @param canvas - The canvas the source captures.
 * @param run - Shared failure state.
 * @param onFraction - Called with the fraction of frames done.
 */
async function writeVideo(
  track: InputVideoTrack,
  image: { layer: Canvas; rect: Rect },
  clipSeconds: number,
  source: CanvasSource,
  canvas: Canvas,
  run: Run,
  onFraction: (fraction: number) => void,
): Promise<void> {
  const context = context2d(canvas);
  const rotation = await track.getRotation();
  const upright = displaySize(
    { width: await track.getSquarePixelWidth(), height: await track.getSquarePixelHeight() },
    rotation,
  );
  const crop = coverCrop(upright, CANVAS.width / CANVAS.height);
  // The sink applies the rotation metadata, crops in upright pixels and scales to the canvas size,
  // reusing one canvas so at most a few decoded frames exist at once.
  const sink = new CanvasSink(track, {
    rotation,
    crop: {
      left: Math.round(crop.x),
      top: Math.round(crop.y),
      width: Math.max(1, Math.round(crop.width)),
      height: Math.max(1, Math.round(crop.height)),
    },
    width: CANVAS.width,
    height: CANVAS.height,
    fit: 'fill',
    poolSize: 1,
  });

  const start = await track.getFirstTimestamp();
  const frames = frameCount(clipSeconds, FPS);
  function* sourceTimes(): Generator<number> {
    for (let index = 0; index < frames; index++) {
      yield start + frameTime(index, FPS);
    }
  }

  let index = 0;
  // A timestamp past the source's end yields its last frame, which holds it for the rest of the clip.
  for await (const frame of sink.canvasesAtTimestamps(sourceTimes())) {
    if (run.failed) {
      return;
    }
    context.fillStyle = '#000';
    context.fillRect(0, 0, CANVAS.width, CANVAS.height);
    if (frame) {
      context.drawImage(frame.canvas, 0, 0);
    }
    context.drawImage(image.layer, image.rect.x, image.rect.y, image.rect.width, image.rect.height);
    await source.add(frameTime(index, FPS), 1 / FPS);
    index++;
    onFraction(index / frames);
  }
}

/**
 * Creates a block of silence matching the source audio's sample rate and channel count.
 *
 * @param frames - The number of audio frames.
 * @param sampleRate - Sample rate in hertz.
 * @param channels - Number of channels.
 * @param startFrame - Where the silence starts, in frames from the start of the clip.
 * @returns The silent sample; the caller closes it.
 */
function silence(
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

/**
 * Decodes the audio track in chunks and encodes it from the start of the clip, cut at the clip's
 * end and padded with silence when shorter. With no audio track the clip is silent.
 *
 * @param track - The audio track, or `null` for silence.
 * @param clipSeconds - The clip length.
 * @param source - The audio source feeding the encoder, which resamples to stereo 48 kHz.
 * @param run - Shared failure state.
 * @param onFraction - Called with the fraction of the clip's audio done.
 */
async function writeAudio(
  track: InputAudioTrack | null,
  clipSeconds: number,
  source: AudioSampleSource,
  run: Run,
  onFraction: (fraction: number) => void,
): Promise<void> {
  // The first decoded sample decides the format; silence must match it, as Mediabunny requires
  // constant parameters before it resamples.
  let sampleRate = EXPORT_SAMPLE_RATE;
  let channels = EXPORT_CHANNELS;
  let written = 0;

  if (track) {
    const start = await track.getFirstTimestamp();
    const { copySeconds } = audioWindow((await track.computeDuration()) - start, clipSeconds);
    let copyFrames: number | null = null;
    const sink = new AudioSampleSink(track);
    for await (const sample of sink.samples(start, start + copySeconds)) {
      try {
        if (run.failed) {
          return;
        }
        if (copyFrames === null) {
          sampleRate = sample.sampleRate;
          channels = sample.numberOfChannels;
          copyFrames = Math.round(copySeconds * sampleRate);
        }
        const keep = Math.min(sample.numberOfFrames, copyFrames - written);
        if (keep <= 0) {
          break;
        }
        const piece = keep < sample.numberOfFrames ? sample.trim(0, keep) : sample;
        try {
          piece.setTimestamp(written / sampleRate);
          await source.add(piece);
        } finally {
          if (piece !== sample) {
            piece.close();
          }
        }
        written += keep;
        onFraction(written / (clipSeconds * sampleRate));
      } finally {
        sample.close();
      }
    }
  }

  const clipFrames = Math.round(clipSeconds * sampleRate);
  while (written < clipFrames) {
    if (run.failed) {
      return;
    }
    // At most one second per block, so long gaps need no large allocations.
    const frames = Math.min(sampleRate, clipFrames - written);
    const block = silence(frames, sampleRate, channels, written);
    try {
      await source.add(block);
    } finally {
      block.close();
    }
    written += frames;
    onFraction(written / clipFrames);
  }
}

/**
 * Exports the proof clip: a 1080×1920, 30 fps H.264/AAC MP4 with the base video cover-cropped to
 * the full canvas, the image contained in ABOVE_HEAD_SLOT, and the audio track of `audio` only
 * (an audio or a video file), padded with silence. Inputs are read in chunks and frames are
 * processed one at a time.
 *
 * @param inputs - The video, image and audio files.
 * @param options - Clip length (5 s by default, or 60 s) and a progress callback.
 * @returns The MP4 file and the plan it was made with.
 * @throws {@link ExportUnsupportedError} when the device lacks WebCodecs or an H.264 encoder.
 * @throws Error with a readable message for any other failure, such as an unreadable input.
 */
export async function exportProofClip(
  inputs: ProofInputs,
  options: ProofOptions = {},
): Promise<ProofResult> {
  const clipSeconds = options.durationSeconds ?? 5;

  let lastFraction = 0;
  let stage: ExportStage = 'checking the device';
  let videoFraction = 0;
  let audioFraction = 0;
  const enter = (next: ExportStage) => {
    stage = next;
    options.onProgress?.(lastFraction, stage);
  };
  const report = () => {
    // Held just below 1 until the file is finalised, and never moves backwards.
    const fraction = Math.min(0.99, (videoFraction + audioFraction) / 2);
    if (fraction > lastFraction) {
      lastFraction = fraction;
      options.onProgress?.(fraction, stage);
    }
  };

  enter('checking the device');
  const caps = await detectCapabilities();
  const plan = planExport(caps);
  if (!plan.ok) {
    throw new ExportUnsupportedError(plan.reason);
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

  const opened: Input[] = [];
  let output: Output<Mp4OutputFormat, BufferTarget> | null = null;
  try {
    enter('opening inputs');
    // Settle all three before acting, so every input that did open is disposed if another fails.
    const [videoOpen, audioOpen, imageReady] = await Promise.allSettled([
      openInput(inputs.video, 'video', 'an MP4, MOV or WebM file'),
      openInput(
        inputs.audio,
        'audio',
        'an audio file (MP3, M4A, WAV, OGG or FLAC) or a video file with sound (MP4 or MOV)',
      ),
      prepareImage(inputs.image),
    ]);
    for (const result of [videoOpen, audioOpen]) {
      if (result.status === 'fulfilled') {
        opened.push(result.value.input);
      }
    }
    const video = settledValue(videoOpen);
    const audio = settledValue(audioOpen);
    const image = settledValue(imageReady);
    if (!video.video) {
      throw new Error('The video file has no video track. Choose a file that contains video.');
    }
    await assertVideoDecodable(video.video);
    if (audio.audio) {
      // `caps` is non-null here: planExport returns a failed plan for null.
      await assertAudioDecodable(audio.audio, caps?.audioDecoderPresent ?? false);
    }

    const canvas = createCanvas(CANVAS.width, CANVAS.height);
    let videoSource: CanvasSource;
    let audioSource: AudioSampleSource;
    try {
      videoSource = new CanvasSource(canvas, {
        codec: 'avc',
        fullCodecString: codecString,
        quality: new Quality({ bitrate: EXPORT_VIDEO_BITRATE }),
      });
      audioSource = new AudioSampleSource({
        codec: 'aac',
        quality: new Quality({ bitrate: EXPORT_AUDIO_BITRATE }),
        transform: { numberOfChannels: EXPORT_CHANNELS, sampleRate: EXPORT_SAMPLE_RATE },
      });
      output = new Output({
        format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
        target: new BufferTarget(),
      });
      output.addVideoTrack(videoSource, { frameRate: FPS });
      output.addAudioTrack(audioSource);
      await output.start();
    } catch (error) {
      throw failure('Starting the encoders', error);
    }

    enter('encoding');
    // Video and audio run side by side so the muxer can interleave them as they arrive.
    const run: Run = { failed: false };
    let firstFailure: unknown = null;
    const guard = (task: Promise<void>, what: string) =>
      task.catch((error: unknown) => {
        if (!run.failed) {
          run.failed = true;
          firstFailure = failure(what, error);
        }
      });
    const videoTrack = video.video;
    await Promise.all([
      guard(
        writeVideo(videoTrack, image, clipSeconds, videoSource, canvas, run, (fraction) => {
          videoFraction = fraction;
          report();
        }),
        'Processing the video',
      ),
      guard(
        writeAudio(audio.audio, clipSeconds, audioSource, run, (fraction) => {
          audioFraction = fraction;
          report();
        }),
        'Processing the audio',
      ),
    ]);
    if (run.failed) {
      throw firstFailure;
    }

    enter('finalising');
    try {
      await output.finalize();
    } catch (error) {
      throw failure('Writing the MP4 file', error);
    }
    const buffer = output.target.buffer;
    if (!buffer) {
      throw new Error('Writing the MP4 file failed: the file came out empty.');
    }
    options.onProgress?.(1, stage);
    return { file: new Blob([buffer], { type: 'video/mp4' }), plan };
  } catch (error) {
    if (output && output.state !== 'finalized' && output.state !== 'canceled') {
      // Release the encoders; a failure here must not hide the error that caused it.
      await output.cancel().catch(() => undefined);
    }
    throw error;
  } finally {
    for (const input of opened) {
      input.dispose();
    }
  }
}

/**
 * Reads the size, duration and codecs of an MP4 file, streaming it rather than reading it whole.
 *
 * @param file - The MP4 file.
 * @returns Its summary.
 * @throws Error when the file cannot be read or has no video track.
 */
export async function probeMp4(file: Blob): Promise<Mp4Summary> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) {
      throw new Error('The file has no video track.');
    }
    const audio = await input.getPrimaryAudioTrack();
    return {
      width: await video.getDisplayWidth(),
      height: await video.getDisplayHeight(),
      durationSeconds: await input.computeDuration(),
      videoCodec: (await video.getCodecParameterString()) ?? (await video.getCodec()) ?? 'unknown',
      audioCodec: audio
        ? ((await audio.getCodecParameterString()) ?? (await audio.getCodec()))
        : null,
    };
  } catch (error) {
    if (error instanceof UnsupportedInputFormatError) {
      throw new Error('The file is not an MP4 that can be read.', { cause: error });
    }
    throw error;
  } finally {
    input.dispose();
  }
}
