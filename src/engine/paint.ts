import type { Rect, Size } from '../project/geometry';
import { TEXT_MAX_WIDTH } from '../project/layout';
import {
  TEXT_FONT,
  TEXT_FONT_FAMILY,
  TEXT_PADDING,
  TEXT_RADIUS,
  TEXT_STYLES,
  UI_FONT_FAMILY,
} from '../project/textStyles';
import { createCanvas, type ExportCanvas } from './exportCore';
import type { DrawOp, MediaOp, TextOp } from './scene';
import { textBox, wrapText } from './textLayout';

/** A 2D drawing context: an on-screen canvas's for the preview, an offscreen one's for export. */
export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Gives the painter the picture for each media op. */
export interface FrameProvider {
  /**
   * Returns the picture to draw for a media op: the preview's `<video>` or image, or the
   * export's decoded frame.
   *
   * @param op - The media op.
   * @returns The picture, or `null` when it is not available, in which case a placeholder is painted.
   */
  frame(op: MediaOp): CanvasImageSource | null;
}

/** The colour of a missing media's placeholder. */
const PLACEHOLDER = '#2A2A2E';

/** The label on a missing media's placeholder. */
const PLACEHOLDER_LABEL = 'Missing media';

/** The darkening laid over a blurred background. */
const BLUR_SHADE = 'rgba(0,0,0,0.3)';

/** How the credit label is drawn, as the mockup's `.credit`. */
const CREDIT = {
  font: `600 28px ${UI_FONT_FAMILY}`,
  size: 28,
  color: '#FFFFFF',
  background: 'rgba(0,0,0,0.55)',
  padding: { x: 17, y: 10 },
  radius: 12,
  /** The left edge of the label, as a fraction of the frame's width from its left edge. */
  left: 0.026,
  /** The bottom edge of the label, as a fraction of the frame's height from its top edge. */
  bottom: 0.87,
};

/**
 * Small canvases reused by the blur, by size, kept apart for each destination context. A canvas
 * drawn from a picture of another origin (the preview's asset-protocol media) is tainted for good,
 * and clearing it does not make it clean again; shared, it would carry the taint into a
 * destination that only ever receives clean pictures, such as the export's canvas, which then
 * could not be encoded. Each destination reuses its own, frame after frame, and they go when it
 * does.
 */
const scratchCanvases = new WeakMap<
  Context2D,
  Map<string, { canvas: ExportCanvas; ctx: Context2D }>
>();

/** The most scratch canvases kept for one destination; the blur needs two per blurred size. */
const MAX_SCRATCH_CANVASES = 8;

/**
 * Returns a scratch canvas of a size for a destination, cleared.
 *
 * @param destination - The context the blur is painted onto; its scratch canvases are its own.
 * @param width - The width in pixels.
 * @param height - The height in pixels.
 * @returns The canvas and its context.
 * @throws Error if the web view cannot provide a 2D canvas context.
 */
function scratch(
  destination: Context2D,
  width: number,
  height: number,
): { canvas: ExportCanvas; ctx: Context2D } {
  let canvases = scratchCanvases.get(destination);
  if (!canvases) {
    canvases = new Map();
    scratchCanvases.set(destination, canvases);
  }
  const key = `${String(width)}x${String(height)}`;
  let entry = canvases.get(key);
  if (!entry) {
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('This device could not create a drawing canvas.');
    }
    if (canvases.size >= MAX_SCRATCH_CANVASES) {
      canvases.clear();
    }
    entry = { canvas, ctx };
    canvases.set(key, entry);
  }
  entry.ctx.clearRect(0, 0, width, height);
  entry.ctx.imageSmoothingEnabled = true;
  entry.ctx.imageSmoothingQuality = 'high';
  return entry;
}

/**
 * Reads the intrinsic size of a picture: the upright size for a video or a video frame.
 *
 * @param image - The picture.
 * @returns Its width and height in pixels; 0 while a video has no frame.
 */
function intrinsicSize(image: CanvasImageSource): Size {
  if ('videoWidth' in image) {
    return { width: image.videoWidth, height: image.videoHeight };
  }
  if ('naturalWidth' in image) {
    return { width: image.naturalWidth, height: image.naturalHeight };
  }
  if ('displayWidth' in image) {
    return { width: image.displayWidth, height: image.displayHeight };
  }
  return {
    width: typeof image.width === 'number' ? image.width : image.width.baseVal.value,
    height: typeof image.height === 'number' ? image.height : image.height.baseVal.value,
  };
}

/**
 * Adds a rounded rectangle to a new path.
 *
 * @param ctx - The context.
 * @param rect - The rectangle.
 * @param radius - The corner radius.
 */
