import {
  ALL_FORMATS,
  AudioSampleSink,
  BlobSource,
  CanvasSink,
  EncodedPacketSink,
  Input,
} from 'mediabunny';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadCrossOriginImage } from '../../tests/support/crossOrigin';
import { simAccess, takeAssetSimLog } from '../../tests/support/simAccess';
import type { MediaAccess } from '../platform/storage';
import type { Rect } from '../project/geometry';
import { ABOVE_HEAD_SLOT, TITLE_CENTER } from '../project/layout';
import { defaultCrop, defaultReframe, reframeFor } from '../project/reframe';
import {
  MIX_DEFAULTS,
  type MediaEntry,
  type MusicItem,
  type NormRect,
  type OverlayItem,
  type Project,
  type Reframe,
  type Segment,
  type TextItem,
} from '../project/schema';
import { defined } from '../project/testHelpers';
import { type ExportStage, ExportUnsupportedError } from './exportCore';
import {
  ExportBlockedError,
  ExportCancelledError,
  type ExportOptions,
  exportProject,
  type ExportResult,
} from './exportProject';
import { drawScene, textOpBox } from './paint';
import type { PauseGate } from './pauseGate';
import { openMediaInput } from './mediaSource';
import { probeMp4 } from './proofExport';
import { buildScene, textOpOf } from './scene';

type Rgb = readonly [number, number, number];

/** The fixtures, as media entries: their facts are those `scripts/make-fixtures.mjs` writes. */
const FIXTURES: Readonly<Record<string, Omit<MediaEntry, 'id' | 'storage'>>> = {
  'long.mp4': video('long.mp4', 30, true),
  'bands.mp4': video('bands.mp4', 1, false),
  'landscape.mp4': video('landscape.mp4', 1, true),
  'vfr.mp4': video('vfr.mp4', 2, true),
  'offset.mp4': video('offset.mp4', 2, true),
  'rotated.mp4': { ...video('rotated.mp4', 1, false), rotation: 90 },
  'music.m4a': {
    kind: 'audio',
    name: 'music.m4a',
    durationSeconds: 5,
    codedSize: { width: 1, height: 1 },
    rotation: 0,
    hasAudio: true,
  },
  'music-long.mp3': {
    kind: 'audio',
    name: 'music-long.mp3',
    durationSeconds: 200,
    codedSize: { width: 1, height: 1 },
    rotation: 0,
    hasAudio: true,
  },
  'card.png': {
    kind: 'image',
    name: 'card.png',
    durationSeconds: 0,
    codedSize: { width: 320, height: 180 },
    rotation: 0,
    hasAudio: false,
  },
};

/**
 * Describes a 320 by 180 fixture video.
 *
 * @param name - Its file name.
 * @param durationSeconds - Its length.
 * @param hasAudio - Whether it has sound.
 * @returns The media facts.
 */
function video(
  name: string,
  durationSeconds: number,
  hasAudio: boolean,
): Omit<MediaEntry, 'id' | 'storage'> {
  return {
    kind: 'video',
    name,
    durationSeconds,
    codedSize: { width: 320, height: 180 },
    rotation: 0,
    hasAudio,
  };
}

const LANDSCAPE = { width: 320, height: 180 };
const FILL = defaultReframe(LANDSCAPE);
const WHOLE: NormRect = { x: 0, y: 0, width: 1, height: 1 };

/**
 * Makes a clip of a fixture; the media id is the fixture's name.
 *
 * @param fixture - The fixture's file name.
 * @param sourceStart - Where it starts in the fixture, in seconds.
 * @param sourceEnd - Where it ends, in seconds.
 * @param reframe - Its reframe; the default fill of a landscape frame unless given.
 * @returns The clip.
 */
function clip(fixture: string, sourceStart: number, sourceEnd: number, reframe = FILL): Segment {
  return {
    id: `s${String(clipCount++)}`,
    mediaId: fixture,
    sourceStart,
    sourceEnd,
    reframe,
  };
}
let clipCount = 0;

/**
 * Makes an overlay of a fixture.
 *
 * @param fixture - The fixture's file name.
 * @param fields - The fields that differ from the defaults (layer 0, 0 to 1 s, the whole frame in
 * `ABOVE_HEAD_SLOT`, no credit).
 * @returns The overlay.
 */
function overlay(fixture: string, fields: Partial<OverlayItem> = {}): OverlayItem {
  return {
    id: `o${String(clipCount++)}`,
    mediaId: fixture,
    layer: 0,
    start: 0,
    end: 1,
    sourceStart: 0,
    crop: { ...WHOLE },
    frame: { ...ABOVE_HEAD_SLOT },
    credit: '',
    muted: true,
    ...fields,
  };
}

/**
 * Makes a project from clips, overlays, texts and music; its media table lists every fixture used.
 *
 * @param segments - The Video row.
 * @param overlays - The overlays.
 * @param texts - The texts.
 * @param music - The music items.
 * @returns The project.
 */
