import { CANVAS } from '../project/layout';
import type { Project } from '../project/schema';
import { EPSILON, totalDuration } from '../project/timeline';
import { drawScene, type FrameProvider } from './paint';
import { type PlaybackTarget, playbackTargets, SYNC_TOLERANCE_SECONDS } from './previewSync';
import { buildScene } from './scene';

/** Where the preview gets a media's picture: a video by URL, or an image already loaded. */
export type PreviewSource =
  { kind: 'video'; url: string } | { kind: 'image'; image: CanvasImageSource };

/** The preview's state, as the interface shows it. */
export interface PreviewSnapshot {
  /** The playhead, in seconds. */
  time: number;
  /** The length of the timeline, in seconds. */
  duration: number;
  /** Whether the preview is playing. */
  playing: boolean;
  /** Whether the current clip's video is seeking or buffering, so the clock holds. */
  waiting: boolean;
}

/**
 * Plays a project on a canvas: keeps one `<video>` per playback target in step with a preview
 * clock and paints the scene each animation frame.
 */
export interface PreviewPlayer {
  /**
   * Sets the canvas to paint on. The scene is scaled from 1080 by 1920 to the canvas's size.
   *
   * @param canvas - The canvas.
   */
  attach(canvas: HTMLCanvasElement): void;
  /**
   * Shows a project, or a new version of it after an edit. The playhead stays, within the new length.
   *
   * @param project - The project.
   */
  setProject(project: Project): void;
  /**
   * Sets where each media's picture comes from, keyed by media id; a missing media has no entry
   * and is painted as a placeholder.
   *
   * @param sources - The sources.
   */
  setSources(sources: ReadonlyMap<string, PreviewSource>): void;
  /**
   * Plays from the playhead, or from the start when it is at the end. Call it inside the tap
   * that asks for playback: the current clip's video starts at once, inside that tap.
   *
   * @returns A promise that settles once the clip's video has started, or once the player has
   * paused because it could not start; it never rejects.
   */
  play(): Promise<void>;
  /** Pauses, keeping the playhead. */
  pause(): void;
  /**
   * Moves the playhead.
   *
   * @param time - The new time, in seconds; kept between 0 and the end.
   */
  seek(time: number): void;
  /**
   * Returns the current state. The object stays the same until something in it changes.
   *
   * @returns The state.
   */
  getSnapshot(): PreviewSnapshot;
  /**
   * Calls a listener whenever the state changes, as React's `useSyncExternalStore` expects.
   *
   * @param listener - The listener.
   * @returns A function that removes the listener.
   */
  subscribe(listener: () => void): () => void;
  /** Stops playback and releases every `<video>`, the animation frame and the listeners. */
  dispose(): void;
}

/** `HTMLMediaElement.HAVE_CURRENT_DATA`: the frame at the current time can be drawn. */
const HAVE_CURRENT_DATA = 2;

/** `HTMLMediaElement.HAVE_FUTURE_DATA`: playback can go on from the current time. */
const HAVE_FUTURE_DATA = 3;

/** How close, in seconds, a paused video must be to its target to count as there. */
const SEEK_PRECISION = 0.001;

/** The most the clock advances in one animation frame, in seconds, as after the app was hidden. */
const MAX_STEP_SECONDS = 0.25;

/** Keeps the elements in the document, where every web view loads them, but out of sight. */
const HIDDEN_STYLE =
  'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';

/** One `<video>` for a playback target key. */
interface Stream {
  /** The element. */
  video: HTMLVideoElement;
  /** The media it plays. */
  mediaId: string;
  /** The URL it was loaded from. */
  url: string;
  /** The last time it was sought to, or `null` before any seek. */
  seekTarget: number | null;
  /** The last `play()` call, settled once the video has started or failed to. */
  started: Promise<void> | null;
}

/**
 * Tells whether a video has failed to load or decode.
 *
 * @param stream - The stream, or `undefined` when there is none.
 * @returns `true` when its element has an error.
 */
function failed(stream: Stream | undefined): boolean {
  return stream?.video.error != null;
}

/**
 * Makes a preview player. It paints nothing until it has a canvas and a project.
 *
 * @returns The player.
 */
