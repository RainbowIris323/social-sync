import type { Rect, Size } from './geometry';

/** The output canvas size in pixels: 1080 by 1920, a 9:16 vertical frame. */
export const CANVAS: Size = { width: 1080, height: 1920 };

/** The output frame rate in frames per second. */
export const FPS = 30;

/** The region above the speaker's head where the clip is placed in the layout. */
export const ABOVE_HEAD_SLOT: Rect = { x: 60, y: 120, width: 960, height: 540 };
