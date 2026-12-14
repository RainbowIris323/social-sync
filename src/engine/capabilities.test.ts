import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectCapabilities,
  findH264CodecString,
  planExport,
  UNSUPPORTED_MESSAGES,
} from './capabilities';

/** Capabilities of a device with every encoder and decoder the export uses. */
const BASE_CAPS = {
  h264Encode: true,
  aacEncode: true,
  audioEncoderPresent: true,
  audioDecoderPresent: true,
} as const;

describe('planExport', () => {
  it('names missing WebCodecs as the reason when nothing was detected', () => {
    expect(planExport(null)).toEqual({ ok: false, reason: 'no-webcodecs' });
  });

  it('names the missing H.264 encoder as the reason', () => {
    expect(planExport({ ...BASE_CAPS, h264Encode: false })).toEqual({
      ok: false,
      reason: 'no-h264-encoder',
    });
  });

  it('uses the native AAC encoder when the device has one', () => {
    expect(planExport(BASE_CAPS)).toEqual({
      ok: true,
      audioEncoder: 'native',
    });
  });

  it('falls back to the add-on AAC encoder when the device has none', () => {
    expect(planExport({ ...BASE_CAPS, aacEncode: false })).toEqual({
      ok: true,
      audioEncoder: 'addon',
    });
  });

  it('still plans an export without an audio decoder, since WAV needs none', () => {
    expect(
      planExport({
        ...BASE_CAPS,
        aacEncode: false,
        audioEncoderPresent: false,
        audioDecoderPresent: false,
      }),
    ).toEqual({ ok: true, audioEncoder: 'addon' });
  });
});

describe('UNSUPPORTED_MESSAGES', () => {
  it('has a sentence for every reason an export cannot run', () => {
    expect(Object.keys(UNSUPPORTED_MESSAGES).sort()).toEqual(['no-h264-encoder', 'no-webcodecs']);
    for (const message of Object.values(UNSUPPORTED_MESSAGES)) {
      expect(message).toMatch(/^This device .+\.$/);
    }
  });
});

/** Builds a stand-in for `VideoEncoder` or `AudioEncoder` that supports only the listed codec strings. */
function encoderSupporting(codecs: string[]) {
  return {
    isConfigSupported: vi.fn((config: { codec: string }) =>
      Promise.resolve({ supported: codecs.includes(config.codec), config }),
    ),
  };
}

describe('detectCapabilities', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns null when the WebCodecs video encoder is absent', async () => {
    vi.stubGlobal('VideoEncoder', undefined);
    vi.stubGlobal('AudioEncoder', encoderSupporting(['mp4a.40.2']));
    expect(await detectCapabilities()).toBeNull();
  });

  it('reports H.264 and AAC when both encoders accept the export settings', async () => {
    const video = encoderSupporting(['avc1.640028']);
    const audio = encoderSupporting(['mp4a.40.2']);
    vi.stubGlobal('VideoEncoder', video);
    vi.stubGlobal('AudioEncoder', audio);
    vi.stubGlobal('AudioDecoder', {});

    expect(await detectCapabilities()).toEqual(BASE_CAPS);
    expect(video.isConfigSupported).toHaveBeenCalledWith(
      expect.objectContaining({ codec: 'avc1.640028', width: 1080, height: 1920, framerate: 30 }),
    );
    expect(audio.isConfigSupported).toHaveBeenCalledWith(
      expect.objectContaining({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2 }),
    );
  });

  it('reports no AAC encoder when the WebCodecs audio encoder is absent', async () => {
    vi.stubGlobal('VideoEncoder', encoderSupporting(['avc1.640028']));
    vi.stubGlobal('AudioEncoder', undefined);
    vi.stubGlobal('AudioDecoder', {});
    expect(await detectCapabilities()).toEqual({
      ...BASE_CAPS,
      aacEncode: false,
      audioEncoderPresent: false,
    });
  });

  it('reports a missing audio decoder, as on a web view with no WebCodecs audio', async () => {
    vi.stubGlobal('VideoEncoder', encoderSupporting(['avc1.640028']));
    vi.stubGlobal('AudioEncoder', undefined);
    vi.stubGlobal('AudioDecoder', undefined);
    expect(await detectCapabilities()).toEqual({
      h264Encode: true,
      aacEncode: false,
      audioEncoderPresent: false,
      audioDecoderPresent: false,
    });
  });

  it('reports no AAC encoder when the audio encoder rejects AAC', async () => {
    vi.stubGlobal('VideoEncoder', encoderSupporting(['avc1.640028']));
    vi.stubGlobal('AudioEncoder', encoderSupporting(['opus']));
    vi.stubGlobal('AudioDecoder', {});
    expect(await detectCapabilities()).toEqual({ ...BASE_CAPS, aacEncode: false });
  });

  it('reports no H.264 encoder when every profile is rejected', async () => {
    vi.stubGlobal('VideoEncoder', encoderSupporting(['vp8']));
    vi.stubGlobal('AudioEncoder', encoderSupporting(['mp4a.40.2']));
    vi.stubGlobal('AudioDecoder', {});
    expect(await detectCapabilities()).toEqual({ ...BASE_CAPS, h264Encode: false });
  });

  it('treats a config check that throws as unsupported', async () => {
    vi.stubGlobal('VideoEncoder', {
      isConfigSupported: () => Promise.reject(new TypeError('bad config')),
    });
    vi.stubGlobal('AudioEncoder', {
      isConfigSupported: () => Promise.reject(new TypeError('bad config')),
    });
    vi.stubGlobal('AudioDecoder', {});
    expect(await detectCapabilities()).toEqual({
      ...BASE_CAPS,
      h264Encode: false,
      aacEncode: false,
    });
  });
});

describe('findH264CodecString', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('prefers High profile', async () => {
    vi.stubGlobal('VideoEncoder', encoderSupporting(['avc1.640028', 'avc1.4d0028', 'avc1.42e028']));
    expect(await findH264CodecString()).toBe('avc1.640028');
  });

  it('falls back to Main profile', async () => {
    vi.stubGlobal('VideoEncoder', encoderSupporting(['avc1.4d0028', 'avc1.42e028']));
    expect(await findH264CodecString()).toBe('avc1.4d0028');
  });

  it('falls back to Constrained Baseline profile', async () => {
    vi.stubGlobal('VideoEncoder', encoderSupporting(['avc1.42e028']));
    expect(await findH264CodecString()).toBe('avc1.42e028');
  });

  it('returns null when no profile is accepted', async () => {
    vi.stubGlobal('VideoEncoder', encoderSupporting([]));
    expect(await findH264CodecString()).toBeNull();
  });

  it('returns null when the WebCodecs video encoder is absent', async () => {
    vi.stubGlobal('VideoEncoder', undefined);
    expect(await findH264CodecString()).toBeNull();
  });
});
