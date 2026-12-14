import type { Rect, Size } from './geometry';

/** The output canvas size in pixels: 1080 by 1920, a 9:16 vertical frame. */
export const CANVAS: Size = { width: 1080, height: 1920 };

/** The output frame rate in frames per second. */
export const FPS = 30;

/** The region above the speaker's head where the clip is placed in the layout. */
export const ABOVE_HEAD_SLOT: Rect = { x: 60, y: 120, width: 960, height: 540 };

/** The centre of a title: across the lower edge of `ABOVE_HEAD_SLOT`, as in the mockup. */
export const TITLE_CENTER = { x: 540, y: 660 };

/** The centre of free text added by the person. */
export const TEXT_CENTER = { x: 540, y: 820 };

/** The widest a line of text may be, in canvas pixels: 86 % of the canvas width. */
export const TEXT_MAX_WIDTH = 929;

/** The corner radius of an overlay's rounded slot, in canvas pixels, as in the mockup. */
export const OVERLAY_RADIUS = 46;
