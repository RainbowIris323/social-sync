import { type Input, UnsupportedInputFormatError } from 'mediabunny';
import type { Rotation, Size } from '../project/geometry';
import { EPSILON, MIN_CLIP_SECONDS } from '../project/timeline';

/** What the app needs to know about a media file before using it. */
export interface MediaProbe {
  /** Whether the file is a video or an image. */
  kind: 'video' | 'image';
  /** The length in seconds; 0 for images. */
  durationSeconds: number;
  /** The stored frame size, before rotation; for images, the upright size. */
  codedSize: Size;
  /** The clockwise rotation from the file's metadata; 0 for images. */
  rotation: Rotation;
  /** Whether the file has a sound track. */
  hasAudio: boolean;
  /** The video codec, for example `avc` or `hevc`; `null` without a video track and for images. */
  videoCodec: string | null;
  /** The audio codec, for example `aac`; `null` without a sound track. */
  audioCodec: string | null;
  /** Whether this device can decode the video track; `true` for images. */
  videoDecodable: boolean;
  /** Whether this device can decode the sound track; `false` without one. */
  audioDecodable: boolean;
  /** Whether the video is high dynamic range. */
  hdr: boolean;
}

/**
 * Rewraps a failure with a sentence saying what failed, as the export does.
 *
 * @param what - What was being done, for example "Reading the video file".
 * @param error - The failure.
 * @returns An error whose message starts with `what` and whose cause is the original failure.
 */
function failure(what: string, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  return new Error(`${what} failed: ${detail}`, { cause: error });
}

/**
 * Reads what the app needs to know about a video, without decoding it whole. The input stays
 * open; the caller disposes it.
 *
 * @param input - The opened file, from `openMediaInput` or `openBlobInput`.
 * @returns The probe. A file without a video track has `videoCodec: null`.
 * @throws Error saying the file is not a format the app can read, or what failed while reading it.
 */
export async function probeVideo(input: Input): Promise<MediaProbe> {
  try {
    const [video, audio] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);
    const audioFacts = audio
      ? {
          audioCodec: (await audio.getCodec()) ?? 'unknown',
          audioDecodable: await audio.canDecode(),
        }
      : { audioCodec: null, audioDecodable: false };
    if (!video) {
      return {
        kind: 'video',
        durationSeconds: await input.computeDuration(),
        codedSize: { width: 0, height: 0 },
        rotation: 0,
        hasAudio: audio !== null,
        videoCodec: null,
        videoDecodable: false,
        hdr: false,
        ...audioFacts,
      };
    }
    return {
      kind: 'video',
      durationSeconds: await input.computeDuration(),
      codedSize: { width: await video.getCodedWidth(), height: await video.getCodedHeight() },
      rotation: await video.getRotation(),
      hasAudio: audio !== null,
      videoCodec: (await video.getCodec()) ?? 'unknown',
      videoDecodable: await video.canDecode(),
      hdr: await video.hasHighDynamicRange(),
      ...audioFacts,
    };
  } catch (error) {
    if (error instanceof UnsupportedInputFormatError) {
      throw new Error(
        'The video file is not in a format Social Sync can read. Use an MP4, MOV or WebM file.',
        { cause: error },
      );
    }
    throw failure('Reading the video file', error);
  }
}

/**
 * Decodes an image, applying its orientation metadata.
 *
 * @param blob - The image file.
 * @returns The upright bitmap; the caller closes it.
 * @throws Error saying which formats work when the image cannot be decoded.
 */
async function decodeImage(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob);
  } catch (error) {
    throw new Error('The image could not be decoded. Use a PNG, JPEG or WebP file.', {
      cause: error,
    });
  }
}

/**
 * Reads an image's upright size.
 *
 * @param blob - The image file.
 * @returns The probe, with `kind: 'image'` and duration 0.
 * @throws Error when the image cannot be decoded.
 */
