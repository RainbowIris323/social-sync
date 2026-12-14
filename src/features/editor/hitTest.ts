import type { ClipRef } from '../../project/editorState';
import type { Rect } from '../../project/geometry';
import { overlaysAt } from '../../project/items';
import type { Project, TextItem } from '../../project/schema';

/**
 * Tells whether a rectangle contains a point.
 *
 * @param rect - The rectangle.
 * @param point - The point.
 * @returns `true` when the point is inside or on the edge.
 */
function contains(rect: Rect, point: { x: number; y: number }): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

/**
 * Finds what is under a point on the preview: the topmost active free text, else the active
 * overlay on the highest layer that contains the point. Titles and the Video row are not hit.
 *
 * @param project - The project.
 * @param time - The timeline time, in seconds.
 * @param point - The point, in canvas pixels.
 * @param textBoxOf - Where a text item sits on the canvas, in canvas pixels.
 * @returns The clip hit, or `null` when the point is on nothing selectable.
 */
export function hitTest(
  project: Project,
  time: number,
  point: { x: number; y: number },
  textBoxOf: (item: TextItem) => Rect,
): ClipRef | null {
  const text = project.texts
    .filter(
      (t) => t.role !== 'title' && t.start <= time && time < t.end && contains(textBoxOf(t), point),
    )
    .at(-1);
  if (text) {
    return { track: 'text', id: text.id };
  }
  const overlay = overlaysAt(project.overlays, time)
    .filter((o) => contains(o.frame, point))
    .at(-1);
  return overlay ? { track: 'overlay', id: overlay.id } : null;
}
