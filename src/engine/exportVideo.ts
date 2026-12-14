import {
  CanvasSink,
  type CanvasSource,
  type InputVideoTrack,
  type WrappedCanvas,
} from 'mediabunny';
import { FPS } from '../project/layout';
import type { Project } from '../project/schema';
import { context2d, type ExportCanvas } from './exportCore';
import { drawScene, type FrameProvider } from './paint';
import { buildScene, type DrawOp, type MediaOp } from './scene';
import { frameTime } from './timing';

/** The longest side of a decoded frame, in pixels: the canvas's longer side. */
const MAX_FRAME_SIDE = 1920;

/** The frames over which one video stream is used: a clip's or an overlay's. */
export interface StreamSpan {
  /** The op key: the segment id or the overlay id. */
  key: string;
  /** The media it decodes. */
  mediaId: string;
  /** The first frame that draws it. */
  first: number;
  /** The last frame that draws it. */
  last: number;
}

/**
 * Lists the video media ops of a scene by key, once each.
 *
 * @param ops - The scene.
 * @param isVideo - Tells whether a media id is a video (images need no stream).
 * @returns The first op of each distinct key, in drawing order.
 */
function videoOpsByKey(ops: readonly DrawOp[], isVideo: (mediaId: string) => boolean): MediaOp[] {
  const seen = new Map<string, MediaOp>();
  for (const op of ops) {
    if (op.kind === 'media' && isVideo(op.mediaId) && !seen.has(op.key)) {
      seen.set(op.key, op);
    }
  }
  return [...seen.values()];
}

/**
 * Finds, for each clip and video overlay, the first and last export frame that draws it, by
 * walking the frames with `buildScene` as the export does.
 *
 * @param project - The project.
 * @param frames - The number of frames exported.
 * @returns The spans, by key.
 */
export function streamSpans(project: Project, frames: number): Map<string, StreamSpan> {
  const videos = new Set(project.media.filter((m) => m.kind === 'video').map((m) => m.id));
  const spans = new Map<string, StreamSpan>();
  for (let index = 0; index < frames; index++) {
    for (const op of videoOpsByKey(buildScene(project, frameTime(index, FPS)), (id) =>
      videos.has(id),
    )) {
      const span = spans.get(op.key);
      if (span) {
        span.last = index;
      } else {
        spans.set(op.key, { key: op.key, mediaId: op.mediaId, first: index, last: index });
      }
    }
  }
  return spans;
}

/** One open decode stream and what it last gave. */
interface Stream {
  /** The canvases, one per frame that draws the key. */
  canvases: AsyncGenerator<WrappedCanvas | null, void, unknown>;
  /** The frame decoded for the current export frame, or `null` when there is none. */
  picture: CanvasImageSource | null;
}

/** What {@link writeVideo} draws with and writes to. */
export interface VideoJob {
  /** The project. */
  project: Project;
  /** The number of frames to export. */
  frames: number;
  /** The video track of each video media, by media id. */
  tracks: ReadonlyMap<string, InputVideoTrack>;
  /** The decoded image of each image media, by media id. */
  images: ReadonlyMap<string, ImageBitmap>;
  /** The 1080 by 1920 canvas the source captures. */
  canvas: ExportCanvas;
  /** The video source feeding the encoder. */
  source: CanvasSource;
  /**
   * Called before each frame: waits while paused, throws when cancelled.
   *
   * @returns `false` when the export has failed elsewhere and this should stop.
   */
  checkpoint: () => Promise<boolean>;
  /** Called with the fraction of frames done. */
  onFraction: (fraction: number) => void;
}

/**
 * Gives the timestamp to ask a video track for at a source time. A source time is a presentation
 * time in the file, as a `<video>` element plays it and as the sound is read, so it is used as it
 * is; a time before the track's first frame asks for that first frame, which a `<video>` element
 * shows there too (Mediabunny would otherwise give no frame).
 *
 * @param sourceTime - The time in the media, in seconds, from the scene.
 * @param firstTimestamp - The video track's first timestamp, in seconds.
 * @returns The timestamp to request.
 */
