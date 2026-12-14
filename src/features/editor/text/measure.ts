import { type Context2D, textOpBox } from '../../../engine/paint';
import type { TextOp } from '../../../engine/scene';
import type { Rect } from '../../../project/geometry';
import type { TextItem } from '../../../project/schema';

/** The one context text is measured with, made when first needed. */
let shared: Context2D | null = null;

/**
 * Returns the context text is measured with: one 2D context kept for all measuring, of an
 * offscreen canvas where the web view has one, otherwise of a canvas element that is never shown.
 *
 * @returns The context.
 * @throws Error if the web view cannot provide a 2D canvas context.
 */
function measuringContext(): Context2D {
  if (shared) {
    return shared;
  }
  const canvas =
    typeof OffscreenCanvas === 'undefined'
      ? document.createElement('canvas')
      : new OffscreenCanvas(1, 1);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('This web view cannot provide a 2D canvas context to measure text with.');
  }
  shared = ctx;
  return ctx;
}

/**
 * Finds where a text item sits on the canvas: the box the painter draws it in, measured with the
 * painter's own font and layout (`textOpBox`), unrotated as hit-testing and the selection box use
 * it.
 *
 * @param item - The text item.
 * @returns The box, in canvas pixels.
 * @throws Error if the web view cannot provide a 2D canvas context.
 */
export function textBoxOf(item: TextItem): Rect {
  const op: TextOp = {
    kind: 'text',
    itemId: item.id,
    text: item.text,
    styleId: item.styleId,
    center: item.center,
    scale: item.scale,
  };
  return textOpBox(measuringContext(), op);
}
