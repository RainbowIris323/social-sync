import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openBlobInput, openMediaInput } from '../../engine/mediaSource';
import { type MediaProbe, probeAudio, probeImage, probeVideo } from '../../engine/probe';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { importMedia } from './importFlow';

vi.mock('../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(() => Promise.resolve(new Blob(['image']))),
}));
vi.mock('../../engine/probe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/probe')>()),
  probeAudio: vi.fn(),
  probeVideo: vi.fn(),
  probeImage: vi.fn(),
}));

const VIDEO: MediaProbe = {
  kind: 'video',
  durationSeconds: 10,
  codedSize: { width: 1920, height: 1080 },
  rotation: 0,
  hasAudio: true,
  videoCodec: 'avc',
  audioCodec: 'aac',
  videoDecodable: true,
  audioDecodable: true,
  hdr: false,
};

/** What probing a 5 s sound file finds. */
const MUSIC: MediaProbe = {
  kind: 'audio',
  durationSeconds: 5,
  codedSize: { width: 1, height: 1 },
  rotation: 0,
  hasAudio: true,
  videoCodec: null,
  audioCodec: 'mp3',
  videoDecodable: false,
  audioDecodable: true,
  hdr: false,
};

const dispose = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(openBlobInput).mockReturnValue({ dispose } as unknown as ReturnType<
    typeof openBlobInput
  >);
  vi.mocked(openMediaInput).mockReturnValue({ dispose } as unknown as ReturnType<
    typeof openMediaInput
  >);
  vi.mocked(probeVideo).mockResolvedValue(VIDEO);
});

const urlFor = (file: File): string => `blob:${file.name}`;

