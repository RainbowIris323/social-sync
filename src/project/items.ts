import type { Rect } from './geometry';
import { ABOVE_HEAD_SLOT, CANVAS, FPS, TEXT_CENTER, TITLE_CENTER } from './layout';
import { defaultCrop } from './reframe';
import {
  MAX_OVERLAY_LAYERS,
  mediaDisplaySize,
  type MediaEntry,
  type OverlayItem,
  type Project,
  type TextItem,
} from './schema';
import { EPSILON, MIN_CLIP_SECONDS, snapToFrame, totalDuration } from './timeline';

/** How long a new overlay lasts, in seconds, when its media is an image or longer than this. */
export const DEFAULT_OVERLAY_SECONDS = 5;

/** How long new free text lasts, in seconds. */
export const DEFAULT_TEXT_SECONDS = 3;

/** The narrowest an overlay's frame can be made, in canvas pixels. */
export const MIN_FRAME_WIDTH = 120;

/** How long the Text sheet's "three seconds" choice shows a text item, in seconds. */
const THREE_SECONDS = 3;

/**
 * Finds the latest time an item can start and still be `MIN_CLIP_SECONDS` long.
 *
 * @param duration - The timeline's length, in seconds.
 * @returns A frame time, never below 0.
 */
function latestStart(duration: number): number {
  let latest = snapToFrame(duration - MIN_CLIP_SECONDS);
  if (latest > duration - MIN_CLIP_SECONDS + EPSILON) {
    latest -= 1 / FPS;
  }
  return Math.max(0, latest);
}

/** The items that sit on the timeline above the Video row. */
export interface TimedItems {
  /** The overlays, on any layer. */
  overlays: OverlayItem[];
  /** The titles and free text. */
  texts: TextItem[];
}

/**
 * Shifts or cuts one timed item when a time range is removed from the timeline. Edges within
 * `EPSILON` of the range land exactly on `from`, never a rounding error past it, so that items on
 * either side of the cut still only touch.
 *
 * @param item - The item.
 * @param from - The start of the removed range.
 * @param to - The end of the removed range.
 * @returns The changed item, or `null` when it lay wholly inside the range.
 */
function removeFrom<T extends { start: number; end: number }>(
  item: T,
  from: number,
  to: number,
): T | null {
  const length = to - from;
  if (item.end <= from + EPSILON) {
    return item.end > from && item.start < from ? { ...item, end: from } : item;
  }
  if (item.start >= to - EPSILON) {
    return { ...item, start: Math.max(from, item.start - length), end: item.end - length };
  }
  if (item.start >= from - EPSILON && item.end <= to + EPSILON) {
    return null;
  }
  const start = Math.min(item.start, from);
  const end = item.end > to ? item.end - length : from;
  return { ...item, start, end };
}

/**
 * Closes a gap: removes a time range from the items, as when part of the Video row is cut out.
 * Items that end before the range stay, later items move earlier, items wholly inside go,
 * and the rest lose the overlapped part. A video overlay whose start is cut advances its `sourceStart`.
 *
 * @param items - The overlays and texts.
 * @param from - The start of the removed range, in seconds.
 * @param to - The end of the removed range, in seconds.
 * @returns The changed items.
 */
export function rippleRemove(items: TimedItems, from: number, to: number): TimedItems {
  if (to <= from) {
    return items;
  }
  return {
    overlays: items.overlays.flatMap((o) => {
      const cut = removeFrom(o, from, to);
      if (!cut) {
        return [];
      }
      // A start that fell inside the range begins later in its source by the amount cut.
      return [
        o.start >= from && o.start < to
          ? { ...cut, sourceStart: o.sourceStart + (to - o.start) }
          : cut,
      ];
    }),
    texts: items.texts.flatMap((t) => removeFrom(t, from, to) ?? []),
  };
}

/**
 * Opens a gap: makes room for time added to the timeline.
 *
 * @param items - The overlays and texts.
 * @param at - Where time is added, in seconds.
 * @param length - How much time is added, in seconds.
 * @returns The items, with those that start at or after `at` moved later by `length`.
 */
export function rippleInsert(items: TimedItems, at: number, length: number): TimedItems {
  const shift = <T extends { start: number; end: number }>(item: T): T =>
    item.start >= at - EPSILON
      ? { ...item, start: item.start + length, end: item.end + length }
      : item;
  return { overlays: items.overlays.map(shift), texts: items.texts.map(shift) };
}

/**
 * Keeps items inside the timeline after its length changed.
 *
 * @param items - The overlays and texts.
 * @param duration - The new length of the timeline, in seconds.
 * @returns The items, without those starting at or after `duration` and with later ends cut to it.
 */
export function clampItems(items: TimedItems, duration: number): TimedItems {
  const fit = <T extends { start: number; end: number }>(item: T): T[] => {
    if (item.start >= duration - EPSILON) {
      return [];
    }
    return [item.end > duration + EPSILON ? { ...item, end: duration } : item];
  };
  return { overlays: items.overlays.flatMap(fit), texts: items.texts.flatMap(fit) };
}