function roundedPath(ctx: Context2D, rect: Rect, radius: number): void {
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
}

/**
 * Paints the placeholder of a missing media: a grey rectangle with a centred label.
 *
 * @param ctx - The context.
 * @param dst - Where the media would be.
 */
function paintPlaceholder(ctx: Context2D, dst: Rect): void {
  ctx.fillStyle = PLACEHOLDER;
  ctx.fillRect(dst.x, dst.y, dst.width, dst.height);
  const size = Math.round(Math.min(40, Math.max(12, Math.min(dst.width, dst.height) * 0.06)));
  ctx.font = `600 ${String(size)}px ${UI_FONT_FAMILY}`;
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(PLACEHOLDER_LABEL, dst.x + dst.width / 2, dst.y + dst.height / 2, dst.width);
}

/**
 * Paints part of a picture blurred and darkened, without `ctx.filter` (WebKit lacks it): it is
 * drawn small at 1/8 of the destination's size, smaller at 1/32, then scaled back up smoothly,
 * through scratch canvases that belong to `ctx` alone.
 *
 * @param ctx - The context.
 * @param image - The picture.
 * @param source - The part of the picture, in its pixels.
 * @param dst - Where it is drawn.
 */
function paintBlurred(ctx: Context2D, image: CanvasImageSource, source: Rect, dst: Rect): void {
  const first = {
    width: Math.max(1, Math.round(dst.width / 8)),
    height: Math.max(1, Math.round(dst.height / 8)),
  };
  const second = {
    width: Math.max(1, Math.round(dst.width / 32)),
    height: Math.max(1, Math.round(dst.height / 32)),
  };
  const a = scratch(ctx, first.width, first.height);
  a.ctx.drawImage(
    image,
    source.x,
    source.y,
    source.width,
    source.height,
    0,
    0,
    first.width,
    first.height,
  );
  const b = scratch(ctx, second.width, second.height);
  b.ctx.drawImage(a.canvas, 0, 0, second.width, second.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(b.canvas, dst.x, dst.y, dst.width, dst.height);
  ctx.fillStyle = BLUR_SHADE;
  ctx.fillRect(dst.x, dst.y, dst.width, dst.height);
}

/**
 * Paints a media op: its source rectangle into its destination, clipped to its rounded corners.
 *
 * @param ctx - The context.
 * @param op - The op.
 * @param frames - Where its picture comes from.
 */
function paintMedia(ctx: Context2D, op: MediaOp, frames: FrameProvider): void {
  const image = frames.frame(op);
  const { dst, src } = op;
  ctx.save();
  if (op.radius > 0) {
    roundedPath(ctx, dst, op.radius);
    ctx.clip();
  }
  if (image === null) {
    paintPlaceholder(ctx, dst);
  } else {
    const size = intrinsicSize(image);
    if (size.width > 0 && size.height > 0) {
      const source = {
        x: src.x * size.width,
        y: src.y * size.height,
        width: src.width * size.width,
        height: src.height * size.height,
      };
      if (op.blur) {
        paintBlurred(ctx, image, source, dst);
      } else {
        ctx.drawImage(
          image,
          source.x,
          source.y,
          source.width,
          source.height,
          dst.x,
          dst.y,
          dst.width,
          dst.height,
        );
      }
    }
  }
  ctx.restore();
}

/**
 * Shortens text with an ellipsis until it fits a width, in the context's current font.
 *
 * @param ctx - The context.
 * @param text - The text.
 * @param maxWidth - The widest it may be.
 * @returns The text, or as much of it as fits followed by `…`.
 */
function fitText(ctx: Context2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  const characters = Array.from(text);
  while (characters.length > 0) {
    characters.pop();
    const cut = `${characters.join('').trimEnd()}…`;
    if (ctx.measureText(cut).width <= maxWidth) {
      return cut;
    }
  }
  return '…';
}

/**
 * Paints an overlay's credit label near the bottom-left corner of its frame.
 *
 * @param ctx - The context.
 * @param text - The label.
 * @param frame - The overlay's frame.
 */
function paintCredit(ctx: Context2D, text: string, frame: Rect): void {
  ctx.save();
  ctx.font = CREDIT.font;
  const { padding } = CREDIT;
  const maxBoxWidth = frame.width * (1 - 2 * CREDIT.left);
  const label = fitText(ctx, text, maxBoxWidth - 2 * padding.x);
  const width = ctx.measureText(label).width + 2 * padding.x;
  const height = CREDIT.size + 2 * padding.y;
  const box = {
    x: frame.x + CREDIT.left * frame.width,
    y: frame.y + CREDIT.bottom * frame.height - height,
    width,
    height,
  };
  ctx.fillStyle = CREDIT.background;
  roundedPath(ctx, box, CREDIT.radius);
  ctx.fill();
  ctx.fillStyle = CREDIT.color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, box.x + padding.x, box.y + height / 2);
  ctx.restore();
}

