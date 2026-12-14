import { coverCrop, type Size, type Rect } from './geometry';
import { CANVAS } from './layout';
import type { NormRect, Reframe } from './schema';

/** The most a clip's reframe crop can be zoomed in, as a multiple of the default crop. */
export const REFRAME_MAX_ZOOM = 2;

/** The most an overlay's crop can be zoomed in, as a multiple of the default crop. */
export const OVERLAY_MAX_ZOOM = 2.5;

/** The zoom each window of a stacked reframe starts with. */
export const STACK_ZOOM = 1.25;

/**
 * Keeps a number between two limits.
 *
 * @param value - The number to limit.
 * @param low - The smallest allowed result.
 * @param high - The largest allowed result.
 * @returns `value`, or the limit it passed.
 */
function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/**
 * Puts a crop's top-left corner at a position, keeping the crop inside the frame.
 *
 * @param crop - The crop to place.
 * @param x - The wanted left edge, as a fraction of the source.
 * @param y - The wanted top edge, as a fraction of the source.
 * @returns The crop with its position clamped inside 0 to 1; never below 0, even for a crop a
 *   rounding error wider or taller than the source.
 */
function placeCrop(crop: NormRect, x: number, y: number): NormRect {
  return {
    x: Math.max(0, clamp(x, 0, 1 - crop.width)),
    y: Math.max(0, clamp(y, 0, 1 - crop.height)),
    width: crop.width,
    height: crop.height,
  };
}

/**
 * Returns the two regions of the canvas that a stacked reframe fills.
 *
 * @returns The top half (y 0 to 960) and the bottom half (y 960 to 1920), in canvas pixels.
 */
export function stackRegions(): { top: Rect; bottom: Rect } {
  const half = CANVAS.height / 2;
  return {
    top: { x: 0, y: 0, width: CANVAS.width, height: half },
    bottom: { x: 0, y: half, width: CANVAS.width, height: half },
  };
}

/**
 * Finds the largest centred crop of a source with the target aspect ratio, as fractions of the source.
 *
 * @param display - The upright size of the source.
 * @param targetAspect - The wanted aspect ratio, as width divided by height.
 * @returns The crop, with every value between 0 and 1.
 */
export function defaultCrop(display: Size, targetAspect: number): NormRect {
  const crop = coverCrop(display, targetAspect);
  return {
    x: crop.x / display.width,
    y: crop.y / display.height,
    width: crop.width / display.width,
    height: crop.height / display.height,
  };
}

/**
 * Returns the reframe a clip starts with: fill the canvas with a centred 9:16 crop.
 * A portrait video gets the whole frame.
 *
 * @param display - The upright size of the source.
 * @returns A fill reframe.
 */
export function defaultReframe(display: Size): Reframe {
  return { mode: 'fill', crop: defaultCrop(display, CANVAS.width / CANVAS.height) };
}

/**
 * Returns the starting reframe for a mode.
 *
 * @param mode - The reframe mode to switch to.
 * @param display - The upright size of the source.
 * @returns A fill reframe with the default crop, a fit reframe with a blurred background,
 * or a stacked reframe with two zoomed windows side by side in the source.
 */
export function reframeFor(mode: Reframe['mode'], display: Size): Reframe {
  if (mode === 'fill') {
    return defaultReframe(display);
  }
  if (mode === 'fit') {
    return { mode: 'fit', background: 'blur' };
  }
  const aspect = CANVAS.width / (CANVAS.height / 2);
  const window = zoomCrop(display, aspect, defaultCrop(display, aspect), STACK_ZOOM);
  return {
    mode: 'stacked',
    top: placeCrop(window, 0.04, 0.12),
    bottom: placeCrop(window, 0.46, 0.12),
  };
}

/**
 * Moves a crop, keeping it inside the frame.
 *
 * @param crop - The crop to move.
 * @param dx - The horizontal move, as a fraction of the source width.
 * @param dy - The vertical move, as a fraction of the source height.
 * @returns The moved crop.
 */
export function moveCrop(crop: NormRect, dx: number, dy: number): NormRect {
  return placeCrop(crop, crop.x + dx, crop.y + dy);
}

/**
 * Zooms a crop about its centre.
 *
 * @param display - The upright size of the source.
 * @param targetAspect - The aspect ratio the crop must keep, as width divided by height.
 * @param crop - The crop to zoom.
 * @param zoom - The zoom, where 1 is the size of the default crop; values below 1 count as 1.
 * @returns The zoomed crop, clamped inside the frame.
 */
export function zoomCrop(
  display: Size,
  targetAspect: number,
  crop: NormRect,
  zoom: number,
): NormRect {
  const base = defaultCrop(display, targetAspect);
  const factor = Math.max(1, zoom);
  const width = base.width / factor;
  const height = base.height / factor;
  const centreX = crop.x + crop.width / 2;
  const centreY = crop.y + crop.height / 2;
  return placeCrop({ x: 0, y: 0, width, height }, centreX - width / 2, centreY - height / 2);
}

/**
 * Reads the zoom of a crop back.
 *
 * @param display - The upright size of the source.
 * @param targetAspect - The aspect ratio of the crop, as width divided by height.
 * @param crop - The crop to measure.
 * @returns The zoom, where 1 is the size of the default crop.
 */
export function zoomOf(display: Size, targetAspect: number, crop: NormRect): number {
  return defaultCrop(display, targetAspect).width / crop.width;
}