export async function probeImage(blob: Blob): Promise<MediaProbe> {
  const bitmap = await decodeImage(blob);
  try {
    return {
      kind: 'image',
      durationSeconds: 0,
      codedSize: { width: bitmap.width, height: bitmap.height },
      rotation: 0,
      hasAudio: false,
      videoCodec: null,
      audioCodec: null,
      videoDecodable: true,
      audioDecodable: false,
      hdr: false,
    };
  } finally {
    bitmap.close();
  }
}

/**
 * Decodes an image for drawing, scaled down so its longer side is at most `maxSide`. Smaller
 * images keep their size.
 *
 * @param blob - The image file.
 * @param maxSide - The longest side in pixels; 2160 by default.
 * @returns The bitmap; the caller closes it.
 * @throws Error when the image cannot be decoded.
 */
export async function loadImageLayer(blob: Blob, maxSide = 2160): Promise<ImageBitmap> {
  const bitmap = await decodeImage(blob);
  const scale = maxSide / Math.max(bitmap.width, bitmap.height);
  if (scale >= 1) {
    return bitmap;
  }
  try {
    return await createImageBitmap(bitmap, {
      resizeWidth: Math.max(1, Math.round(bitmap.width * scale)),
      resizeHeight: Math.max(1, Math.round(bitmap.height * scale)),
      resizeQuality: 'high',
    });
  } finally {
    bitmap.close();
  }
}

/** Something about an importable file that the person should know. */
export type ImportWarning = 'hdr' | 'no-audio' | 'audio-undecodable';

/** Whether a file can be imported, with warnings, or the reason it cannot. */
export type ImportVerdict =
  | {
      /** The file can be imported. */
      ok: true;
      /** What the person should know about it, in a stable order. */
      warnings: ImportWarning[];
    }
  | {
      /** The file cannot be imported. */
      ok: false;
      /** Why not. */
      reason: 'no-video-track' | 'undecodable-video' | 'too-short';
      /** The reason as a sentence a person can read. */
      message: string;
    };

/** Each {@link ImportWarning} as a sentence a person can read. */
export const IMPORT_WARNING_TEXT: Readonly<Record<ImportWarning, string>> = {
  hdr: 'This is an HDR video. Its colours may look flatter here than in your gallery.',
  'no-audio': 'This video has no sound.',
  'audio-undecodable': "This device cannot read this video's sound. The export will be silent.",
};

/**
 * Decides whether a probed file can be used, before any long copy starts. A video without a
 * video track, whose codec the device cannot decode, or shorter than `MIN_CLIP_SECONDS` (the
 * shortest a clip or an overlay may be) is refused, in either role. Sound warnings apply only to
 * the Video row (`base`): an overlay is often silent, and its sound is not the export's sound.
 *
 * @param probe - The probe.
 * @param role - `base` for the Video row, `overlay` for an overlay.
 * @returns The verdict.
 */
export function checkImportable(probe: MediaProbe, role: 'base' | 'overlay'): ImportVerdict {
  if (probe.kind === 'image') {
    return { ok: true, warnings: [] };
  }
  if (probe.videoCodec === null) {
    return {
      ok: false,
      reason: 'no-video-track',
      message: 'This file has no video in it. Choose a file that contains video.',
    };
  }
  if (!probe.videoDecodable) {
    return {
      ok: false,
      reason: 'undecodable-video',
      message: `This device cannot decode the video's ${probe.videoCodec} codec. Convert it to H.264 (MP4) and try again.`,
    };
  }
  if (probe.durationSeconds < MIN_CLIP_SECONDS - EPSILON) {
    return {
      ok: false,
      reason: 'too-short',
      message: `This video is too short to use. Choose one at least ${String(MIN_CLIP_SECONDS)} seconds long.`,
    };
  }
  const warnings: ImportWarning[] = [];
  if (probe.hdr) {
    warnings.push('hdr');
  }
  if (role === 'base' && !probe.hasAudio) {
    warnings.push('no-audio');
  }
  if (role === 'base' && probe.hasAudio && !probe.audioDecodable) {
    warnings.push('audio-undecodable');
  }
  return { ok: true, warnings };
}