export function createPreviewPlayer(): PreviewPlayer {
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let project: Project | null = null;
  let sources: ReadonlyMap<string, PreviewSource> = new Map();
  const streams = new Map<string, Stream>();
  const listeners = new Set<() => void>();
  let time = 0;
  let playing = false;
  let waiting = false;
  let snapshot: PreviewSnapshot = { time: 0, duration: 0, playing: false, waiting: false };
  let frameRequest: number | null = null;
  let lastNow = 0;
  let disposed = false;

  const duration = (): number => (project ? totalDuration(project.segments) : 0);

  const frames: FrameProvider = {
    frame(op) {
      const source = sources.get(op.mediaId);
      if (!source) {
        return null;
      }
      if (source.kind === 'image') {
        return source.image;
      }
      const stream = streams.get(op.role === 'base' ? `base:${op.mediaId}` : op.key);
      return !stream || failed(stream) ? null : stream.video;
    },
  };

  /** Tells the listeners when the state has changed. */
  function publish(): void {
    const next = { time, duration: duration(), playing, waiting };
    if (
      next.time === snapshot.time &&
      next.duration === snapshot.duration &&
      next.playing === snapshot.playing &&
      next.waiting === snapshot.waiting
    ) {
      return;
    }
    snapshot = next;
    for (const listener of [...listeners]) {
      listener();
    }
  }

  /**
   * Returns the URL of a media that is a video source.
   *
   * @param mediaId - The media.
   * @returns The URL, or `null` for a missing media or an image.
   */
  function videoUrl(mediaId: string): string | null {
    const source = sources.get(mediaId);
    return source?.kind === 'video' ? source.url : null;
  }

  /**
   * Unloads and removes the element for a key.
   *
   * @param key - The playback target key.
   */
  function release(key: string): void {
    const stream = streams.get(key);
    if (!stream) {
      return;
    }
    streams.delete(key);
    stream.video.pause();
    stream.video.removeAttribute('src');
    stream.video.load();
    stream.video.remove();
  }

  /**
   * Makes the element for a key and starts loading it.
   *
   * @param key - The playback target key.
   * @param mediaId - The media.
   * @param url - Its URL.
   */
  function create(key: string, mediaId: string, url: string): void {
    const video = document.createElement('video');
    video.playsInline = true;
    video.preload = 'auto';
    video.muted = true;
    video.style.cssText = HIDDEN_STYLE;
    video.src = url;
    document.body.append(video);
    streams.set(key, { video, mediaId, url, seekTarget: null, started: null });
  }

  /**
   * Makes the elements the targets need and releases those nothing needs.
   *
   * @param targets - The active and upcoming targets.
   */
  function reconcile(targets: readonly PlaybackTarget[]): void {
    const wanted = new Map(targets.map((t) => [t.key, t]));
    for (const [key, stream] of streams) {
      // Released when nothing needs it, or when its media's source changed.
      if (wanted.get(key)?.mediaId !== stream.mediaId || videoUrl(stream.mediaId) !== stream.url) {
        release(key);
      }
    }
    for (const [key, target] of wanted) {
      const url = videoUrl(target.mediaId);
      if (url !== null && !streams.has(key)) {
        create(key, target.mediaId, url);
      }
    }
  }

  /**
   * Starts a video playing. A start the browser refuses pauses the player, rather than running
   * on without that picture or sound; a start cut short by a pause or a release is ignored.
   *
   * @param key - The playback target key.
   * @param stream - The stream.
   */
  function start(key: string, stream: Stream): void {
    stream.started = stream.video.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      if (playing && streams.get(key) === stream) {
        pause();
      }
    });
  }

  /**
   * Brings one element in step with its target: seeks it when it has drifted too far, or at all
   * when it should stand still, and plays or pauses it.
   *
   * @param target - The target.
   * @param active - Whether the target is showing now, rather than upcoming.
   */
  function sync(target: PlaybackTarget, active: boolean): void {
    const stream = streams.get(target.key);
    if (!stream || failed(stream)) {
      return;
    }
    const { video } = stream;
    video.muted = !target.audible;
    const run = active && playing;
    const tolerance = run ? SYNC_TOLERANCE_SECONDS : SEEK_PRECISION;
    const alreadyGoing =
      video.seeking &&
      stream.seekTarget !== null &&
      Math.abs(stream.seekTarget - target.sourceTime) <= tolerance;
    if (Math.abs(video.currentTime - target.sourceTime) > tolerance && !alreadyGoing) {
      video.currentTime = target.sourceTime;
      stream.seekTarget = target.sourceTime;
    }
    if (run) {
      // An ended video would restart from 0; it holds its last frame instead.
      if (video.paused && !video.ended) {
        start(target.key, stream);
      }
    } else if (!video.paused) {
      video.pause();
    }
  }

  /**
   * Tells whether a stream still has to show the frame at its target.
   *
   * @param stream - The stream, or `undefined` for a missing media.
   * @returns `true` while it is seeking or has no current frame.
   */
  function unsettled(stream: Stream | undefined): boolean {
    return (
      stream !== undefined &&
      !failed(stream) &&
      (stream.video.seeking || stream.video.readyState < HAVE_CURRENT_DATA)
    );
  }

  /** Paints the scene at the playhead. */
  function paint(): void {
    if (!canvas || !ctx || !project) {
      return;
    }
    ctx.setTransform(canvas.width / CANVAS.width, 0, 0, canvas.height / CANVAS.height, 0, 0);
    drawScene(ctx, buildScene(project, time), frames);
  }

  /**
   * Advances the clock, brings the elements in step, paints and tells the listeners.
   *
   * @param advance - Whether the clock may advance: on animation frames, not on direct calls.
   * @returns Whether another animation frame is needed.
   */
  function update(advance: boolean): boolean {
    if (!project) {
      return false;
    }
    const total = duration();
    if (advance) {
      const now = performance.now();
      if (playing && !waiting) {
        time += Math.min(Math.max(0, (now - lastNow) / 1000), MAX_STEP_SECONDS);
      }
      lastNow = now;
    }
    if (playing && time >= total - EPSILON) {
      time = total;
      playing = false;
    }
    const { active, upcoming } = playbackTargets(project, time);
    reconcile([...active, ...upcoming]);
    for (const target of active) {
      sync(target, true);
    }
    for (const target of upcoming) {
      sync(target, false);
    }
    const baseKey = active.find((t) => t.key.startsWith('base:'))?.key;
    const base = baseKey === undefined ? undefined : streams.get(baseKey);
    waiting =
      base !== undefined &&
      !failed(base) &&
      (base.video.seeking || (base.video.readyState < HAVE_FUTURE_DATA && !base.video.ended));
    if (!unsettled(base)) {
      paint();
    }
    publish();
    return playing || waiting || active.some((t) => unsettled(streams.get(t.key)));
  }

  /** Runs one animation frame, and asks for the next while it is needed. */
  function onFrame(): void {
    frameRequest = null;
    if (!disposed && update(true)) {
      schedule();
    }
  }

  /** Asks for an animation frame, unless one is pending. */
  function schedule(): void {
    if (frameRequest === null && !disposed) {
      frameRequest = requestAnimationFrame(onFrame);
    }
  }

  /** Brings everything in step now, and keeps animation frames coming while they are needed. */
  function refresh(): void {
    if (!disposed && update(false)) {
      schedule();
    }
  }

  /** Pauses the player and every element. */
  function pause(): void {
    if (disposed) {
      return;
    }
    playing = false;
    for (const stream of streams.values()) {
      stream.video.pause();
    }
    refresh();
  }

  return {
    attach(next) {
      canvas = next;
      ctx = next.getContext('2d');
      refresh();
    },
    setProject(next) {
      project = next;
      time = Math.min(time, duration());
      refresh();
    },
    setSources(next) {
      sources = next;
      refresh();
    },
    play() {
      if (disposed || !project) {
        return Promise.resolve();
      }
      if (time >= duration() - EPSILON) {
        time = 0;
      }
      playing = true;
      lastNow = performance.now();
      // Runs `sync`, which calls the current clip's `play()` now, inside the caller's tap.
      refresh();
      const baseKey = playbackTargets(project, time).active.find((t) =>
        t.key.startsWith('base:'),
      )?.key;
      const base = baseKey === undefined ? undefined : streams.get(baseKey);
      return base?.started ?? Promise.resolve();
    },
    pause,
    seek(to) {
      time = Math.min(Math.max(to, 0), duration());
      refresh();
    },
    getSnapshot() {
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      disposed = true;
      playing = false;
      if (frameRequest !== null) {
        cancelAnimationFrame(frameRequest);
        frameRequest = null;
      }
      for (const key of [...streams.keys()]) {
        release(key);
      }
      listeners.clear();
      canvas = null;
      ctx = null;
      project = null;
    },
  };
}
