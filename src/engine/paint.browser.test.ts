import { afterEach, describe, expect, it } from 'vitest';
import { loadCrossOriginImage } from '../../tests/support/crossOrigin';
import type { Rect } from '../project/geometry';
import { ABOVE_HEAD_SLOT, OVERLAY_RADIUS, TITLE_CENTER } from '../project/layout';
import { defaultReframe, moveCrop, reframeFor } from '../project/reframe';
import { MIX_DEFAULTS, type MediaEntry, type Project, type Reframe } from '../project/schema';
import { defined } from '../project/testHelpers';
import { drawScene, type FrameProvider, textOpBox } from './paint';
import { buildScene, type DrawOp, type MediaOp, type TextOp } from './scene';

type Rgb = readonly [number, number, number];

const BANDS: MediaEntry = {
  id: 'bands',
  kind: 'video',
  name: 'bands.mp4',
  durationSeconds: 1,
  codedSize: { width: 320, height: 180 },
  rotation: 0,
  hasAudio: false,
  storage: { kind: 'stored', file: 'bands.mp4' },
};

const CARD: MediaEntry = {
  id: 'card',
  kind: 'image',
  name: 'card.png',
  durationSeconds: 0,
  codedSize: { width: 320, height: 180 },
  rotation: 0,
  hasAudio: false,
  storage: { kind: 'stored', file: 'card.png' },
};

const CANVAS_RECT: Rect = { x: 0, y: 0, width: 1080, height: 1920 };
const WHOLE = { x: 0, y: 0, width: 1, height: 1 };
const CARD_FRAME: Rect = { x: 540, y: 120, width: 480, height: 270 };

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

/**
 * Loads a fixture video and seeks it.
 *
 * @param name - The fixture's file name.
 * @param time - Where to seek, in seconds.
 * @returns The element, showing the frame at `time`.
 */
async function loadVideo(name: string, time: number): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  document.body.append(video);
  cleanups.push(() => {
    video.removeAttribute('src');
    video.load();
    video.remove();
  });
  const loaded = new Promise((resolve, reject) => {
    video.addEventListener('loadeddata', resolve, { once: true });
    video.addEventListener('error', () => {
      reject(new Error(`${name} did not load`));
    });
  });
  video.src = `/asset-sim/${name}`;
  await loaded;
  const seeked = new Promise((resolve) => {
    video.addEventListener('seeked', resolve, { once: true });
  });
  video.currentTime = time;
  await seeked;
  return video;
}

/**
 * Loads a fixture image. It is read straight from the fixtures folder: an image request carries
 * no `Range` header, and the asset simulator's request log, which other test files check runs
 * only range requests, is shared by test files running at once.
 *
 * @param name - The fixture's file name.
 * @returns The decoded image.
 */
async function loadImage(name: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = `/tests/fixtures/${name}`;
  await image.decode();
  return image;
}

/**
 * Makes a 1080 by 1920 canvas.
 *
 * @returns Its 2D context.
 */
function makeContext(): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  return defined(canvas.getContext('2d'));
}

/**
 * Reads one pixel.
 *
 * @param ctx - The context.
 * @param x - The column.
 * @param y - The row.
 * @returns Its red, green and blue.
 */
function pixel(ctx: CanvasRenderingContext2D, x: number, y: number): Rgb {
  const [r = 0, g = 0, b = 0] = ctx.getImageData(x, y, 1, 1).data;
  return [r, g, b];
}

/**
 * Reads every pixel of a region.
 *
 * @param ctx - The context.
 * @param rect - The region, in whole pixels.
 * @returns The pixels.
 */
function pixels(ctx: CanvasRenderingContext2D, rect: Rect): Rgb[] {
  const data = ctx.getImageData(rect.x, rect.y, rect.width, rect.height).data;
  const result: Rgb[] = [];
  for (let i = 0; i + 2 < data.length; i += 4) {
    result.push([data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0]);
  }
  return result;
}

const isRed = ([r, g, b]: Rgb): boolean => r > 180 && g < 90 && b < 90;
const isGreen = ([r, g, b]: Rgb): boolean => g > 180 && r < 90 && b < 90;
const isBlue = ([r, g, b]: Rgb): boolean => b > 180 && r < 90 && g < 90;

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
 * Makes a project with one clip of bands.mp4 and, when given, card.png as an overlay.
 *
 * @param reframe - The clip's reframe.
 * @param withCard - Whether card.png is an overlay on `ABOVE_HEAD_SLOT`.
 * @returns The project.
 */
