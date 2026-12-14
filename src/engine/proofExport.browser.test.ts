import { ALL_FORMATS, AudioSampleSink, BlobSource, CanvasSink, Input } from 'mediabunny';
import { afterEach, describe, expect, it } from 'vitest';
import { ABOVE_HEAD_SLOT } from '../project/layout';
import {
  type ExportStage,
  ExportUnsupportedError,
  exportProofClip,
  probeMp4,
  type ProofInputs,
} from './proofExport';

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

/**
 * Returns the loudest sample of the first audio channel of an MP4 between two times.
 *
 * @param file - The MP4.
 * @param from - Start time in seconds.
 * @param to - End time in seconds.
 * @returns The peak absolute sample value, from 0 to 1.
 */
async function audioPeak(file: Blob, from: number, to: number): Promise<number> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) {
      throw new Error('The export has no audio track');
    }
    let peak = 0;
    for await (const sample of new AudioSampleSink(track).samples(from, to)) {
      try {
        const data = new Float32Array(sample.numberOfFrames);
        sample.copyTo(data, { planeIndex: 0, format: 'f32-planar' });
        for (const value of data) {
          peak = Math.max(peak, Math.abs(value));
        }
      } finally {
        sample.close();
      }
    }
    return peak;
  } finally {
    input.dispose();
  }
}

/**
 * Draws a solid-colour square PNG.
 *
 * @param size - Width and height in pixels.
 * @param colour - A CSS colour.
 * @returns The PNG file.
 */
async function squareImage(size: number, colour: string): Promise<Blob> {
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('No 2D context to draw the test image with');
  }
  context.fillStyle = colour;
  context.fillRect(0, 0, size, size);
  return canvas.convertToBlob({ type: 'image/png' });
}

/**
 * Checks that a pixel is clearly one primary-ish colour: the named channels high, the rest low.
 *
 * @param pixel - The red, green and blue values.
 * @param expected - Which channels should be high.
 */
function expectColour(
  pixel: [number, number, number],
  expected: { r: boolean; g: boolean; b: boolean },
): void {
  const [r, g, b] = pixel;
  expect({ r: r > 150, g: g > 150, b: b > 150 }, `pixel rgb(${String(pixel)})`).toEqual(expected);
  for (const [value, high] of [
    [r, expected.r],
    [g, expected.g],
    [b, expected.b],
  ] as const) {
    if (!high) {
      expect(value, `pixel rgb(${String(pixel)})`).toBeLessThan(90);
    }
  }
}

describe('exportProofClip', () => {
  it('exports the proof clip', async ({ annotate }) => {
    const progress: number[] = [];
    const stages: ExportStage[] = [];
    const started = performance.now();
    const result = await exportProofClip(await standardInputs(), {
      onProgress: (fraction, stage) => {
        progress.push(fraction);
        if (stages.at(-1) !== stage) {
          stages.push(stage);
        }
      },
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
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(stages).toEqual(['checking the device', 'opening inputs', 'encoding', 'finalising']);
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

  it('uses the audio track of a video file as the audio', async () => {
    // The sync check uses one talking clip as both the video and the audio.
    const inputs = { ...(await standardInputs()), audio: await fixture('landscape.mp4') };
    const result = await exportProofClip(inputs);
    expect((await probeMp4(result.file)).audioCodec?.startsWith('mp4a')).toBe(true);
    expect(await audioTrackSeconds(result.file)).toBeGreaterThanOrEqual(4.9);
    // The fixture's 1-second 440 Hz tone is in the clip, followed by silence.
    expect(await audioPeak(result.file, 0.1, 0.9)).toBeGreaterThan(0.05);
    expect(await audioPeak(result.file, 2, 4.9)).toBeLessThan(0.01);
  });

  it('makes the clip silent when the audio file has no audio track', async () => {
    const inputs = { ...(await standardInputs()), audio: await fixture('rotated.mp4') };
    const result = await exportProofClip(inputs);
    expect((await probeMp4(result.file)).audioCodec?.startsWith('mp4a')).toBe(true);
    expect(await audioTrackSeconds(result.file)).toBeGreaterThanOrEqual(4.9);
    expect(await audioPeak(result.file, 0, 5)).toBeLessThan(0.01);
  });

  it('cover-crops a landscape video and contains the image in the above-head slot', async () => {
    // bands.mp4 is red | green (middle half) | blue; cover-cropped to 9:16 only green remains.
    const result = await exportProofClip({
      video: await fixture('bands.mp4'),
      image: await squareImage(200, '#f0f'),
      audio: await fixture('tone.wav'),
    });

    // A square contained in the 960×540 slot is 540×540, centred horizontally in it.
    const slot = ABOVE_HEAD_SLOT;
    const middleY = slot.y + slot.height / 2;
    const [centre, slotLeft, slotRight] = await samplePixels(result.file, 0.5, [
      [slot.x + slot.width / 2, middleY],
      [slot.x + 60, middleY],
      [slot.x + slot.width - 60, middleY],
    ]);
    expectColour(centre ?? [0, 0, 0], { r: true, g: false, b: true });
    // Inside the slot but beside the image, and everywhere else, the video shows: all green, so
    // the frame is cropped, not stretched (stretching would put red and blue at the sides).
    const elsewhere = await samplePixels(result.file, 0.5, [
      [slot.x + slot.width / 2, slot.y - 40],
      [slot.x + slot.width / 2, slot.y + slot.height + 40],
      [40, 1000],
      [1040, 1000],
      [40, 1880],
      [1040, 1880],
    ]);
    for (const pixel of [slotLeft, slotRight, ...elsewhere]) {
      expectColour(pixel ?? [0, 0, 0], { r: false, g: true, b: false });
    }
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

  // Keep these tests last: registering the add-on encoder is global and cannot be undone.
  describe('without a native AAC encoder', () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'AudioEncoder');
    const savedDecoder = Object.getOwnPropertyDescriptor(globalThis, 'AudioDecoder');

    afterEach(() => {
      if (saved) {
        Object.defineProperty(globalThis, 'AudioEncoder', saved);
      }
      if (savedDecoder) {
        Object.defineProperty(globalThis, 'AudioDecoder', savedDecoder);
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

    describe('and no audio decoder, as in a web view without WebCodecs audio', () => {
      it('exports WAV audio with the add-on encoder', async () => {
        expect(saved).toBeDefined();
        expect(savedDecoder).toBeDefined();
        delete (globalThis as { AudioEncoder?: unknown }).AudioEncoder;
        delete (globalThis as { AudioDecoder?: unknown }).AudioDecoder;

        const result = await exportProofClip(await standardInputs());
        expect(result.plan).toEqual({ ok: true, audioEncoder: 'addon' });
        const summary = await probeMp4(result.file);
        expect(summary.audioCodec?.startsWith('mp4a')).toBe(true);
        expect(summary.durationSeconds).toBeGreaterThanOrEqual(4.9);
        expect(summary.durationSeconds).toBeLessThanOrEqual(5.1);
      });

      it('explains that only WAV audio can be read', async () => {
        delete (globalThis as { AudioEncoder?: unknown }).AudioEncoder;
        delete (globalThis as { AudioDecoder?: unknown }).AudioDecoder;

        const inputs = { ...(await standardInputs()), audio: await fixture('landscape.mp4') };
        await expect(exportProofClip(inputs)).rejects.toThrow(
          'This device can only read uncompressed WAV audio',
        );
      });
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