function project(
  segments: Segment[],
  overlays: OverlayItem[] = [],
  texts: TextItem[] = [],
  music: MusicItem[] = [],
): Project {
  const used = new Set([...segments, ...overlays, ...music].map((item) => item.mediaId));
  return {
    version: 2,
    id: 'export-test',
    name: 'Export test',
    createdAt: 0,
    updatedAt: 0,
    canvas: { width: 1080, height: 1920, fps: 30 },
    media: [...used].map((name) => ({
      ...defined(FIXTURES[name]),
      id: name,
      storage: { kind: 'stored' as const, file: name },
    })),
    segments,
    overlays,
    texts,
    music,
    mix: { ...MIX_DEFAULTS },
  };
}

/**
 * Opens every media of a project through the asset simulator.
 *
 * @param p - The project.
 * @returns The access map, by media id.
 */
async function accessFor(p: Project): Promise<Map<string, MediaAccess>> {
  const entries = await Promise.all(
    p.media.map(async (media) => [media.id, await simAccess(media.name)] as const),
  );
  return new Map(entries);
}

/**
 * Exports a project on a desktop platform, with every media available by URL.
 *
 * @param p - The project.
 * @param options - Progress, cancellation and the pause gate.
 * @returns The export.
 */
async function run(p: Project, options: ExportOptions = {}): Promise<ExportResult> {
  return exportProject({ project: p, access: await accessFor(p), platform: 'windows' }, options);
}

/**
 * Opens an exported file, runs a reader on it and closes it.
 *
 * @param file - The MP4.
 * @param read - What to read.
 * @returns What `read` returned.
 */
async function withInput<T>(file: Blob, read: (input: Input) => Promise<T>): Promise<T> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    return await read(input);
  } finally {
    input.dispose();
  }
}

/**
 * Reads pixels of an exported frame.
 *
 * @param file - The MP4.
 * @param seconds - The frame's time.
 * @param points - The pixels, in canvas coordinates.
 * @returns Their red, green and blue values.
 */
async function samplePixels(
  file: Blob,
  seconds: number,
  points: [number, number][],
): Promise<Rgb[]> {
  return withInput(file, async (input) => {
    const track = defined(await input.getPrimaryVideoTrack());
    const wrapped = defined(await new CanvasSink(track).getCanvas(seconds));
    const context = defined(wrapped.canvas.getContext('2d'));
    return points.map(([x, y]) => {
      const [r = 0, g = 0, b = 0] = context.getImageData(x, y, 1, 1).data;
      return [r, g, b] as const;
    });
  });
}

/**
 * Reads one pixel of an exported frame.
 *
 * @param file - The MP4.
 * @param seconds - The frame's time.
 * @param x - The column.
 * @param y - The row.
 * @returns Its red, green and blue values.
 */
async function pixelAt(file: Blob, seconds: number, x: number, y: number): Promise<Rgb> {
  return defined((await samplePixels(file, seconds, [[x, y]]))[0]);
}

/**
 * Reads every pixel of a region of an exported frame.
 *
 * @param file - The MP4.
 * @param seconds - The frame's time.
 * @param rect - The region, in whole pixels.
 * @returns The pixels.
 */
async function regionAt(file: Blob, seconds: number, rect: Rect): Promise<Rgb[]> {
  return withInput(file, async (input) => {
    const track = defined(await input.getPrimaryVideoTrack());
    const wrapped = defined(await new CanvasSink(track).getCanvas(seconds));
    const data = defined(wrapped.canvas.getContext('2d')).getImageData(
      rect.x,
      rect.y,
      rect.width,
      rect.height,
    ).data;
    const result: Rgb[] = [];
    for (let i = 0; i + 2 < data.length; i += 4) {
      result.push([data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0]);
    }
    return result;
  });
}

/**
 * Counts the video frames of an MP4.
 *
 * @param file - The MP4.
 * @returns The number of video packets.
 */
async function videoFrames(file: Blob): Promise<number> {
  return withInput(file, async (input) => {
    const track = defined(await input.getPrimaryVideoTrack());
    let count = 0;
    const sink = new EncodedPacketSink(track);
    for (
      let packet = await sink.getFirstPacket({ metadataOnly: true });
      packet;
      packet = await sink.getNextPacket(packet, { metadataOnly: true })
    ) {
      count++;
    }
    return count;
  });
}

/**
 * Reads how long each track of an MP4 lasts.
 *
 * @param file - The MP4.
 * @returns The video and audio tracks' end times in seconds; audio `null` without a track.
 */
async function trackSeconds(file: Blob): Promise<{ video: number; audio: number | null }> {
  return withInput(file, async (input) => {
    const videoTrack = defined(await input.getPrimaryVideoTrack());
    const audioTrack = await input.getPrimaryAudioTrack();
    return {
      video: await videoTrack.computeDuration(),
      audio: audioTrack ? await audioTrack.computeDuration() : null,
    };
  });
}

