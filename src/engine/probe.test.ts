import { describe, expect, it } from 'vitest';
import { checkImportable, IMPORT_WARNING_TEXT, type MediaProbe } from './probe';

/** A decodable 1080p video with sound, to vary in each test. */
const VIDEO: MediaProbe = {
  kind: 'video',
  durationSeconds: 12,
  codedSize: { width: 1920, height: 1080 },
  rotation: 0,
  hasAudio: true,
  videoCodec: 'avc',
  audioCodec: 'aac',
  videoDecodable: true,
  audioDecodable: true,
  hdr: false,
};

describe('checkImportable', () => {
  it('refuses a video the device cannot decode, naming the codec', () => {
    const probe: MediaProbe = { ...VIDEO, videoCodec: 'hevc', videoDecodable: false };
    expect(checkImportable(probe, 'base')).toEqual({
      ok: false,
      reason: 'undecodable-video',
      message:
        "This device cannot decode the video's hevc codec. Convert it to H.264 (MP4) and try again.",
    });
  });

  it('refuses a file without a video track', () => {
    const verdict = checkImportable({ ...VIDEO, videoCodec: null, videoDecodable: false }, 'base');
    expect(verdict).toMatchObject({ ok: false, reason: 'no-video-track' });
  });

  it('refuses a video shorter than a clip may be, as a clip or an overlay, but not an image', () => {
    const refusal = {
      ok: false,
      reason: 'too-short',
      message: 'This video is too short to use. Choose one at least 0.2 seconds long.',
    };
    const tiny: MediaProbe = { ...VIDEO, durationSeconds: 0.133 };
    expect(checkImportable(tiny, 'base')).toEqual(refusal);
    expect(checkImportable(tiny, 'overlay')).toEqual(refusal);
    expect(checkImportable({ ...VIDEO, durationSeconds: 0 }, 'base')).toEqual(refusal);
    expect(checkImportable({ ...VIDEO, durationSeconds: 0.2 }, 'base')).toEqual({
      ok: true,
      warnings: [],
    });
  });

  it('accepts HDR with a warning', () => {
    expect(checkImportable({ ...VIDEO, hdr: true }, 'base')).toEqual({
      ok: true,
      warnings: ['hdr'],
    });
  });

  it('warns about a silent base video but not a silent overlay', () => {
    const silent: MediaProbe = {
      ...VIDEO,
      hasAudio: false,
      audioCodec: null,
      audioDecodable: false,
    };
    expect(checkImportable(silent, 'base')).toEqual({ ok: true, warnings: ['no-audio'] });
    expect(checkImportable(silent, 'overlay')).toEqual({ ok: true, warnings: [] });
  });

  it('warns when the base video has sound the device cannot read', () => {
    expect(checkImportable({ ...VIDEO, audioDecodable: false }, 'base')).toEqual({
      ok: true,
      warnings: ['audio-undecodable'],
    });
  });

  it('accepts a plain video and an image without warnings', () => {
    expect(checkImportable(VIDEO, 'base')).toEqual({ ok: true, warnings: [] });
    const image: MediaProbe = {
      ...VIDEO,
      kind: 'image',
      durationSeconds: 0,
      hasAudio: false,
      videoCodec: null,
      audioCodec: null,
      audioDecodable: false,
    };
    expect(checkImportable(image, 'overlay')).toEqual({ ok: true, warnings: [] });
  });
});

describe('checkImportable as music', () => {
  /** A decodable 3-minute MP3, as `probeAudio` describes it. */
  const SONG: MediaProbe = {
    kind: 'audio',
    durationSeconds: 180,
    codedSize: { width: 1, height: 1 },
    rotation: 0,
    hasAudio: true,
    videoCodec: null,
    audioCodec: 'mp3',
    videoDecodable: false,
    audioDecodable: true,
    hdr: false,
  };

  it('accepts a decodable sound file without warnings', () => {
    expect(checkImportable(SONG, 'music')).toEqual({ ok: true, warnings: [] });
  });

  it('refuses a file with no sound', () => {
    const silent: MediaProbe = {
      ...SONG,
      hasAudio: false,
      audioCodec: null,
      audioDecodable: false,
    };
    expect(checkImportable(silent, 'music')).toEqual({
      ok: false,
      reason: 'no-audio-track',
      message: 'This file has no sound in it. Choose a music file.',
    });
  });

  it('refuses sound the device cannot decode, naming the codec', () => {
    expect(
      checkImportable({ ...SONG, audioCodec: 'flac', audioDecodable: false }, 'music'),
    ).toEqual({
      ok: false,
      reason: 'undecodable-audio',
      message:
        "This device cannot read this file's flac sound. Convert it to MP3 or M4A and try again.",
    });
  });

  it('refuses a sound shorter than 1 second', () => {
    const refusal = {
      ok: false,
      reason: 'too-short',
      message: 'This sound is too short to use. Choose one at least 1 second long.',
    };
    expect(checkImportable({ ...SONG, durationSeconds: 0.9 }, 'music')).toEqual(refusal);
    expect(checkImportable({ ...SONG, durationSeconds: 1 }, 'music')).toEqual({
      ok: true,
      warnings: [],
    });
  });

  it('refuses a sound file as a clip or an overlay, for want of video', () => {
    expect(checkImportable(SONG, 'base')).toMatchObject({ ok: false, reason: 'no-video-track' });
    expect(checkImportable(SONG, 'overlay')).toMatchObject({
      ok: false,
      reason: 'no-video-track',
    });
  });
});

describe('IMPORT_WARNING_TEXT', () => {
  it('says each warning in a sentence', () => {
    expect(IMPORT_WARNING_TEXT.hdr).toBe(
      'This is an HDR video. Its colours may look flatter here than in your gallery.',
    );
    expect(IMPORT_WARNING_TEXT['no-audio']).toBe('This video has no sound.');
    expect(IMPORT_WARNING_TEXT['audio-undecodable']).toBe(
      "This device cannot read this video's sound. The export will be silent.",
    );
  });
});
