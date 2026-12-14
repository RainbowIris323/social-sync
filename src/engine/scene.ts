import { containRect, type Rect } from '../project/geometry';
import { overlaysAt } from '../project/items';
import { CANVAS, FPS, OVERLAY_RADIUS } from '../project/layout';
import { defaultCrop, stackRegions } from '../project/reframe';
import {
  mediaDisplaySize,
  type NormRect,
  type Project,
  type Segment,
  type TextItem,
  type TextStyleId,
} from '../project/schema';
import { EPSILON, timelineToSource, totalDuration } from '../project/timeline';

/**
 * Draws part of a video frame or an image into a rectangle of the canvas.
 * `key` is the segment id for the Video row or the overlay id for an overlay: one decode stream per key.
 */
export interface MediaOp {
  /** Marks a media op. */
  kind: 'media';
  /** The segment id or the overlay id. */
  key: string;
  /** Whether this is the Video row's clip or an overlay. */
  role: 'base' | 'overlay';
  /** The media drawn. */
  mediaId: string;
  /** The time in the media to draw, in seconds; 0 for an image. */
  sourceTime: number;
  /** The part of the upright frame drawn, as fractions of it. */
  src: NormRect;
  /** Where it is drawn, in canvas pixels. */
  dst: Rect;
  /** Whether it is drawn blurred and darkened, as a background. */
  blur: boolean;
  /** The corner radius of `dst`, in canvas pixels; 0 for square corners. */
  radius: number;
}

/** Draws a title or free text, centred on `center`, in one of the text presets. */
export interface TextOp {
  /** Marks a text op. */
  kind: 'text';
  /** The text item's id. */
  itemId: string;
  /** The text as typed. */
  text: string;
  /** The preset it is drawn in. */
  styleId: TextStyleId;
  /** The centre of the text, in canvas pixels. */
  center: { x: number; y: number };
  /** The size, as a multiple of the preset's size. */
  scale: number;
}

/**
 * Makes the text op that draws a text item. The painter and the box the editor selects it by both
 * come from this, so they cannot drift apart.
 *
 * @param item - The text item.
 * @returns The op.
 */
export function textOpOf(item: TextItem): TextOp {
  return {
    kind: 'text',
    itemId: item.id,
    text: item.text,
    styleId: item.styleId,
    center: { ...item.center },
    scale: item.scale,
  };
}

/** One drawing step of a scene: a filled rectangle, a media frame, an overlay's credit label or text. */
export type DrawOp =
  | { kind: 'fill'; rect: Rect; color: string }
  | MediaOp
  | { kind: 'credit'; text: string; frame: Rect }
  | TextOp;

/** The whole canvas, in canvas pixels. */
const CANVAS_RECT: Rect = { x: 0, y: 0, width: CANVAS.width, height: CANVAS.height };

/** The whole of a source frame. */
const WHOLE: NormRect = { x: 0, y: 0, width: 1, height: 1 };

/** The colour behind everything. */
const BLACK = '#000000';

/** The background of a clip fitted over a dark background, the mockup's `--ink`. */
const DARK = '#0B0E10';

/**
 * Keeps a time inside the timeline: a time at or past the end becomes the time of the last frame.
 *
 * @param project - The project.
 * @param time - The timeline time, in seconds.
 * @returns The time to show, from 0 to the last frame's time.
 */
export function sceneTime(project: Project, time: number): number {
  const duration = totalDuration(project.segments);
  return Math.max(0, time >= duration - EPSILON ? duration - 1 / FPS : time);
}

/**
 * Describes the Video row's clip, drawn by its reframe.
 *
 * @param project - The project.
 * @param segment - The clip.
 * @param sourceTime - The time in its media, in seconds.
 * @returns The ops: one media op per region, and the background of a fitted clip.
 */
function baseOps(project: Project, segment: Segment, sourceTime: number): DrawOp[] {
  const media = project.media.find((m) => m.id === segment.mediaId);
  const op = (src: NormRect, dst: Rect, blur: boolean): MediaOp => ({
    kind: 'media',
    key: segment.id,
    role: 'base',
    mediaId: segment.mediaId,
    sourceTime,
    src,
    dst,
    blur,
    radius: 0,
  });
  const reframe = segment.reframe;
  if (reframe.mode === 'fill') {
    return [op(reframe.crop, CANVAS_RECT, false)];
  }
  // A media entry always exists in a valid project; without one, draw the frame as a square.
  const display = media ? mediaDisplaySize(media) : { width: 1, height: 1 };
  if (reframe.mode === 'fit') {
    const background =
      reframe.background === 'blur'
        ? op(defaultCrop(display, CANVAS.width / CANVAS.height), CANVAS_RECT, true)
        : { kind: 'fill' as const, rect: CANVAS_RECT, color: DARK };
    return [background, op(WHOLE, containRect(display, CANVAS_RECT), false)];
  }
  const { top, bottom } = stackRegions();
  return [
    op(reframe.top, top, false),
    reframe.bottom === null
      ? op(defaultCrop(display, bottom.width / bottom.height), bottom, true)
      : op(reframe.bottom, bottom, false),
  ];
}

/**
 * Describes what the canvas shows at a time: a black canvas, the Video row's clip by its reframe,
 * the active overlays lowest layer first, each followed by its credit, then the active text in order.
 * The live preview and the export both paint this with `drawScene`.
 *
 * @param project - The project.
 * @param time - The timeline time, in seconds; a time at or past the end shows the last frame.
 * @returns The draw ops, in painting order.
 */
export function buildScene(project: Project, time: number): DrawOp[] {
  const at = sceneTime(project, time);
  const ops: DrawOp[] = [{ kind: 'fill', rect: CANVAS_RECT, color: BLACK }];
  const found = timelineToSource(project.segments, at);
  const segment = found && project.segments[found.index];
  if (found && segment) {
    ops.push(...baseOps(project, segment, found.sourceTime));
  }
  for (const overlay of overlaysAt(project.overlays, at)) {
    const kind = project.media.find((m) => m.id === overlay.mediaId)?.kind;
    ops.push({
      kind: 'media',
      key: overlay.id,
      role: 'overlay',
      mediaId: overlay.mediaId,
      sourceTime: kind === 'video' ? overlay.sourceStart + at - overlay.start : 0,
      src: overlay.crop,
      dst: overlay.frame,
      blur: false,
      radius: OVERLAY_RADIUS,
    });
    const credit = overlay.credit.trim();
    if (credit !== '') {
      ops.push({ kind: 'credit', text: `src: ${credit}`, frame: overlay.frame });
    }
  }
  for (const item of project.texts) {
    // A text with no words (the sheet's item while they are cleared) draws nothing.
    if (item.start <= at && at < item.end && item.text.trim() !== '') {
      ops.push(textOpOf(item));
    }
  }
  return ops;
}
