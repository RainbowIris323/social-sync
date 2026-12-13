import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';
import { afterEach, describe, expect, it } from 'vitest';
import { ExportUnsupportedError, exportProofClip, probeMp4, type ProofInputs } from './proofExport';

/**
 * Fetches a committed fixture from tests/fixtures as a Blob.
 *
 * @param name - The fixture's file name.
 * @returns The fixture's contents.
 */
async function fixture(name: string): Promise<Blob> {
  const response = await fetch(`/tests/fixtures/${name}`);
  if (!response.ok) {
    throw new Error(`Fixture ${name} could not be fetched: HTTP ${String(response.status)}`);
  }
  return response.blob();
}

/**
 * Returns the standard proof inputs: landscape video, card image and tone audio.
 *
 * @returns The inputs.
 */
async function standardInputs(): Promise<ProofInputs> {
  const [video, image, audio] = await Promise.all([
    fixture('landscape.mp4'),
    fixture('card.png'),
    fixture('tone.wav'),
  ]);
  return { video, image, audio };
}

/** A Blob that refuses to be read whole, so any code that does so fails the test. */
class NoWholeReadBlob extends Blob {
  override arrayBuffer(): Promise<ArrayBuffer> {
    throw new Error('arrayBuffer() must not be called on an input');
  }

  override bytes(): Promise<Uint8Array<ArrayBuffer>> {
    throw new Error('bytes() must not be called on an input');
  }
}

/**
 * Reads the RGB colour of one pixel of the exported video's frame at a timestamp.
 *
 * @param file - The exported MP4.
 * @param seconds - The timestamp of the frame.
 * @param points - The pixels to read, in output canvas coordinates.
 * @returns The red, green and blue values of each pixel.
 */
async function samplePixels(
  file: Blob,
  seconds: number,
  points: [number, number][],
): Promise<[number, number, number][]> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) {
      throw new Error('The export has no video track');
    }
    const wrapped = await new CanvasSink(track).getCanvas(seconds);
    if (!wrapped) {
      throw new Error(`The export has no frame at ${String(seconds)} s`);
    }
    const context = wrapped.canvas.getContext('2d');
    if (!context) {
      throw new Error('No 2D context to read pixels with');
    }
    return points.map(([x, y]) => {
      const [r = 0, g = 0, b = 0] = context.getImageData(x, y, 1, 1).data;
      return [r, g, b];
    });
  } finally {
    input.dispose();
  }
}

/**
 * Returns how long the audio track of an MP4 lasts.
 *
 * @param file - The MP4.
 * @returns The audio track's end time in seconds.
 */
async function audioTrackSeconds(file: Blob): Promise<number> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) {
      throw new Error('The export has no audio track');
    }
    return await track.computeDuration();
  } finally {
    input.dispose();
  }
}