/**
 * Reads the left channel of an MP4's sound between two times.
 *
 * @param file - The MP4.
 * @param from - Start time in seconds.
 * @param to - End time in seconds.
 * @returns The samples, and the sample rate.
 */
async function leftChannel(
  file: Blob,
  from: number,
  to: number,
): Promise<{ data: number[]; sampleRate: number }> {
  return withInput(file, async (input) => {
    const track = defined(await input.getPrimaryAudioTrack());
    const data: number[] = [];
    let sampleRate = 0;
    for await (const sample of new AudioSampleSink(track).samples(from, to)) {
      try {
        sampleRate = sample.sampleRate;
        const plane = new Float32Array(sample.numberOfFrames);
        sample.copyTo(plane, { planeIndex: 0, format: 'f32-planar' });
        plane.forEach((value, i) => {
          const time = sample.timestamp + i / sample.sampleRate;
          if (time >= from && time < to) {
            data.push(value);
          }
        });
      } finally {
        sample.close();
      }
    }
    return { data, sampleRate };
  });
}

/**
 * Measures the loudest sample of an MP4's sound between two times.
 *
 * @param file - The MP4.
 * @param from - Start time in seconds.
 * @param to - End time in seconds.
 * @returns The peak absolute value, from 0 to 1.
 */
async function audioPeak(file: Blob, from: number, to: number): Promise<number> {
  const { data } = await leftChannel(file, from, to);
  return data.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);
}

/**
 * Estimates the pitch of a tone in an MP4's sound from its rising zero crossings.
 *
 * @param file - The MP4.
 * @param from - Start time in seconds.
 * @param to - End time in seconds.
 * @returns The frequency in hertz.
 */
async function toneHz(file: Blob, from: number, to: number): Promise<number> {
  const { data, sampleRate } = await leftChannel(file, from, to);
  let rising = 0;
  for (let i = 1; i < data.length; i++) {
    if ((data[i - 1] ?? 0) < 0 && (data[i] ?? 0) >= 0) {
      rising++;
    }
  }
  return rising / (data.length / sampleRate);
}

/**
 * Measures how loud one pitch is in an MP4's sound between two times, from a single DFT bin.
 *
 * @param file - The MP4.
 * @param from - Start time in seconds.
 * @param to - End time in seconds.
 * @param hz - The pitch in hertz.
 * @returns The amplitude of that pitch, from 0 to 1.
 */
async function toneLevel(file: Blob, from: number, to: number, hz: number): Promise<number> {
  const { data, sampleRate } = await leftChannel(file, from, to);
  let re = 0;
  let im = 0;
  data.forEach((value, i) => {
    const phase = (2 * Math.PI * hz * i) / sampleRate;
    re += value * Math.cos(phase);
    im -= value * Math.sin(phase);
  });
  return (2 * Math.hypot(re, im)) / data.length;
}

/**
 * Finds the first exported frame between two times whose centre pixel passes a test.
 *
 * @param file - The MP4.
 * @param from - Start time in seconds.
 * @param to - End time in seconds.
 * @param test - The colour test.
 * @returns The frame's time, or `null` when none passes.
 */
async function firstFrameWhere(
  file: Blob,
  from: number,
  to: number,
  test: (rgb: Rgb) => boolean,
): Promise<number | null> {
  return withInput(file, async (input) => {
    const track = defined(await input.getPrimaryVideoTrack());
    for await (const wrapped of new CanvasSink(track).canvases(from, to)) {
      const [r = 0, g = 0, b = 0] = defined(wrapped.canvas.getContext('2d')).getImageData(
        540,
        900,
        1,
        1,
      ).data;
      if (test([r, g, b])) {
        return wrapped.timestamp;
      }
    }
    return null;
  });
}

/**
 * Finds when an MP4's sound first gets loud.
 *
 * @param file - The MP4.
 * @param threshold - The level, from 0 to 1.
 * @returns The time of the first sample louder than `threshold`, or `null`.
 */
async function firstLoudTime(file: Blob, threshold: number): Promise<number | null> {
  const { data, sampleRate } = await leftChannel(file, 0, Infinity);
  const index = data.findIndex((value) => Math.abs(value) > threshold);
  return index < 0 ? null : index / sampleRate;
}

const isRed = ([r, g, b]: Rgb): boolean => r > 150 && g < 90 && b < 90;
const isGreen = ([r, g, b]: Rgb): boolean => g > 150 && r < 90 && b < 90;
const isBlue = ([r, g, b]: Rgb): boolean => b > 150 && r < 90 && g < 90;

/**
 * Tells whether a pixel is a colour, within a tolerance per channel.
 *
 * @param rgb - The pixel.
 * @param hex - The colour, as `#RRGGBB`.
 * @param tolerance - The largest difference allowed in each channel.
 * @returns Whether it matches.
 */