/**
 * Sets the context's font for a text op and lays the text out, unrotated.
 *
 * @param ctx - The context; its font is changed.
 * @param op - The text op.
 * @returns The lines, the box, the font size and the padding, in canvas pixels.
 */
function layoutText(
  ctx: Context2D,
  op: TextOp,
): { lines: string[]; box: Rect; size: number; padding: { x: number; y: number } } {
  const size = TEXT_FONT.size * op.scale;
  ctx.font = `${String(TEXT_FONT.weight)} ${String(size)}px ${TEXT_FONT_FAMILY}`;
  const measure = (line: string): number => ctx.measureText(line).width;
  const lines = wrapText(op.text, TEXT_MAX_WIDTH, measure);
  const padding = { x: TEXT_PADDING.x * op.scale, y: TEXT_PADDING.y * op.scale };
  const box = textBox(
    lines,
    { size, lineHeight: TEXT_FONT.lineHeight },
    padding,
    op.center,
    measure,
  );
  return { lines, box, size, padding };
}

/**
 * Paints a text op: tilted about its centre by its preset, its background box when the preset
 * has one, then the shadow, the outline and the letters, each line centred.
 *
 * @param ctx - The context.
 * @param op - The text op.
 */
function paintText(ctx: Context2D, op: TextOp): void {
  const style = TEXT_STYLES[op.styleId];
  ctx.save();
  const { lines, box, size, padding } = layoutText(ctx, op);
  ctx.translate(op.center.x, op.center.y);
  ctx.rotate((style.rotationDegrees * Math.PI) / 180);
  ctx.translate(-op.center.x, -op.center.y);
  if (style.background !== null) {
    ctx.fillStyle = style.background;
    roundedPath(ctx, box, TEXT_RADIUS * op.scale);
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lineHeight = size * TEXT_FONT.lineHeight;
  const each = (draw: (line: string, y: number) => void): void => {
    lines.forEach((line, i) => {
      draw(line, box.y + padding.y + lineHeight * (i + 0.5));
    });
  };
  ctx.fillStyle = style.color;
  if (style.shadow !== null) {
    ctx.save();
    ctx.shadowColor = style.shadow.color;
    ctx.shadowBlur = style.shadow.blur * op.scale;
    ctx.shadowOffsetY = style.shadow.offsetY * op.scale;
    each((line, y) => {
      ctx.fillText(line, op.center.x, y);
    });
    ctx.restore();
  }
  if (style.stroke !== null) {
    ctx.strokeStyle = style.stroke.color;
    ctx.lineWidth = style.stroke.width * op.scale;
    ctx.lineJoin = 'round';
    each((line, y) => {
      ctx.strokeText(line, op.center.x, y);
    });
  }
  each((line, y) => {
    ctx.fillText(line, op.center.x, y);
  });
  ctx.restore();
}

/**
 * Paints a scene onto a canvas of 1080 by 1920 units, in order. The live preview and the export
 * both paint with this, each with its own frame provider.
 *
 * @param ctx - The context, its transform mapping the canvas's 1080 by 1920 units to its pixels.
 * @param ops - The scene, from `buildScene`.
 * @param frames - Where the media pictures come from.
 */
export function drawScene(ctx: Context2D, ops: readonly DrawOp[], frames: FrameProvider): void {
  for (const op of ops) {
    switch (op.kind) {
      case 'fill':
        ctx.fillStyle = op.color;
        ctx.fillRect(op.rect.x, op.rect.y, op.rect.width, op.rect.height);
        break;
      case 'media':
        paintMedia(ctx, op, frames);
        break;
      case 'credit':
        paintCredit(ctx, op.text, op.frame);
        break;
      case 'text':
        paintText(ctx, op);
        break;
    }
  }
}

/**
 * Finds the box a text op takes up, with the font `drawScene` uses. The box is unrotated, as
 * hit-testing uses it; only the painting is tilted.
 *
 * @param ctx - A context to measure with; its state is left as it was.
 * @param op - The text op.
 * @returns The box, in canvas pixels.
 */
export function textOpBox(ctx: Context2D, op: TextOp): Rect {
  ctx.save();
  const { box } = layoutText(ctx, op);
  ctx.restore();
  return box;
}
