import { CanvasSink } from 'mediabunny';
import type { MediaAccess } from '../platform/storage';
import { openMediaInput, readMediaBlob } from './mediaSource';
import { loadImageLayer } from './probe';

/**
 * Scales a bitmap down to a width, keeping its shape; a narrower one is returned as it is.
 *
 * @param bitmap - The bitmap; closed when a smaller copy replaces it.
 * @param maxWidth - The widest it may be.
 * @returns The bitmap, at most `maxWidth` wide.
 */
async function narrowTo(bitmap: ImageBitmap, maxWidth: number): Promise<ImageBitmap> {
  if (bitmap.width <= maxWidth) {
    return bitmap;
  }
  try {
    return await createImageBitmap(bitmap, {
      resizeWidth: Math.max(1, Math.round(maxWidth)),
      resizeHeight: Math.max(1, Math.round((bitmap.height * maxWidth) / bitmap.width)),
      resizeQuality: 'high',
    });
  } finally {
    bitmap.close();
  }
}

/**
 * Decodes one upright video frame through Mediabunny.
 *
 * @param access - The video file.
 * @param time - The time in the video, in seconds; a time before the first frame gives the first.
 * @param maxWidth - The widest the frame may be.
 * @returns The frame.
 * @throws Error when the file has no video track or no frame can be decoded.
 */
async function grabVideoFrame(
  access: MediaAccess,
  time: number,
  maxWidth: number,
): Promise<ImageBitmap> {
  const input = openMediaInput(access);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) {
      throw new Error('The video file has no video in it.');
    }
    const width = await track.getDisplayWidth();
    // The sink applies the rotation metadata, so the frame is upright.
    const sink = new CanvasSink(
      track,
      width > maxWidth ? { width: Math.max(1, Math.round(maxWidth)) } : {},
    );
    const first = await track.getFirstTimestamp();
    const wrapped = await sink.getCanvas(Math.max(time, first));
    if (!wrapped) {
      throw new Error('No frame of the video could be decoded.');
    }
    return await createImageBitmap(wrapped.canvas);
  } finally {
    input.dispose();
  }
}

/**
 * Decodes one upright frame of a video, or an image, for drawing outside the live preview. It
 * reads through Mediabunny or `loadImageLayer`, never through a `<video>` or `<img>` element, so
 * the picture is never origin-tainted and a canvas it is drawn on can still be exported.
 *
 * @param access - The media file.
 * @param kind - Whether it is a video or an image.
 * @param time - The time in a video, in seconds; ignored for an image.
 * @param maxWidth - The widest the picture may be, in pixels; a narrower one keeps its size.
 * @returns The picture; the caller closes it.
 * @throws Error when the file cannot be read or decoded.
 */
export async function grabFrame(
  access: MediaAccess,
  kind: 'video' | 'image',
  time: number,
  maxWidth: number,
): Promise<ImageBitmap> {
  if (kind === 'video') {
    return grabVideoFrame(access, time, maxWidth);
  }
  return narrowTo(await loadImageLayer(await readMediaBlob(access)), maxWidth);
}