/**
 * Lists the overlays showing at a time.
 *
 * @param overlays - All overlays.
 * @param time - The timeline time, in seconds.
 * @returns The overlays active at `time`, lowest layer first.
 */
export function overlaysAt(overlays: readonly OverlayItem[], time: number): OverlayItem[] {
  return overlays.filter((o) => o.start <= time && time < o.end).sort((a, b) => a.layer - b.layer);
}

/**
 * Tells whether two time spans overlap.
 *
 * @param a - The first span.
 * @param b - The second span.
 * @returns `true` when they share any time.
 */
function overlap(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * Finds the lowest overlay layer with nothing in a time span.
 *
 * @param overlays - The existing overlays.
 * @param start - The start of the span, in seconds.
 * @param end - The end of the span, in seconds.
 * @returns The layer, or `null` when all `MAX_OVERLAY_LAYERS` are taken.
 */
export function freeLayer(
  overlays: readonly OverlayItem[],
  start: number,
  end: number,
): number | null {
  for (let layer = 0; layer < MAX_OVERLAY_LAYERS; layer += 1) {
    if (!overlays.some((o) => o.layer === layer && overlap(o, { start, end }))) {
      return layer;
    }
  }
  return null;
}

/**
 * Moves an overlay one layer up or down, swapping with the overlays in its way when they fit.
 * If the target layer is free for the overlay's span it moves there. Otherwise the overlays on the
 * target layer that overlap it move to its old layer, provided that layer has room for each of them.
 *
 * @param overlays - All overlays.
 * @param id - The id of the overlay to move.
 * @param direction - -1 for a lower layer, 1 for a higher one.
 * @returns The new overlay list, or `null` when it cannot move.
 */
export function shiftOverlayLayer(
  overlays: readonly OverlayItem[],
  id: string,
  direction: -1 | 1,
): OverlayItem[] | null {
  const moving = overlays.find((o) => o.id === id);
  if (!moving) {
    return null;
  }
  const target = moving.layer + direction;
  if (target < 0 || target >= MAX_OVERLAY_LAYERS) {
    return null;
  }
  const blockers = overlays.filter((o) => o.layer === target && overlap(o, moving));
  const staying = overlays.filter((o) => o.layer === moving.layer && o.id !== id);
  if (blockers.some((b) => staying.some((s) => overlap(s, b)))) {
    return null;
  }
  const displaced = new Set(blockers.map((b) => b.id));
  return overlays.map((o) => {
    if (o.id === id) {
      return { ...o, layer: target };
    }
    return displaced.has(o.id) ? { ...o, layer: moving.layer } : o;
  });
}

/**
 * Makes an overlay of a media file, on the lowest layer that is free for its span. It is heard
 * (not muted) exactly when the media is a video with sound.
 *
 * @param args - The new id, the media, where on the timeline it starts, the timeline's length
 * and the overlays that already exist.
 * @returns The overlay, or `null` when no layer is free for its span.
 */
export function defaultOverlay(args: {
  id: string;
  media: MediaEntry;
  at: number;
  timelineDuration: number;
  others: readonly OverlayItem[];
}): OverlayItem | null {
  const { id, media, at, timelineDuration, others } = args;
  const length = Math.min(
    DEFAULT_OVERLAY_SECONDS,
    media.durationSeconds || DEFAULT_OVERLAY_SECONDS,
  );
  const start = Math.min(at, latestStart(timelineDuration));
  const end = Math.min(start + length, timelineDuration);
  const layer = freeLayer(others, start, end);
  if (layer === null) {
    return null;
  }
  return {
    id,
    mediaId: media.id,
    layer,
    start,
    end,
    sourceStart: 0,
    crop: defaultCrop(mediaDisplaySize(media), ABOVE_HEAD_SLOT.width / ABOVE_HEAD_SLOT.height),
    frame: { ...ABOVE_HEAD_SLOT },
    credit: '',
    muted: !(media.kind === 'video' && media.hasAudio),
  };
}

/**
 * Makes a title or free text. A title runs the whole timeline; free text runs `DEFAULT_TEXT_SECONDS`.
 *
 * @param args - The new id, the role, where free text starts and the timeline's length.
 * @returns The text item, with empty text.
 */
export function defaultText(args: {
  id: string;
  role: 'title' | 'text';
  at: number;
  timelineDuration: number;
}): TextItem {
  const { id, role, at, timelineDuration } = args;
  const isTitle = role === 'title';
  const start = Math.min(at, latestStart(timelineDuration));
  return {
    id,
    role,
    text: '',
    start: isTitle ? 0 : start,
    end: isTitle ? timelineDuration : Math.min(start + DEFAULT_TEXT_SECONDS, timelineDuration),
    center: isTitle ? { ...TITLE_CENTER } : { ...TEXT_CENTER },
    scale: 1,
    styleId: isTitle ? 'banner' : 'tape',
  };
}

/** How long a text item shows, as the Text sheet offers it. */
export type ShowFor = 'three-seconds' | 'overlay-end' | 'whole-video';

/**
 * Works out the time range for one of the Text sheet's "show for" choices.
 *
 * @param choice - The choice.
 * @param project - The project.
 * @param item - The text item.
 * @param playhead - The playhead time, in seconds.
 * @returns The range, or `null` for `'overlay-end'` when no overlay is active at the item's start.
 */
export function textRangeFor(
  choice: ShowFor,
  project: Project,
  item: TextItem,
  playhead: number,
): { start: number; end: number } | null {
  const duration = totalDuration(project.segments);
  if (choice === 'three-seconds') {
    const start = Math.min(playhead, latestStart(duration));
    return { start, end: Math.min(start + THREE_SECONDS, duration) };
  }
  if (choice === 'whole-video') {
    return { start: 0, end: duration };
  }
  const top = overlaysAt(project.overlays, item.start).at(-1);
  return top ? { start: item.start, end: top.end } : null;
}

/** The smallest and largest size of a text, as a multiple of its preset's size. */
export const TEXT_SCALE_RANGE = { min: 0.5, max: 3 } as const;

/**
 * Keeps the placement in a text patch valid: the centre inside the canvas and the scale between
 * `TEXT_SCALE_RANGE.min` and `.max`. Other fields pass through.
 *
 * @param patch - The wanted changes to a text item.
 * @returns The patch with its centre and scale limited.
 */
export function fitTextPatch<T extends { center?: { x: number; y: number }; scale?: number }>(
  patch: T,
): T {
  const result = { ...patch };
  if (patch.center) {
    result.center = {
      x: Math.min(Math.max(patch.center.x, 0), CANVAS.width),
      y: Math.min(Math.max(patch.center.y, 0), CANVAS.height),
    };
  }
  if (patch.scale !== undefined) {
    result.scale = Math.min(Math.max(patch.scale, TEXT_SCALE_RANGE.min), TEXT_SCALE_RANGE.max);
  }
  return result;
}

/**
 * Moves an overlay's frame, keeping it inside the canvas.
 *
 * @param frame - The frame.
 * @param dx - The horizontal move, in canvas pixels.
 * @param dy - The vertical move, in canvas pixels.
 * @returns The moved frame.
 */
export function moveFrame(frame: Rect, dx: number, dy: number): Rect {
  return {
    ...frame,
    x: Math.min(Math.max(frame.x + dx, 0), CANVAS.width - frame.width),
    y: Math.min(Math.max(frame.y + dy, 0), CANVAS.height - frame.height),
  };
}

/**
 * Resizes an overlay's frame by dragging a corner. The opposite corner stays fixed and the aspect ratio is kept.
 *
 * @param frame - The frame.
 * @param corner - The corner being dragged.
 * @param dx - The horizontal drag, in canvas pixels; the width follows it.
 * @returns The resized frame, at least `MIN_FRAME_WIDTH` wide and no larger than fits the canvas.
 */
export function resizeFrame(frame: Rect, corner: 'nw' | 'ne' | 'sw' | 'se', dx: number): Rect {
  const aspect = frame.width / frame.height;
  const left = corner === 'nw' || corner === 'sw';
  const top = corner === 'nw' || corner === 'ne';
  // The corner opposite the dragged one stays put; the frame can grow to the canvas edges from it.
  const anchorX = left ? frame.x + frame.width : frame.x;
  const anchorY = top ? frame.y + frame.height : frame.y;
  const room = {
    width: left ? anchorX : CANVAS.width - anchorX,
    height: top ? anchorY : CANVAS.height - anchorY,
  };
  const widest = Math.max(MIN_FRAME_WIDTH, Math.min(room.width, room.height * aspect));
  const width = Math.min(Math.max(frame.width + (left ? -dx : dx), MIN_FRAME_WIDTH), widest);
  const height = width / aspect;
  return {
    x: left ? anchorX - width : anchorX,
    y: top ? anchorY - height : anchorY,
    width,
    height,
  };
}

/**
 * Assigns sub-rows to clips so that clips overlapping in time do not share one.
 *
 * @param items - The clips' time spans.
 * @returns A sub-row index per clip, in the clips' order, found first-fit in start order.
 */
export function packRows(items: readonly { start: number; end: number }[]): number[] {
  const rowEnds: number[] = [];
  const rows = items.map(() => 0);
  const order = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.start - b.item.start);
  for (const { item, index } of order) {
    let row = rowEnds.findIndex((end) => end <= item.start);
    if (row === -1) {
      row = rowEnds.length;
    }
    rowEnds[row] = item.end;
    rows[index] = row;
  }
  return rows;
}