export function videoRequestTime(sourceTime: number, firstTimestamp: number): number {
  return Math.max(sourceTime, firstTimestamp);
}

/**
 * Opens the decode stream of a clip or an overlay: a `CanvasSink` over its media's track, which
 * applies the rotation and scales the longer side to at most 1920 pixels, fed with the source time
 * of each frame in its span that draws the key, kept no earlier than the track's first frame.
 *
 * @param job - The export.
 * @param span - The key's frames.
 * @returns The stream.
 */
async function openStream(job: VideoJob, span: StreamSpan): Promise<Stream> {
  const track = job.tracks.get(span.mediaId);
  if (!track) {
    throw new Error(`No video track for media ${span.mediaId}.`);
  }
  const [width, height, firstTimestamp] = await Promise.all([
    track.getDisplayWidth(),
    track.getDisplayHeight(),
    track.getFirstTimestamp(),
  ]);
  // Only the longer side is set, so the sink keeps the aspect ratio (setting both needs `fit`).
  const size =
    width >= height
      ? { width: Math.min(MAX_FRAME_SIDE, width) }
      : { height: Math.min(MAX_FRAME_SIDE, height) };
  const sink = new CanvasSink(track, { ...size, poolSize: 1 });
  const { project, tracks } = job;
  function* sourceTimes(): Generator<number> {
    for (let index = span.first; index <= span.last; index++) {
      const op = videoOpsByKey(buildScene(project, frameTime(index, FPS)), (id) =>
        tracks.has(id),
      ).find((candidate) => candidate.key === span.key);
      if (op) {
        yield videoRequestTime(op.sourceTime, firstTimestamp);
      }
    }
  }
  return { canvases: sink.canvasesAtTimestamps(sourceTimes()), picture: null };
}

/**
 * Pulls a stream's next frame.
 *
 * @param stream - The stream; its `picture` becomes the frame, or `null` when none came.
 */
async function pull(stream: Stream): Promise<void> {
  const result = await stream.canvases.next();
  stream.picture = result.done ? null : (result.value?.canvas ?? null);
}

/**
 * Draws and encodes every frame with `buildScene` and `drawScene`, as the preview paints it.
 * Each clip and video overlay has its own decode stream, opened at the first frame that draws it
 * and closed after the last, so each is decoded once, forwards, and only where it is used. Each
 * stream is pulled once per frame that draws it, never twice at once, and its canvas is drawn
 * before its next pull, since the sink reuses one canvas.
 *
 * @param job - What to draw and where to write it.
 */
export async function writeVideo(job: VideoJob): Promise<void> {
  const { project, frames, images, canvas, source } = job;
  const spans = streamSpans(project, frames);
  const streams = new Map<string, Stream>();
  const context = context2d(canvas);
  const provider: FrameProvider = {
    frame: (op) => images.get(op.mediaId) ?? streams.get(op.key)?.picture ?? null,
  };
  const close = async (key: string): Promise<void> => {
    const stream = streams.get(key);
    streams.delete(key);
    await stream?.canvases.return();
  };
  try {
    for (let index = 0; index < frames; index++) {
      if (!(await job.checkpoint())) {
        return;
      }
      const time = frameTime(index, FPS);
      const ops = buildScene(project, time);
      const keys = videoOpsByKey(ops, (id) => job.tracks.has(id)).map((op) => op.key);
      const pulls = await Promise.allSettled(
        keys.map(async (key) => {
          let stream = streams.get(key);
          if (!stream) {
            const span = spans.get(key);
            if (!span) {
              throw new Error(`No frames planned for ${key}.`);
            }
            stream = await openStream(job, span);
            streams.set(key, stream);
          }
          await pull(stream);
        }),
      );
      for (const result of pulls) {
        if (result.status === 'rejected') {
          throw result.reason;
        }
      }
      drawScene(context, ops, provider);
      for (const key of keys) {
        if (spans.get(key)?.last === index) {
          await close(key);
        }
      }
      await source.add(time, 1 / FPS);
      job.onFraction((index + 1) / frames);
    }
  } finally {
    // On success every stream is already closed; on failure or cancel, close the rest.
    await Promise.allSettled([...streams.keys()].map(close));
  }
}