function bandsProject(reframe: Reframe, withCard = false): Project {
  return {
    version: 2,
    id: 'p',
    name: 'Paint',
    createdAt: 0,
    updatedAt: 0,
    canvas: { width: 1080, height: 1920, fps: 30 },
    media: [BANDS, CARD],
    segments: [{ id: 's1', mediaId: 'bands', sourceStart: 0, sourceEnd: 1, reframe }],
    overlays: withCard
      ? [
          {
            id: 'o1',
            mediaId: 'card',
            layer: 0,
            start: 0,
            end: 1,
            sourceStart: 0,
            crop: { ...WHOLE },
            frame: { ...ABOVE_HEAD_SLOT },
            credit: '',
            muted: true,
          },
        ]
      : [],
    texts: [],
    music: [],
    mix: { ...MIX_DEFAULTS },
  };
}

/**
 * Makes a frame provider from media ids to images.
 *
 * @param images - The images by media id.
 * @returns The provider; it gives `null` for a media id it does not have.
 */
function provider(images: Record<string, CanvasImageSource>): FrameProvider {
  return { frame: (op: MediaOp) => images[op.mediaId] ?? null };
}

/**
 * Paints a scene of bands.mp4 at 0.5 s.
 *
 * @param project - The project.
 * @returns The painted context.
 */
async function paintBands(project: Project): Promise<CanvasRenderingContext2D> {
  const ctx = makeContext();
  const frames = provider({
    bands: await loadVideo('bands.mp4', 0.5),
    card: await loadImage('card.png'),
  });
  drawScene(ctx, buildScene(project, 0.5), frames);
  return ctx;
}

const DISPLAY = { width: 320, height: 180 };

