import { CANVAS } from '../project/layout';
import type { Project } from '../project/schema';
import type { MediaAccess } from '../platform/storage';
import { grabFrame } from './grabFrame';
import { drawScene, type Context2D } from './paint';
import { buildScene, type MediaOp } from './scene';

/** The poster's size: a quarter of the canvas. */
const POSTER = { width: 270, height: 480 };

/** How wide a grabbed frame may be: enough for any part of it drawn on the poster. */
const FRAME_MAX_WIDTH = 640;

/** The JPEG quality of the poster. */
const JPEG_QUALITY = 0.85;

/**
 * Makes the canvas the poster is drawn on.
 *
 * @returns An offscreen canvas where the web view has one, otherwise a canvas element.
 * @throws Error if the web view cannot provide a 2D canvas context.
 */
function posterCanvas(): { canvas: OffscreenCanvas | HTMLCanvasElement; ctx: Context2D } {
  let canvas: OffscreenCanvas | HTMLCanvasElement;
  if (typeof OffscreenCanvas === 'undefined') {
    canvas = document.createElement('canvas');
    canvas.width = POSTER.width;
    canvas.height = POSTER.height;
  } else {
    canvas = new OffscreenCanvas(POSTER.width, POSTER.height);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('This device could not create a drawing canvas.');
  }
  return { canvas, ctx };
}

/**
 * Encodes a canvas as a JPEG.
 *
 * @param canvas - The canvas.
 * @returns The JPEG.
 * @throws Error when the web view cannot encode it.
 */
function toJpeg(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<Blob> {
  if ('convertToBlob' in canvas) {
    return canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('The poster could not be encoded.'));
        }
      },
      'image/jpeg',
      JPEG_QUALITY,
    );
  });
}

/**
 * Renders a project's poster: the scene at time 0, as the preview shows it, on a 270 by 480 JPEG.
 * Each media frame is decoded through `grabFrame`, so the poster never depends on a `<video>`.
 * A media without an entry in `access` is painted as the "Missing media" placeholder.
 *
 * @param project - The project.
 * @param access - How to read each media, by media id.
 * @returns The JPEG.
 * @throws Error when a frame cannot be decoded or the poster cannot be encoded.
 */
export async function renderPoster(
  project: Project,
  access: ReadonlyMap<string, MediaAccess>,
): Promise<Blob> {
  const ops = buildScene(project, 0);
  const mediaOps = ops.filter((op): op is MediaOp => op.kind === 'media');
  const frames = new Map<MediaOp, ImageBitmap>();
  try {
    for (const op of mediaOps) {
      const file = access.get(op.mediaId);
      const kind = project.media.find((m) => m.id === op.mediaId)?.kind;
      if (file && (kind === 'video' || kind === 'image')) {
        frames.set(op, await grabFrame(file, kind, op.sourceTime, FRAME_MAX_WIDTH));
      }
    }
    const { canvas, ctx } = posterCanvas();
    ctx.setTransform(POSTER.width / CANVAS.width, 0, 0, POSTER.height / CANVAS.height, 0, 0);
    drawScene(ctx, ops, { frame: (op) => frames.get(op) ?? null });
    return await toJpeg(canvas);
  } finally {
    for (const frame of frames.values()) {
      frame.close();
    }
  }
}
