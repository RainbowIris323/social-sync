import { CANVAS } from '../../project/layout';

/**
 * How many canvas pixels one CSS pixel of the preview stands for.
 *
 * @param clientWidth - The preview's width on screen, in CSS pixels.
 * @returns The canvas width divided by `clientWidth`.
 */
export function canvasScale(clientWidth: number): number {
  return CANVAS.width / clientWidth;
}

/**
 * Turns a point on screen into a point on the 1080 by 1920 canvas.
 *
 * @param clientX - The point's horizontal position in the window, in CSS pixels.
 * @param clientY - The point's vertical position in the window, in CSS pixels.
 * @param bounds - The preview's left and top edges in the window and its width, in CSS pixels.
 * @returns The point in canvas pixels.
 */
export function clientToCanvas(
  clientX: number,
  clientY: number,
  bounds: { left: number; top: number; width: number },
): { x: number; y: number } {
  const scale = canvasScale(bounds.width);
  return { x: (clientX - bounds.left) * scale, y: (clientY - bounds.top) * scale };
}