function near(rgb: Rgb, hex: string, tolerance: number): boolean {
  const want = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return rgb.every((value, i) => Math.abs(value - (want[i] ?? 0)) <= tolerance);
}

/**
 * Checks the colour of a pixel, naming it in the failure.
 *
 * @param pixel - The pixel.
 * @param test - The colour test.
 * @param expected - Whether the test should pass.
 */
function expectPixel(pixel: Rgb, test: (rgb: Rgb) => boolean, expected = true): void {
  expect(test(pixel), `pixel rgb(${pixel.join(', ')})`).toBe(expected);
}

beforeEach(async () => {
  await takeAssetSimLog();
});

describe('exportProject', () => {
  it('exports a trimmed and split clip', async ({ annotate }) => {
    const calls: [number, ExportStage][] = [];
    const started = performance.now();
    const result = await run(project([clip('long.mp4', 1, 2), clip('long.mp4', 22, 23)]), {
      onProgress: (fraction, stage) => calls.push([fraction, stage]),
    });
    await annotate(`2-second export took ${(performance.now() - started).toFixed(0)} ms`);

    const summary = await probeMp4(result.file);
    expect(summary.width).toBe(1080);
    expect(summary.height).toBe(1920);
    expect(summary.videoCodec.startsWith('avc')).toBe(true);
    expect(summary.audioCodec?.startsWith('mp4a')).toBe(true);
    expect(Math.abs(summary.durationSeconds - 2)).toBeLessThanOrEqual(0.1);
    expect(await videoFrames(result.file)).toBe(60);
    expectPixel(await pixelAt(result.file, 0.5, 540, 960), isRed);
    expectPixel(await pixelAt(result.file, 1.5, 540, 960), isBlue);
    // long.mp4's 44.1 kHz mono tone is in both parts, converted to 48 kHz at its own pitch.
    expect(await audioPeak(result.file, 0.1, 0.9)).toBeGreaterThan(0.05);
    expect(await audioPeak(result.file, 1.1, 1.9)).toBeGreaterThan(0.05);
    expect(Math.abs((await toneHz(result.file, 0.1, 0.9)) - 440)).toBeLessThan(15);
    expect(calls.at(-1)).toEqual([1, 'finalising']);
    const fractions = calls.map(([fraction]) => fraction);
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b));
    expect(result.durationSeconds).toBe(2);
    expect(result.file.type).toBe('video/mp4');
  });

  it('exports two files in series, keeping sound and picture the same length', async () => {
    const result = await run(project([clip('long.mp4', 1, 2), clip('bands.mp4', 0, 1)]));
    expect(Math.abs((await probeMp4(result.file)).durationSeconds - 2)).toBeLessThanOrEqual(0.1);
    expect(await videoFrames(result.file)).toBe(60);
    expectPixel(await pixelAt(result.file, 0.5, 540, 960), isRed);
    expectPixel(await pixelAt(result.file, 1.5, 540, 960), isGreen);
    const seconds = await trackSeconds(result.file);
    expect(Math.abs(defined(seconds.audio) - seconds.video)).toBeLessThanOrEqual(0.05);
    // The tone of the first clip, then the silence of the second.
    expect(await audioPeak(result.file, 0.1, 0.9)).toBeGreaterThan(0.05);
    expect(await audioPeak(result.file, 1.1, 1.9)).toBeLessThan(0.01);
  });

  it('exports two sound formats one after the other', async () => {
    // landscape.mp4 has 48 kHz stereo sound, long.mp4 44.1 kHz mono.
    const result = await run(project([clip('landscape.mp4', 0, 1), clip('long.mp4', 1, 2)]));
    expect((await probeMp4(result.file)).audioCodec?.startsWith('mp4a')).toBe(true);
    const seconds = await trackSeconds(result.file);
    expect(Math.abs(defined(seconds.audio) - 2)).toBeLessThanOrEqual(0.05);
    // Both 440 Hz tones are heard at their pitch.
    expect(Math.abs((await toneHz(result.file, 0.1, 0.9)) - 440)).toBeLessThan(15);
    expect(Math.abs((await toneHz(result.file, 1.1, 1.9)) - 440)).toBeLessThan(15);
  });

  it('exports clips of one file in backwards order', async () => {
    const result = await run(project([clip('long.mp4', 22, 23), clip('long.mp4', 1, 2)]));
    expectPixel(await pixelAt(result.file, 0.5, 540, 960), isBlue);
    expectPixel(await pixelAt(result.file, 1.5, 540, 960), isRed);
    expect(await videoFrames(result.file)).toBe(60);
    const seconds = await trackSeconds(result.file);
    expect(Math.abs(defined(seconds.audio) - 2)).toBeLessThanOrEqual(0.05);
  });

  it('reframes each clip by its own reframe', async () => {
    const fit: Reframe = { mode: 'fit', background: 'blur' };
    const result = await run(project([clip('bands.mp4', 0, 0.5), clip('bands.mp4', 0.5, 1, fit)]));
    expectPixel(await pixelAt(result.file, 0.25, 100, 960), isGreen);
    expectPixel(await pixelAt(result.file, 0.75, 100, 960), isRed);
  });

  it('reads media by range only, or through IPC without the URL', async () => {
    // Review Focus 3: a long recording is never fetched whole.
    const p = project([clip('long.mp4', 22, 23)]);
    await run(p);
    const log = await takeAssetSimLog();
    expect(log.some((entry) => entry.path === '/asset-sim/long.mp4')).toBe(true);
    expect(log.filter((entry) => entry.range === null)).toEqual([]);

    // Through IPC the bytes come from `read`; the URL (a name nothing else serves) is never fetched.
    const blob = await (await fetch('/tests/fixtures/long.mp4')).blob();
    let reads = 0;
    const url = '/asset-sim/export-ipc-only-long.mp4';
    const access: MediaAccess = {
      url,
      sizeBytes: blob.size,
      transport: 'ipc',
      read: async (offset, length) => {
        reads++;
        return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
      },
    };
    const result = await exportProject({
      project: p,
      access: new Map([['long.mp4', access]]),
      platform: 'windows',
    });
    expect(await videoFrames(result.file)).toBe(30);
    expect(reads).toBeGreaterThan(0);
    expect((await takeAssetSimLog()).filter((entry) => entry.path === url)).toEqual([]);
  });

  it('exports a blurred clip after the preview blurred a picture from another origin', async () => {
    // The preview's media come from the asset protocol, another origin than the page; a blur
    // painted from them must not reach the export's canvas.
    const p = project([clip('bands.mp4', 0, 1, { mode: 'fit', background: 'blur' })]);
    const tainted = await loadCrossOriginImage('card.png');
    const preview = document.createElement('canvas');
    preview.width = 1080;
    preview.height = 1920;
    const previewCtx = defined(preview.getContext('2d'));
    drawScene(previewCtx, buildScene(p, 0.5), { frame: () => tainted });
    expect(() => previewCtx.getImageData(0, 0, 1, 1)).toThrow();

    const result = await run(p);
    expect(await videoFrames(result.file)).toBe(30);
    expectPixel(await pixelAt(result.file, 0.5, 100, 960), isRed);
  });

  it('fits a frame over its blurred self', async () => {
    const result = await run(
      project([clip('bands.mp4', 0, 1, { mode: 'fit', background: 'blur' })]),
    );
    const [left, middle, right, top] = await samplePixels(result.file, 0.5, [
      [100, 960],
      [540, 960],
      [1000, 960],
      [540, 100],
    ]);
    expectPixel(defined(left), isRed);
    expectPixel(defined(middle), isGreen);
    expectPixel(defined(right), isBlue);
    const [r, g, b] = defined(top);
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
    expect(g).toBeLessThan(210);
  });

  it('stacks two windows, or one over a blurred background', async () => {
    const stacked = reframeFor('stacked', LANDSCAPE);
    let result = await run(project([clip('bands.mp4', 0, 1, stacked)]));
    const pixels = await samplePixels(result.file, 0.5, [
      [100, 480],
      [800, 480],
      [100, 1440],
      [1000, 1440],
    ]);
    expectPixel(defined(pixels[0]), isRed);
    expectPixel(defined(pixels[1]), isGreen);
    expectPixel(defined(pixels[2]), isGreen);
    expectPixel(defined(pixels[3]), isBlue);

    if (stacked.mode !== 'stacked') {
      throw new Error('expected a stacked reframe');
    }
    result = await run(project([clip('bands.mp4', 0, 1, { ...stacked, bottom: null })]));
    const [r, g, b] = await pixelAt(result.file, 0.5, 540, 1440);
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
  });

  it('draws an image overlay with its credit, only while it shows', async () => {
    const result = await run(
      project([clip('long.mp4', 0, 2)], [overlay('card.png', { credit: 'Proof' })]),
    );
    expectPixel(await pixelAt(result.file, 0.5, 540, 390), isRed, false);
    // Outside the rounded corner the clip shows.
    expectPixel(await pixelAt(result.file, 0.5, 62, 122), isRed);
    const label = await regionAt(result.file, 0.5, { x: 85, y: 542, width: 120, height: 48 });
    expect(label.some((p) => p.every((v) => v > 200))).toBe(true);
    expectPixel(await pixelAt(result.file, 1.5, 540, 390), isRed);
  });

  it('crops a video overlay', async () => {
    const crop = { x: 0.5, y: 0.25, width: 0.5, height: 0.5 };
    const result = await run(project([clip('long.mp4', 0, 2)], [overlay('bands.mp4', { crop })]));
    expectPixel(await pixelAt(result.file, 0.5, 300, 390), isGreen);
    expectPixel(await pixelAt(result.file, 0.5, 780, 390), isBlue);
  });

  it('draws overlays in layer order', async () => {
    const cardFrame = { x: 540, y: 120, width: 480, height: 270 };
    const make = (bandsLayer: number, cardLayer: number): Project =>
      project(
        [clip('long.mp4', 0, 2)],
        [
          overlay('bands.mp4', { layer: bandsLayer }),
          overlay('card.png', { layer: cardLayer, frame: cardFrame }),
        ],
      );
    let result = await run(make(0, 1));
    expectPixel(await pixelAt(result.file, 0.5, 400, 500), isGreen);
    expectPixel(await pixelAt(result.file, 0.5, 900, 250), isBlue, false);

    result = await run(make(1, 0));
    expectPixel(await pixelAt(result.file, 0.5, 900, 250), isBlue);
  });

  it('draws a title banner', async () => {
    const title: TextItem = {
      id: 't1',
      role: 'title',
      text: 'BIG NEWS',
      start: 0,
      end: 1,
      center: { ...TITLE_CENTER },
      scale: 1,
      styleId: 'banner',
    };
    const result = await run(project([clip('long.mp4', 0, 1)], [], [title]));
    const box = textOpBox(defined(new OffscreenCanvas(1, 1).getContext('2d')), textOpOf(title));
    const pixel = await pixelAt(
      result.file,
      0.5,
      Math.round(box.x + 8),
      Math.round(box.y + box.height / 2),
    );
    expect(near(pixel, '#3FD0B4', 14), `pixel rgb(${pixel.join(', ')})`).toBe(true);
  });

  it('draws portrait footage upright, as the clip and as an overlay', async () => {
    // Review Focus 1: rotated.mp4 is coded sideways; upright, red is on top and blue below.
    const upright = { width: 180, height: 320 };
    let result = await run(project([clip('rotated.mp4', 0, 1, defaultReframe(upright))]));
    expectPixel(await pixelAt(result.file, 0.5, 540, 200), isRed);
    expectPixel(await pixelAt(result.file, 0.5, 540, 1700), isBlue);

    // The overlay's 16:9 crop takes the middle band, across the line between red and blue.
    result = await run(
      project(
        [clip('long.mp4', 12, 13)],
        [overlay('rotated.mp4', { crop: defaultCrop(upright, 16 / 9) })],
      ),
    );
    expectPixel(await pixelAt(result.file, 0.5, 540, 300), isRed);
    expectPixel(await pixelAt(result.file, 0.5, 540, 480), isBlue);
  });

  it('keeps picture and sound in step when the video starts after the sound', async () => {
    // Review finding: one time origin. offset.mp4's video track starts 0.4 s into the file; its
    // picture turns from red to blue, and its tone starts, at 1 s.
    const access = await simAccess('offset.mp4');
    const fixtureInput = openMediaInput(access);
    const videoStart = await (await fixtureInput.getPrimaryVideoTrack())?.getFirstTimestamp();
    fixtureInput.dispose();
    expect(videoStart).toBeCloseTo(0.4, 2);

    const result = await run(project([clip('offset.mp4', 0, 2)]));
    expect(await videoFrames(result.file)).toBe(60);
    // Before the video track starts, the first frame shows, not the missing-media placeholder.
    expectPixel(await pixelAt(result.file, 0, 540, 900), isRed);
    expectPixel(await pixelAt(result.file, 0.2, 540, 900), isRed);
    const blueAt = defined(await firstFrameWhere(result.file, 0, 2, isBlue));
    const loudAt = defined(await firstLoudTime(result.file, 0.05));
    expect(Math.abs(blueAt - 1)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(loudAt - 1)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(blueAt - loudAt)).toBeLessThanOrEqual(0.05);
  });

  it('decodes a clip and an overlay of the same file at once', async () => {
    // Two sinks on one track at different times: the clip at 1–2 s (red), the overlay from 21 s
    // (blue).
    const result = await run(
      project([clip('long.mp4', 1, 2)], [overlay('long.mp4', { sourceStart: 21 })]),
    );
    expect(await videoFrames(result.file)).toBe(30);
    expectPixel(await pixelAt(result.file, 0.5, 540, 1200), isRed);
    expectPixel(await pixelAt(result.file, 0.5, 540, 390), isBlue);
  });

  it('exports variable-frame-rate footage at a constant 30 fps', async () => {
    // Review Focus 2.
    const result = await run(project([clip('vfr.mp4', 0, 2)]));
    expect(await videoFrames(result.file)).toBe(60);
    const seconds = await trackSeconds(result.file);
    expect(Math.abs(defined(seconds.audio) - 2)).toBeLessThanOrEqual(0.05);
    expect(await audioPeak(result.file, 0.1, 1.8)).toBeGreaterThan(0.05);
  });

  it('gives a silent clip a sound track', async () => {
    const result = await run(project([clip('bands.mp4', 0, 1)]));
    const summary = await probeMp4(result.file);
    expect(summary.audioCodec?.startsWith('mp4a')).toBe(true);
    expect(Math.abs(summary.durationSeconds - 1)).toBeLessThanOrEqual(0.1);
  });

  it('mixes music under the clip, cut at the end of the video', async () => {
    // Review Focus 1. long.mp4's tone is 440 Hz; music.m4a's 880 Hz, so each is measured apart.
    const music: MusicItem = {
      id: 'u1',
      mediaId: 'music.m4a',
      start: 0,
      end: 5,
      sourceStart: 0,
      credit: '',
      fadeIn: 0,
      fadeOut: 0,
    };
    const p = project([clip('long.mp4', 1, 3)], [], [], [music]);
    const result = await run({ ...p, mix: { ...p.mix, duck: false } });
    const seconds = await trackSeconds(result.file);
    expect(Math.abs(defined(seconds.audio) - 2)).toBeLessThanOrEqual(1 / 30);
    expect(Math.abs(seconds.video - 2)).toBeLessThanOrEqual(1 / 30);
    // The clip's tone at full volume (1/8), the music's at 18 % of its own (1/8).
    expect(await toneLevel(result.file, 0.5, 1.5, 440)).toBeGreaterThan(0.08);
    expect(await toneLevel(result.file, 0.5, 1.5, 880)).toBeGreaterThan(0.01);
    // Without the music, there is no 880 Hz.
    const alone = await run(project([clip('long.mp4', 1, 3)]));
    expect(await toneLevel(alone.file, 0.5, 1.5, 880)).toBeLessThan(0.003);
  });

  it('takes music from 150 s into a 200 s MP3', async () => {
    // music-long.mp3's pitch is 100 Hz higher every 10 s: 1700 Hz from 150 s to 160 s.
    const music: MusicItem = {
      id: 'u1',
      mediaId: 'music-long.mp3',
      start: 0,
      end: 1,
      sourceStart: 150,
      credit: '',
      fadeIn: 0,
      fadeOut: 0,
    };
    const p = project([clip('bands.mp4', 0, 1)], [], [], [music]);
    const result = await run({ ...p, mix: { ...p.mix, music: 1, duck: false } });
    expect(await audioPeak(result.file, 0.1, 0.9)).toBeGreaterThan(0.15);
    expect(Math.abs((await toneHz(result.file, 0.1, 0.9)) - 1700)).toBeLessThan(30);
  });

  it("mixes an unmuted video overlay's sound, and not a muted one's", async () => {
    // bands.mp4 is silent; landscape.mp4 has a 440 Hz tone.
    const unmuted = await run(
      project([clip('bands.mp4', 0, 1)], [overlay('landscape.mp4', { muted: false })]),
    );
    expect(await audioPeak(unmuted.file, 0.1, 0.9)).toBeGreaterThan(0.02);
    expect(Math.abs((await toneHz(unmuted.file, 0.1, 0.9)) - 440)).toBeLessThan(15);
    const muted = await run(project([clip('bands.mp4', 0, 1)], [overlay('landscape.mp4')]));
    expect(await audioPeak(muted.file, 0.1, 0.9)).toBeLessThan(0.01);
  });

  it('waits while paused and then completes', async () => {
    // Review Focus 4: the app is sent to the background for 300 ms around the tenth frame.
    let paused = false;
    let interruptions = 0;
    let waits = 0;
    let resume: () => void = () => undefined;
    const resumed = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const gate: PauseGate = {
      get paused() {
        return paused;
      },
      get interruptions() {
        return interruptions;
      },
      whenResumed: () => {
        if (!paused) {
          return Promise.resolve();
        }
        waits++;
        return resumed;
      },
    };
    let encodingReports = 0;
    let reportsWhilePaused = 0;
    let pausedAt = 0;
    let resumedAt = 0;
    const result = await run(project([clip('long.mp4', 1, 2), clip('long.mp4', 22, 23)]), {
      pauseGate: gate,
      onProgress: (_fraction, stage) => {
        if (stage !== 'encoding') {
          return;
        }
        encodingReports++;
        if (paused) {
          reportsWhilePaused++;
        }
        if (encodingReports === 10) {
          paused = true;
          interruptions++;
          pausedAt = performance.now();
          setTimeout(() => {
            paused = false;
            resumedAt = performance.now();
            resume();
          }, 300);
        }
      },
    });
    expect(waits).toBeGreaterThan(0);
    expect(resumedAt - pausedAt).toBeGreaterThanOrEqual(295);
    // Work already past the gate may still finish; nothing new starts while paused.
    expect(reportsWhilePaused).toBeLessThanOrEqual(4);
    expect(await videoFrames(result.file)).toBe(60);
    expect(Math.abs((await probeMp4(result.file)).durationSeconds - 2)).toBeLessThanOrEqual(0.1);
  });

  describe('cancel', () => {
    const unhandled: unknown[] = [];
    const listener = (event: PromiseRejectionEvent): void => {
      unhandled.push(event.reason);
    };

    beforeEach(() => {
      unhandled.length = 0;
      window.addEventListener('unhandledrejection', listener);
    });

    afterEach(() => {
      window.removeEventListener('unhandledrejection', listener);
    });

    /**
     * Exports with a signal that aborts on a chosen progress report.
     *
     * @param abortWhen - Tells, for each report, whether to abort now.
     * @returns The export's rejection.
     */
    async function cancelled(
      abortWhen: (fraction: number, stage: ExportStage) => boolean,
    ): Promise<unknown> {
      const controller = new AbortController();
      const p = project(
        [clip('long.mp4', 1, 2), clip('long.mp4', 22, 23)],
        [overlay('bands.mp4'), overlay('card.png', { layer: 1 })],
      );
      const outcome = await run(p, {
        signal: controller.signal,
        onProgress: (fraction, stage) => {
          if (!controller.signal.aborted && abortWhen(fraction, stage)) {
            controller.abort();
          }
        },
      }).then(
        () => null,
        (error: unknown) => error,
      );
      await new Promise((resolve) => setTimeout(resolve, 200));
      return outcome;
    }

    it('stops after the first progress report', async () => {
      const error = await cancelled(() => true);
      expect(error).toBeInstanceOf(ExportCancelledError);
      expect(unhandled).toEqual([]);
    });

    it('stops in the middle of encoding, closing every stream', async () => {
      const error = await cancelled((fraction, stage) => stage === 'encoding' && fraction > 0.2);
      expect(error).toBeInstanceOf(ExportCancelledError);
      expect(unhandled).toEqual([]);
    });

    it('stops while paused, without waiting for the gate to open', async () => {
      const controller = new AbortController();
      let paused = false;
      const gate: PauseGate = {
        get paused() {
          return paused;
        },
        interruptions: 0,
        // Never opens: only the abort can end the wait.
        whenResumed: () => new Promise<void>(() => undefined),
      };
      const outcome = await run(project([clip('long.mp4', 1, 2)]), {
        signal: controller.signal,
        pauseGate: gate,
        onProgress: (_fraction, stage) => {
          if (stage === 'encoding' && !paused) {
            paused = true;
            setTimeout(() => {
              controller.abort();
            }, 100);
          }
        },
      }).then(
        () => null,
        (error: unknown) => error,
      );
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(outcome).toBeInstanceOf(ExportCancelledError);
      expect(unhandled).toEqual([]);
    });

    it('stops at once when a read never answers', async () => {
      // A decode waiting on a file read that never settles, as when the system suspends the app.
      const blob = await (await fetch('/tests/fixtures/long.mp4')).blob();
      const stallFrom = Math.round(blob.size * 0.6);
      const controller = new AbortController();
      let stalledAt = 0;
      let abortedAt = 0;
      const access: MediaAccess = {
        url: '/asset-sim/export-stall-long.mp4',
        sizeBytes: blob.size,
        transport: 'ipc',
        read: async (offset, length) => {
          if (offset + length > stallFrom) {
            if (stalledAt === 0) {
              stalledAt = performance.now();
              setTimeout(() => {
                abortedAt = performance.now();
                controller.abort();
              }, 100);
            }
            return new Promise<Uint8Array>(() => undefined);
          }
          return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
        },
      };
      const outcome = await exportProject(
        {
          project: project([clip('long.mp4', 1, 2), clip('long.mp4', 22, 23)]),
          access: new Map([['long.mp4', access]]),
          platform: 'windows',
        },
        { signal: controller.signal },
      ).then(
        () => null,
        (error: unknown) => error,
      );
      const rejectedAt = performance.now();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(stalledAt).toBeGreaterThan(0);
      expect(outcome).toBeInstanceOf(ExportCancelledError);
      expect(rejectedAt - abortedAt).toBeLessThan(250);
      expect(unhandled).toEqual([]);
    });
  });

  it('refuses a project whose media is missing before it starts', async () => {
    const p = project([clip('long.mp4', 0, 1)], [overlay('card.png')]);
    const access = await accessFor(p);
    access.delete('card.png');
    const stages: ExportStage[] = [];
    const failure = exportProject(
      { project: p, access, platform: 'windows' },
      { onProgress: (_fraction, stage) => stages.push(stage) },
    );
    await expect(failure).rejects.toBeInstanceOf(ExportBlockedError);
    await expect(failure).rejects.toMatchObject({ reason: 'missing-media' });
    expect(stages.every((stage) => stage === 'checking the device')).toBe(true);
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
      const p = project([clip('long.mp4', 0, 1)]);
      const access = await accessFor(p);
      delete (globalThis as { VideoEncoder?: unknown }).VideoEncoder;
      const failure = exportProject({ project: p, access, platform: 'windows' });
      await expect(failure).rejects.toBeInstanceOf(ExportUnsupportedError);
      await expect(failure).rejects.toMatchObject({ reason: 'no-webcodecs' });
    });
  });
});