describe('importMedia', () => {
  it('probes, checks and copies a video in copy mode', async () => {
    const storage = createMemoryStorage({ urlFor });
    const copy = vi.spyOn(storage, 'copyMedia');
    const file = new File(['video'], 'talk.mp4', { type: 'video/mp4' });
    const outcome = await importMedia({
      storage,
      projectId: 'p1',
      role: 'base',
      accept: 'video',
      file,
    });
    expect(outcome).toMatchObject({
      ok: true,
      warnings: [],
      media: {
        kind: 'video',
        name: 'talk.mp4',
        durationSeconds: 10,
        codedSize: { width: 1920, height: 1080 },
        hasAudio: true,
      },
    });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(openBlobInput).toHaveBeenCalledWith(file);
    expect(dispose).toHaveBeenCalled();
  });

  it('refuses an undecodable video before copying it', async () => {
    vi.mocked(probeVideo).mockResolvedValue({
      ...VIDEO,
      videoCodec: 'hevc',
      videoDecodable: false,
    });
    const storage = createMemoryStorage({ urlFor });
    const copy = vi.spyOn(storage, 'copyMedia');
    const outcome = await importMedia({
      storage,
      projectId: 'p1',
      role: 'base',
      accept: 'video',
      file: new File(['video'], 'phone.mov', { type: 'video/quicktime' }),
    });
    expect(outcome).toEqual({
      ok: false,
      message:
        "This device cannot decode the video's hevc codec. Convert it to H.264 (MP4) and try again.",
    });
    expect(copy).not.toHaveBeenCalled();
  });

  it('refuses a video shorter than a clip may be before copying it', async () => {
    vi.mocked(probeVideo).mockResolvedValue({ ...VIDEO, durationSeconds: 0.133 });
    const storage = createMemoryStorage({ urlFor });
    const copy = vi.spyOn(storage, 'copyMedia');
    const outcome = await importMedia({
      storage,
      projectId: 'p1',
      role: 'base',
      accept: 'video',
      file: new File(['video'], 'blink.mp4', { type: 'video/mp4' }),
    });
    expect(outcome).toEqual({
      ok: false,
      message: 'This video is too short to use. Choose one at least 0.2 seconds long.',
    });
    expect(copy).not.toHaveBeenCalled();
  });

  it('returns the message of a probe that throws', async () => {
    vi.mocked(probeVideo).mockRejectedValue(new Error('Reading the video file failed: broken'));
    const outcome = await importMedia({
      storage: createMemoryStorage({ urlFor }),
      projectId: 'p1',
      role: 'base',
      accept: 'video',
      file: new File(['video'], 'broken.mp4', { type: 'video/mp4' }),
    });
    expect(outcome).toEqual({ ok: false, message: 'Reading the video file failed: broken' });
  });

  it('probes an image by its MIME type in copy mode', async () => {
    vi.mocked(probeImage).mockResolvedValue({
      ...VIDEO,
      kind: 'image',
      durationSeconds: 0,
      hasAudio: false,
      videoCodec: null,
      audioCodec: null,
    });
    const outcome = await importMedia({
      storage: createMemoryStorage({ urlFor }),
      projectId: 'p1',
      role: 'overlay',
      accept: 'visual',
      file: new File(['png'], 'card.png', { type: 'image/png' }),
    });
    expect(outcome).toMatchObject({ ok: true, media: { kind: 'image', name: 'card.png' } });
    expect(probeVideo).not.toHaveBeenCalled();
  });

  it('resolves cancelled when the copy is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const outcome = await importMedia({
      storage: createMemoryStorage({ urlFor }),
      projectId: 'p1',
      role: 'base',
      accept: 'video',
      file: new File(['video'], 'talk.mp4', { type: 'video/mp4' }),
      signal: controller.signal,
    });
    expect(outcome).toEqual({ ok: 'cancelled' });
  });

  it('picks the file in link mode, and resolves cancelled when nothing is picked', async () => {
    const storage = createMemoryStorage({ mode: 'link', urlFor });
    const pick = vi.spyOn(storage, 'pickMedia');
    const outcome = await importMedia({ storage, projectId: 'p1', role: 'base', accept: 'video' });
    expect(outcome).toEqual({ ok: 'cancelled' });
    expect(pick).toHaveBeenCalledWith('video');
  });

  it('opens a picked video by its access in link mode', async () => {
    const storage = createMemoryStorage({
      mode: 'link',
      urlFor,
      picks: [new File(['video'], 'desk.mp4')],
    });
    const outcome = await importMedia({ storage, projectId: 'p1', role: 'base', accept: 'video' });
    expect(outcome).toMatchObject({
      ok: true,
      media: { name: 'desk.mp4', storage: { kind: 'linked' } },
    });
    expect(openMediaInput).toHaveBeenCalledWith(expect.objectContaining({ url: 'blob:desk.mp4' }));
  });

  it('imports a music file as an audio entry with its length', async () => {
    vi.mocked(probeAudio).mockResolvedValue(MUSIC);
    const storage = createMemoryStorage({ urlFor });
    const file = new File(['sound'], 'song.mp3', { type: 'audio/mpeg' });
    const outcome = await importMedia({
      storage,
      projectId: 'p1',
      role: 'music',
      accept: 'audio',
      file,
    });
    expect(outcome).toMatchObject({
      ok: true,
      warnings: [],
      media: {
        kind: 'audio',
        name: 'song.mp3',
        durationSeconds: 5,
        codedSize: { width: 1, height: 1 },
        rotation: 0,
        hasAudio: true,
      },
    });
    expect(probeAudio).toHaveBeenCalledTimes(1);
    expect(probeVideo).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalled();
  });

  it('never copies a music file that is refused, and says why', async () => {
    vi.mocked(probeAudio).mockResolvedValue({ ...MUSIC, hasAudio: false, durationSeconds: 0 });
    const storage = createMemoryStorage({ urlFor });
    const copy = vi.spyOn(storage, 'copyMedia');
    const outcome = await importMedia({
      storage,
      projectId: 'p1',
      role: 'music',
      accept: 'audio',
      file: new File(['x'], 'quiet.mp4', { type: 'video/mp4' }),
    });
    expect(outcome).toEqual({
      ok: false,
      message: 'This file has no sound in it. Choose a music file.',
    });
    expect(copy).not.toHaveBeenCalled();
  });

  it('probes a picked music file as sound in link mode', async () => {
    vi.mocked(probeAudio).mockResolvedValue(MUSIC);
    const storage = createMemoryStorage({
      mode: 'link',
      urlFor,
      picks: [new File(['sound'], 'song.m4a')],
    });
    const pick = vi.spyOn(storage, 'pickMedia');
    const outcome = await importMedia({ storage, projectId: 'p1', role: 'music', accept: 'audio' });
    expect(pick).toHaveBeenCalledWith('audio');
    expect(outcome).toMatchObject({ ok: true, media: { kind: 'audio', name: 'song.m4a' } });
  });
});