describe('exportProofClip', () => {
  it('exports the proof clip', async ({ annotate }) => {
    const progress: number[] = [];
    const started = performance.now();
    const result = await exportProofClip(await standardInputs(), {
      onProgress: (fraction) => progress.push(fraction),
    });
    const elapsed = performance.now() - started;
    await annotate(`5-second export took ${elapsed.toFixed(0)} ms`);

    const summary = await probeMp4(result.file);
    await annotate(`codecs ${summary.videoCodec} / ${String(summary.audioCodec)}`);
    expect(summary.width).toBe(1080);
    expect(summary.height).toBe(1920);
    expect(summary.videoCodec.startsWith('avc')).toBe(true);
    expect(summary.audioCodec?.startsWith('mp4a') === true || summary.audioCodec === 'aac').toBe(
      true,
    );
    expect(summary.durationSeconds).toBeGreaterThanOrEqual(4.9);
    expect(summary.durationSeconds).toBeLessThanOrEqual(5.1);
    expect(progress.at(-1)).toBe(1);
    expect(result.plan.ok).toBe(true);
    expect(result.file.type).toBe('video/mp4');
  });

  it('draws rotated video upright', async () => {
    const inputs = { ...(await standardInputs()), video: await fixture('rotated.mp4') };

    const fixtureInput = new Input({ source: new BlobSource(inputs.video), formats: ALL_FORMATS });
    const rotation = await (await fixtureInput.getPrimaryVideoTrack())?.getRotation();
    fixtureInput.dispose();
    expect(rotation).toBe(90);

    const result = await exportProofClip(inputs);

    // Coded frames are red on the left and blue on the right; rotated 90° clockwise, red is on
    // top and blue at the bottom. Drawn sideways, the bottom half would be part red, part blue.
    const bottomHalf = await samplePixels(result.file, 0.5, [
      [540, 1000],
      [100, 1200],
      [980, 1400],
      [300, 1700],
      [800, 1880],
    ]);
    for (const [r, g, b] of bottomHalf) {
      expect(r + g + b).toBeGreaterThan(60);
      expect(b).toBeGreaterThan(r + 80);
      expect(b).toBeGreaterThan(g + 80);
    }
    const [[r, g, b] = [0, 0, 0]] = await samplePixels(result.file, 0.5, [[540, 800]]);
    expect(r).toBeGreaterThan(b + 80);
    expect(r).toBeGreaterThan(g + 80);

    // The 1-second source holds its last frame for the rest of the 5-second clip.
    const [[, , lateBlue] = [0, 0, 0]] = await samplePixels(result.file, 4.5, [[540, 1500]]);
    expect(lateBlue).toBeGreaterThan(150);
  });

  it('pads short audio', async () => {
    const result = await exportProofClip(await standardInputs());
    const summary = await probeMp4(result.file);
    expect(summary.audioCodec).not.toBeNull();
    expect(summary.durationSeconds).toBeGreaterThanOrEqual(4.9);
    expect(summary.durationSeconds).toBeLessThanOrEqual(5.1);
    // The 2-second tone is padded with silence to the clip length, not left short.
    expect(await audioTrackSeconds(result.file)).toBeGreaterThanOrEqual(4.9);
  });

  it('streams inputs', async () => {
    const inputs = await standardInputs();
    const result = await exportProofClip({
      video: new NoWholeReadBlob([inputs.video], { type: inputs.video.type }),
      image: new NoWholeReadBlob([inputs.image], { type: inputs.image.type }),
      audio: new NoWholeReadBlob([inputs.audio], { type: inputs.audio.type }),
    });
    expect((await probeMp4(result.file)).width).toBe(1080);
  });

  describe('without WebCodecs', () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'VideoEncoder');

    afterEach(() => {
      if (saved) {
        Object.defineProperty(globalThis, 'VideoEncoder', saved);
      }
    });

    it('reports unsupported', async () => {
      expect(saved).toBeDefined();
      delete (globalThis as { VideoEncoder?: unknown }).VideoEncoder;

      const failure = exportProofClip(await standardInputs());
      await expect(failure).rejects.toBeInstanceOf(ExportUnsupportedError);
      await expect(failure).rejects.toMatchObject({ reason: 'no-webcodecs' });
    });
  });

  // Keep this test last: registering the add-on encoder is global and cannot be undone.
  describe('without a native AAC encoder', () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'AudioEncoder');

    afterEach(() => {
      if (saved) {
        Object.defineProperty(globalThis, 'AudioEncoder', saved);
      }
    });

    it('encodes audio with the add-on encoder', async () => {
      expect(saved).toBeDefined();
      delete (globalThis as { AudioEncoder?: unknown }).AudioEncoder;

      const result = await exportProofClip(await standardInputs());
      expect(result.plan).toEqual({ ok: true, audioEncoder: 'addon' });
      const summary = await probeMp4(result.file);
      expect(summary.audioCodec?.startsWith('mp4a')).toBe(true);
      expect(summary.durationSeconds).toBeGreaterThanOrEqual(4.9);
      expect(summary.durationSeconds).toBeLessThanOrEqual(5.1);
    });
  });
});

describe('probeMp4', () => {
  it('summarises a fixture', async () => {
    const summary = await probeMp4(await fixture('landscape.mp4'));
    expect(summary).toMatchObject({ width: 320, height: 180, audioCodec: 'mp4a.40.2' });
    expect(summary.videoCodec.startsWith('avc1')).toBe(true);
    expect(summary.durationSeconds).toBeCloseTo(1, 1);
  });

  it('reports no audio codec for a file without audio', async () => {
    const summary = await probeMp4(await fixture('rotated.mp4'));
    expect(summary.audioCodec).toBeNull();
    // Display size, after rotation.
    expect(summary).toMatchObject({ width: 180, height: 320 });
  });
});
