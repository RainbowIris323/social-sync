import { CANVAS, FPS } from '../project/layout';

/** What the device's built-in WebCodecs encoders and decoders can do for an export. */
export interface ExportCapabilities {
  /** Whether H.264 video can be encoded at 1080×1920, 30 fps. */
  h264Encode: boolean;
  /** Whether AAC-LC audio can be encoded in stereo at 48 kHz. */
  aacEncode: boolean;
  /** Whether the web view has the WebCodecs `AudioEncoder` API at all. */
  audioEncoderPresent: boolean;
  /**
   * Whether the web view has the WebCodecs `AudioDecoder` API. Without it, only uncompressed
   * (PCM, as in most WAV files) audio can be read; MP3, AAC and other compressed audio cannot.
   */
  audioDecoderPresent: boolean;
}

/** Why a device cannot export at all. */
export type UnsupportedReason = 'no-webcodecs' | 'no-h264-encoder';

/** Which AAC encoder an export uses: the device's own, or Mediabunny's bundled add-on. */
export type AudioEncoderChoice = 'native' | 'addon';

/** A plan for an export that can run. */
export interface RunnablePlan {
  /** The export can run. */
  ok: true;
  /** `native` uses the device's AAC encoder; `addon` uses Mediabunny's bundled AAC encoder. */
  audioEncoder: AudioEncoderChoice;
}

/** How an export will run on this device, or the named reason it cannot. */
export type ExportPlan =
  | RunnablePlan
  | {
      /** The export cannot run. */
      ok: false;
      /** `no-webcodecs` when the WebCodecs video encoder is missing, `no-h264-encoder` when it rejects H.264. */
      reason: UnsupportedReason;
    };

/** Why a device cannot export, as a sentence a person can read, for each {@link UnsupportedReason}. */
export const UNSUPPORTED_MESSAGES: Readonly<Record<UnsupportedReason, string>> = {
  'no-webcodecs': 'This device cannot export video: its web view has no WebCodecs video encoder.',
  'no-h264-encoder': 'This device cannot encode H.264 video.',
};

/** The video bitrate used for exports, in bits per second. */
export const EXPORT_VIDEO_BITRATE = 8_000_000;

/** The audio bitrate used for exports, in bits per second. */
export const EXPORT_AUDIO_BITRATE = 128_000;

/** The audio sample rate used for exports, in hertz. */
export const EXPORT_SAMPLE_RATE = 48_000;

/** The number of audio channels in an export. */
export const EXPORT_CHANNELS = 2;

/** The AAC-LC codec string. */
const AAC_LC = 'mp4a.40.2';

/**
 * H.264 codec strings to try, best first: High, Main and Constrained Baseline profiles, all at
 * level 4.0, the lowest level whose frame size limit (8192 macroblocks) fits 1080×1920.
 */
const H264_CANDIDATES = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'];

/**
 * Returns the WebCodecs `VideoEncoder` constructor, or `undefined` when the API is absent.
 *
 * @returns The constructor, if any.
 */
function videoEncoderApi(): typeof VideoEncoder | undefined {
  return (globalThis as { VideoEncoder?: typeof VideoEncoder }).VideoEncoder;
}

/**
 * Returns the WebCodecs `AudioEncoder` constructor, or `undefined` when the API is absent.
 *
 * @returns The constructor, if any.
 */
function audioEncoderApi(): typeof AudioEncoder | undefined {
  return (globalThis as { AudioEncoder?: typeof AudioEncoder }).AudioEncoder;
}

/**
 * Asks an encoder whether it supports a configuration, treating a thrown or rejected check as "no".
 *
 * @param check - The encoder's `isConfigSupported` call.
 * @returns Whether the configuration is supported.
 */
async function isSupported(check: () => Promise<{ supported?: boolean }>): Promise<boolean> {
  try {
    return (await check()).supported === true;
  } catch {
    return false;
  }
}

/**
 * Finds the best H.264 codec string the device can encode at 1080×1920, 30 fps, trying High,
 * then Main, then Constrained Baseline profile.
 *
 * @returns The first accepted codec string, or `null` when none is accepted or WebCodecs is absent.
 */
export async function findH264CodecString(): Promise<string | null> {
  const api = videoEncoderApi();
  if (!api) {
    return null;
  }
  for (const codec of H264_CANDIDATES) {
    const config: VideoEncoderConfig = {
      codec,
      width: CANVAS.width,
      height: CANVAS.height,
      framerate: FPS,
      bitrate: EXPORT_VIDEO_BITRATE,
    };
    if (await isSupported(() => api.isConfigSupported(config))) {
      return codec;
    }
  }
  return null;
}

/**
 * Checks whether the device's WebCodecs audio encoder accepts AAC-LC in stereo at 48 kHz.
 *
 * @returns Whether native AAC encoding is available.
 */
async function canEncodeAacNatively(): Promise<boolean> {
  const api = audioEncoderApi();
  if (!api) {
    return false;
  }
  const config: AudioEncoderConfig = {
    codec: AAC_LC,
    sampleRate: EXPORT_SAMPLE_RATE,
    numberOfChannels: EXPORT_CHANNELS,
    bitrate: EXPORT_AUDIO_BITRATE,
  };
  return isSupported(() => api.isConfigSupported(config));
}

/**
 * Detects what the device's built-in WebCodecs encoders and decoders can do. Returns null when the
 * WebCodecs video encoder API is absent. Checks H.264 at 1080×1920\@30, AAC-LC stereo 48 kHz, and
 * whether the audio encoder and decoder APIs exist.
 *
 * @returns The detected capabilities, or `null` without WebCodecs video encoding.
 */
export async function detectCapabilities(): Promise<ExportCapabilities | null> {
  if (!videoEncoderApi()) {
    return null;
  }
  const [h264, aac] = await Promise.all([findH264CodecString(), canEncodeAacNatively()]);
  return {
    h264Encode: h264 !== null,
    aacEncode: aac,
    audioEncoderPresent: audioEncoderApi() !== undefined,
    audioDecoderPresent: (globalThis as { AudioDecoder?: unknown }).AudioDecoder !== undefined,
  };
}

/**
 * Decides how an export will run from the detected capabilities.
 *
 * @param caps - The detected capabilities, or `null` when WebCodecs is absent.
 * @returns The plan: which AAC encoder to use, or the named reason export cannot run.
 */
export function planExport(caps: ExportCapabilities | null): ExportPlan {
  if (caps === null) {
    return { ok: false, reason: 'no-webcodecs' };
  }
  if (!caps.h264Encode) {
    return { ok: false, reason: 'no-h264-encoder' };
  }
  return { ok: true, audioEncoder: caps.aacEncode ? 'native' : 'addon' };
}