describe('drawScene', () => {
  it('fills the canvas with the crop', async () => {
    const fill = defaultReframe(DISPLAY);
    let ctx = await paintBands(bandsProject(fill));
    expect(isGreen(pixel(ctx, 540, 960))).toBe(true);
    expect(isGreen(pixel(ctx, 20, 960))).toBe(true);

    if (fill.mode !== 'fill') {
      throw new Error('expected a fill reframe');
    }
    ctx = await paintBands(bandsProject({ mode: 'fill', crop: moveCrop(fill.crop, -1, 0) }));
    expect(isRed(pixel(ctx, 100, 960))).toBe(true);
    expect(isGreen(pixel(ctx, 1000, 960))).toBe(true);
  });

  it('fits the frame over its blurred, darkened self', async () => {
    const ctx = await paintBands(bandsProject({ mode: 'fit', background: 'blur' }));
    expect(isRed(pixel(ctx, 100, 960))).toBe(true);
    expect(isGreen(pixel(ctx, 540, 960))).toBe(true);
    expect(isBlue(pixel(ctx, 1000, 960))).toBe(true);
    const [r, g, b] = pixel(ctx, 540, 100);
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
    expect(g).toBeLessThan(210);
  });

  it('fits the frame over a dark background', async () => {
    const ctx = await paintBands(bandsProject({ mode: 'fit', background: 'dark' }));
    expect(near(pixel(ctx, 540, 100), '#0B0E10', 6)).toBe(true);
  });

  it('stacks two windows, or one over a blurred background', async () => {
    const stacked = reframeFor('stacked', DISPLAY);
    let ctx = await paintBands(bandsProject(stacked));
    expect(isRed(pixel(ctx, 100, 480))).toBe(true);
    expect(isGreen(pixel(ctx, 800, 480))).toBe(true);
    expect(isGreen(pixel(ctx, 100, 1440))).toBe(true);
    expect(isBlue(pixel(ctx, 1000, 1440))).toBe(true);

    if (stacked.mode !== 'stacked') {
      throw new Error('expected a stacked reframe');
    }
    ctx = await paintBands(bandsProject({ ...stacked, bottom: null }));
    const [r, g, b] = pixel(ctx, 540, 1440);
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
  });

  it('paints a placeholder for a missing frame', () => {
    const ctx = makeContext();
    expect(() => {
      drawScene(ctx, buildScene(bandsProject(defaultReframe(DISPLAY)), 0.5), provider({}));
    }).not.toThrow();
    // The label "Missing media" is centred on (540, 960) and covers that pixel; the colour is
    // read just above and below it.
    expect(near(pixel(ctx, 540, 900), '#2A2A2E', 6)).toBe(true);
    expect(near(pixel(ctx, 540, 1020), '#2A2A2E', 6)).toBe(true);
    const label = pixels(ctx, { x: 340, y: 930, width: 400, height: 60 });
    expect(label.some(([r]) => r > 150)).toBe(true);
  });

  it('rounds the corners of an overlay', async () => {
    const ctx = await paintBands(bandsProject(defaultReframe(DISPLAY), true));
    expect(isGreen(pixel(ctx, 62, 122))).toBe(true);
    expect(isGreen(pixel(ctx, 674, 300))).toBe(false);
  });

  it('paints overlays in the order given', async () => {
    const bands = await loadVideo('bands.mp4', 0.5);
    const card = await loadImage('card.png');
    const frames = provider({ bands, card });
    const red: DrawOp = { kind: 'fill', rect: CANVAS_RECT, color: '#FF0000' };
    const overlay = (mediaId: string, key: string, dst: Rect): MediaOp => ({
      kind: 'media',
      key,
      role: 'overlay',
      mediaId,
      sourceTime: 0.5,
      src: WHOLE,
      dst,
      blur: false,
      radius: OVERLAY_RADIUS,
    });
    const video = overlay('bands', 'o1', ABOVE_HEAD_SLOT);
    const image = overlay('card', 'o2', CARD_FRAME);

    let ctx = makeContext();
    drawScene(ctx, [red, video, image], frames);
    expect(isGreen(pixel(ctx, 400, 500))).toBe(true);
    expect(isBlue(pixel(ctx, 900, 250))).toBe(false);

    ctx = makeContext();
    drawScene(ctx, [red, image, video], frames);
    expect(isBlue(pixel(ctx, 900, 250))).toBe(true);
  });

  it('paints a title on its background, and an outlined title', () => {
    const black: DrawOp = { kind: 'fill', rect: CANVAS_RECT, color: '#000000' };
    const banner: TextOp = {
      kind: 'text',
      itemId: 't1',
      text: 'BIG NEWS',
      styleId: 'banner',
      center: { ...TITLE_CENTER },
      scale: 1,
    };
    let ctx = makeContext();
    drawScene(ctx, [black, banner], provider({}));
    let box = textOpBox(ctx, banner);
    expect(
      near(pixel(ctx, Math.round(box.x + 8), Math.round(box.y + box.height / 2)), '#3FD0B4', 14),
    ).toBe(true);

    const outline: TextOp = { ...banner, styleId: 'outline' };
    ctx = makeContext();
    drawScene(ctx, [black, outline], provider({}));
    box = textOpBox(ctx, outline);
    const inside = pixels(ctx, {
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.round(box.width),
      height: Math.round(box.height),
    });
    expect(inside.some((p) => p.every((v) => v > 230))).toBe(true);
    expect(inside.some((p) => p.every((v) => v < 40))).toBe(true);
  });

  it('paints an overlay credit in the slot', () => {
    const area = { x: 85, y: 542, width: 120, height: 48 };
    const black: DrawOp = { kind: 'fill', rect: CANVAS_RECT, color: '#000000' };
    const credit: DrawOp = { kind: 'credit', text: 'src: Channel A', frame: ABOVE_HEAD_SLOT };
    const white = (p: Rgb): boolean => p.every((v) => v > 230);

    let ctx = makeContext();
    drawScene(ctx, [black, credit], provider({}));
    expect(pixels(ctx, area).some(white)).toBe(true);

    ctx = makeContext();
    drawScene(ctx, [black], provider({}));
    expect(pixels(ctx, area).some(white)).toBe(false);
  });

  it('keeps a destination clean when another was blurred from a tainted picture', async () => {
    // The preview draws asset-protocol media from another origin; the export draws decoded frames.
    // Both blur through scratch canvases of the same sizes, as both canvases are 1080 by 1920.
    const blurred = (mediaId: string): MediaOp => ({
      kind: 'media',
      key: mediaId,
      role: 'base',
      mediaId,
      sourceTime: 0,
      src: WHOLE,
      dst: CANVAS_RECT,
      blur: true,
      radius: 0,
    });
    const tainted = await loadCrossOriginImage('card.png');
    const a = makeContext();
    drawScene(a, [blurred('tainted')], provider({ tainted }));
    expect(() => a.getImageData(0, 0, 1, 1)).toThrow();

    const green = new OffscreenCanvas(320, 180);
    const greenCtx = defined(green.getContext('2d'));
    greenCtx.fillStyle = '#00FF00';
    greenCtx.fillRect(0, 0, 320, 180);
    const b = new OffscreenCanvas(1080, 1920);
    const bCtx = defined(b.getContext('2d'));
    drawScene(bCtx, [blurred('clean')], provider({ clean: green }));
    const [r = 0, g = 0, bl = 0] = bCtx.getImageData(540, 960, 1, 1).data;
    // Green, darkened by the blur's shade.
    expect(g).toBeGreaterThan(150);
    expect(r).toBeLessThan(40);
    expect(bl).toBeLessThan(40);
    const frame = new VideoFrame(b, { timestamp: 0 });
    frame.close();
  });
});
