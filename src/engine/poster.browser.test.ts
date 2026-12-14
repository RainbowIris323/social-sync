import { describe, expect, it } from 'vitest';
import { simAccess } from '../../tests/support/simAccess';
import { defaultReframe } from '../project/reframe';
import { MIX_DEFAULTS, type MediaEntry, type Project } from '../project/schema';
import { defined } from '../project/testHelpers';
import { grabFrame } from './grabFrame';
import { renderPoster } from './poster';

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

/**
 * Makes a project of the whole of bands.mp4, with the default reframe.
 *
 * @returns The project.
 */
function bandsProject(): Project {
  return {
    version: 2,
    id: 'poster',
    name: 'Poster',
    createdAt: 0,
    updatedAt: 0,
    canvas: { width: 1080, height: 1920, fps: 30 },
    media: [BANDS],
    segments: [
      {
        id: 's1',
        mediaId: 'bands',
        sourceStart: 0,
        sourceEnd: 1,
        reframe: defaultReframe({ width: 320, height: 180 }),
      },
    ],
    overlays: [],
    texts: [],
    music: [],
    mix: { ...MIX_DEFAULTS },
  };
}

/**
 * Reads one pixel of a bitmap.
 *
 * @param image - The bitmap.
 * @param x - The column.
 * @param y - The row.
 * @returns Its red, green and blue.
 */
function pixelOf(image: ImageBitmap, x: number, y: number): [number, number, number] {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = defined(canvas.getContext('2d'));
  ctx.drawImage(image, 0, 0);
  const [r = 0, g = 0, b = 0] = ctx.getImageData(x, y, 1, 1).data;
  return [r, g, b];
}

const isGreen = ([r, g, b]: [number, number, number]): boolean => g > 180 && r < 90 && b < 90;

describe('renderPoster', () => {
  it('renders the scene at time 0 as a 270 by 480 JPEG', async () => {
    const access = await simAccess('bands.mp4');
    const blob = await renderPoster(bandsProject(), new Map([['bands', access]]));
    expect(blob.type).toBe('image/jpeg');
    const image = await createImageBitmap(blob);
    expect([image.width, image.height]).toEqual([270, 480]);
    expect(isGreen(pixelOf(image, 135, 240))).toBe(true);
    image.close();
  });

  it('paints a missing media as a placeholder', async () => {
    const blob = await renderPoster(bandsProject(), new Map());
    const image = await createImageBitmap(blob);
    const [r, g, b] = pixelOf(image, 135, 225);
    // The placeholder grey, #2A2A2E, through JPEG compression.
    expect(Math.abs(r - 0x2a) + Math.abs(g - 0x2a) + Math.abs(b - 0x2e)).toBeLessThan(24);
    image.close();
  });
});

describe('grabFrame', () => {
  it('grabs an upright video frame no wider than asked', async () => {
    const frame = await grabFrame(await simAccess('bands.mp4'), 'video', 0.5, 160);
    expect([frame.width, frame.height]).toEqual([160, 90]);
    expect(isGreen(pixelOf(frame, 80, 45))).toBe(true);
    frame.close();
  });

  it('grabs a portrait frame of a rotated video upright', async () => {
    const frame = await grabFrame(await simAccess('rotated.mp4'), 'video', 0, 1000);
    expect(frame.height).toBeGreaterThan(frame.width);
    frame.close();
  });
});
