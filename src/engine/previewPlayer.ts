import type { MediaAccess } from '../platform/storage';
import { recordError } from '../platform/errorLog';
import { CANVAS } from '../project/layout';
import type { Project } from '../project/schema';
import { EPSILON, totalDuration } from '../project/timeline';
import { drawScene, type FrameProvider } from './paint';
import type { PreviewAudio } from './previewAudio';
import {
  baseKey,
  clipWaiting,
  isBaseKey,
  type PlaybackTarget,
  playbackTargets,
  seekTime,
  SYNC_TOLERANCE_SECONDS,
} from './previewSync';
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
  /**
   * Whether the clock holds: the current clip's video is seeking or buffering, or the mixed sound
   * is starting.
   */
  waiting: boolean;
}

/**
 * Plays a project on a canvas: keeps one `<video>` per playback target in step with a preview
 * clock and paints the scene each animation frame. With a preview audio, the sound is the mix
 * and the clock follows it; without one, the current clip's `<video>` is heard.
 */
export interface PreviewPlayer {
  /**
   * Sets the canvas to paint on. The scene is scaled from 1080 by 1920 to the canvas's size.
   * The player does not size the canvas, and a paused, settled player does not repaint on its
   * own: after resizing or replacing the canvas, call `attach` again (or
   * `seek(getSnapshot().time)`).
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
   * Sets how each media file is read for the sound, keyed by media id. Without a preview audio
   * this does nothing.
   *
   * @param access - The access of every media that can be read.
   */
  setAccess(access: ReadonlyMap<string, MediaAccess>): void;
  /**
   * Plays from the playhead, or from the start when it is at the end. Call it inside the tap
   * that asks for playback: the mixed sound, or without one the current clip's video, starts at
   * once, inside that tap. With mixed sound the preview waits, its playhead still, until the
   * sound has started (or could not), and only then runs the videos, all muted.
   *
   * @returns A promise that settles once the sound and the clip's video have started, or once
   * the player has paused or could not start; it never rejects. Called while already playing, it
   * starts nothing and settles once the sound still starting (if any) and the clip's video have.
   */
  play(): Promise<void>;
  /** Pauses, keeping the playhead. */
  pause(): void;
  /**
   * Moves the playhead. While playing, the sound starts again from the new time.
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
  /**
   * Calls a listener when a media's `<video>` fails to load or decode (its `error` event). The
   * video is then painted as missing and the clock runs on. Giving that media a new source object
   * in `setSources`, even with the same URL, loads it again.
   *
   * @param listener - Called with the media id and why, as a sentence.
   * @returns A function that removes the listener.
   */
  onSourceError(listener: (mediaId: string, message: string) => void): () => void;
  /**
   * Calls a listener when the preview's sound has a problem a person should know of: each
   * problem the preview audio tells (see `PreviewAudio.onError`), and, with mixed sound, the
   * device refusing to start the current clip after the tap ("This device did not let the video
   * start. Press Play again."), when the player pauses. Each problem is told once.
   *
   * @param listener - Called with the problem, as a sentence.
   * @returns A function that removes the listener.
   */
  onSoundError(listener: (message: string) => void): () => void;
  /**
   * Stops playback and the sound and releases every `<video>`, the animation frame, the listeners
   * (its own on the preview audio too) and the player's own `visibilitychange` listener (it pauses
   * while the page is hidden). The preview audio is the caller's to dispose.
   */
  dispose(): void;
}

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
  /** Whether the browser refused to play it for a reason other than the autoplay policy. */
  broken: boolean;
  /** Stops listening to the element's `error` event. */
  unlisten: () => void;
}

/** What each `MediaError` code means, as a sentence. */
const MEDIA_ERROR_TEXT: Readonly<Record<number, string>> = {
  1: 'Loading the file was stopped.',
  2: 'The file could not be read.',
  3: 'The video could not be decoded.',
  4: 'The file could not be opened, or this device cannot play its format.',
};

/**
 * Says why a video failed, from its element's error.
 *
 * @param error - The element's error, or `null`.
 * @returns A sentence, followed by the browser's own detail in brackets when it gives one.
 */
function describeMediaError(error: MediaError | null): string {
  const text = (error && MEDIA_ERROR_TEXT[error.code]) ?? 'The video failed to load.';
  const detail = error?.message.trim() ?? '';
  return detail === '' ? text : `${text} (${detail})`;
}

/**
 * Tells whether a video has failed to load, decode or play; it is then painted as missing.
 *
 * @param stream - The stream, or `undefined` when there is none.
 * @returns `true` when its element has an error or refused to play.
 */
function failed(stream: Stream | undefined): boolean {
  return stream !== undefined && (stream.broken || stream.video.error !== null);
}

/**
 * Makes a preview player. It paints nothing until it has a canvas and a project.
 *
 * @param options - `audio`: the preview's mixed sound. With it every `<video>` stays muted; from
 *   Play (or a seek while playing) until the sound's `start` settles, the preview waits (clock
 *   still, elements paused, `waiting` true); then, while playing and not waiting, the clock is the
 *   time the sound tells, never moving back (the wall clock while it tells none). Once the sound
 *   has started, it is held (`hold`) while the current clip's video cannot play on, and released
 *   when it can; a sound still starting is never held. Without it (no Web Audio or no
 *   `AudioDecoder`), the current clip's `<video>` is heard and the clock is the wall clock, as in
 *   Milestone 1.
 * @returns The player.
 */
export function createPreviewPlayer(options: { audio?: PreviewAudio | null } = {}): PreviewPlayer {
  const audio = options.audio ?? null;
  /** Whether the sound is held because the picture waits. */
  let audioHeld = false;
  /**
   * The sound start the preview waits for, as a token holding the promise `startSound` gave;
   * `null` when it waits for none.
   */
  let soundStart: { started: Promise<void> } | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let project: Project | null = null;
  let sources: ReadonlyMap<string, PreviewSource> = new Map();
  const streams = new Map<string, Stream>();
  const listeners = new Set<() => void>();
  const sourceErrorListeners = new Set<(mediaId: string, message: string) => void>();
  const soundErrorListeners = new Set<(message: string) => void>();
  let time = 0;
  let playing = false;
  let waiting = false;
  let snapshot: PreviewSnapshot = { time: 0, duration: 0, playing: false, waiting: false };
  let frameRequest: number | null = null;
  let lastNow = 0;
  let disposed = false;

  const duration = (): number => (project ? totalDuration(project.segments) : 0);

  /**
   * Tells the sound-error listeners of a problem.
   *
   * @param message - The problem, as a sentence.
   */
  function tellSoundError(message: string): void {
    for (const listener of [...soundErrorListeners]) {
      listener(message);
    }
  }
  const stopListeningToAudio = audio?.onError(tellSoundError) ?? null;

  /**
   * Tells whether a target's own element is heard: only without mixed sound.
   *
   * @param target - The target.
   * @returns `true` for the current clip when there is no preview audio.
   */
  const heard = (target: PlaybackTarget): boolean => audio === null && target.audible;

  /** Stops the mixed sound, if any, and ends any wait for it to start. */
  function stopSound(): void {
    audio?.stop();
    audioHeld = false;
    soundStart = null;
  }

  /**
   * Starts the mixed sound at the playhead, now (inside the caller's tap), and makes the preview
   * wait until it has started or could not. A start that settles after a pause, a seek or another
   * start changes nothing.
   *
   * @param sound - The preview audio.
   * @returns A promise settled once the wait is over or was cancelled; it never rejects.
   */
  function startSound(sound: PreviewAudio): Promise<void> {
    const token = { started: Promise.resolve() };
    soundStart = token;
    token.started = sound.start(time).then(() => {
      if (soundStart !== token || disposed) {
        return;
      }
      soundStart = null;
      // The wall clock, if the sound tells no time, runs from now.
      lastNow = performance.now();
      refresh();
    });
    return token.started;
  }

  const frames: FrameProvider = {
    frame(op) {
      const source = sources.get(op.mediaId);
      if (!source) {
        return null;
      }
      if (source.kind === 'image') {
        return source.image;
      }
      const stream = streams.get(op.role === 'base' ? baseKey(op.mediaId) : op.key);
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
    stream.unlisten();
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
    const onError = (): void => {
      if (disposed || streams.get(key) !== stream) {
        return;
      }
      const message = describeMediaError(video.error);
      for (const listener of [...sourceErrorListeners]) {
        listener(mediaId, message);
      }
      refresh();
    };
    const stream: Stream = {
      video,
      mediaId,
      url,
      seekTarget: null,
      started: null,
      broken: false,
      unlisten: () => {
        video.removeEventListener('error', onError);
      },
    };
    video.addEventListener('error', onError);
    document.body.append(video);
    streams.set(key, stream);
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
   * Starts a video playing. If the autoplay policy refuses the current clip (audible, or with mixed
   * sound started after the tap), the player pauses rather than running on without its picture;
   * with mixed sound it also records that the device refused. Any other refusal, such as a file
   * that failed to load, or a refused overlay, marks the video as missing: it is painted as a
   * placeholder and the clock runs on. A start cut short by a pause or a release is ignored.
   *
   * @param target - The playback target.
   * @param stream - The stream.
   */
  function start(target: PlaybackTarget, stream: Stream): void {
    stream.started = stream.video.play().catch((error: unknown) => {
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'AbortError' || disposed || streams.get(target.key) !== stream) {
        return;
      }
      // `audible` marks the current clip, whether or not its own element is heard.
      if (name === 'NotAllowedError' && target.audible && stream.video.error === null) {
        if (playing) {
          pause();
          if (audio) {
            const message = 'This device did not let the video start. Press Play again.';
            recordError(message);
            tellSoundError(message);
          }
        }
        return;
      }
      stream.broken = true;
      refresh();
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
    video.muted = !heard(target);
    // While the preview waits for its sound to start, the elements stand still.
    const run = active && playing && soundStart === null;
    const tolerance = run ? SYNC_TOLERANCE_SECONDS : SEEK_PRECISION;
    const to = seekTime(video, target.sourceTime, stream.seekTarget, tolerance);
    if (to !== null) {
      video.currentTime = to;
      stream.seekTarget = to;
    }
    if (run) {
      // An ended video would restart from 0; it holds its last frame instead.
      if (video.paused && !video.ended) {
        start(target, stream);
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
    return stream !== undefined && !failed(stream) && clipWaiting(stream.video, false);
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
        const heardTime = audio?.position() ?? null;
        // The sound's time, never moving back: if it is behind, the picture holds until it is not.
        time =
          heardTime === null
            ? time + Math.min(Math.max(0, (now - lastNow) / 1000), MAX_STEP_SECONDS)
            : Math.max(time, heardTime);
      }
      lastNow = now;
    }
    if (playing && time >= total - EPSILON) {
      time = total;
      playing = false;
      stopSound();
    }
    const { active, upcoming } = playbackTargets(project, time);
    reconcile([...active, ...upcoming]);
    for (const target of active) {
      sync(target, true);
    }
    for (const target of upcoming) {
      sync(target, false);
    }
    const clipKey = active.find((t) => isBaseKey(t.key))?.key;
    const base = clipKey === undefined ? undefined : streams.get(clipKey);
    // Until the sound has started, the elements stand still: the clip is judged as paused.
    const running = playing && soundStart === null;
    const clipWaits = base !== undefined && !failed(base) && clipWaiting(base.video, running);
    waiting = soundStart !== null || clipWaits;
    // The sound holds while the picture waits for its clip; a sound still starting is not held.
    if (audio && running && clipWaits !== audioHeld) {
      audioHeld = clipWaits;
      if (clipWaits) {
        audio.hold();
      } else {
        audio.release();
      }
    }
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
    stopSound();
    for (const stream of streams.values()) {
      stream.video.pause();
    }
    refresh();
  }

  /** Pauses when the app or window is hidden, so no sound runs on unseen; it does not resume. */
  function onVisibilityChange(): void {
    if (document.visibilityState === 'hidden' && playing) {
      pause();
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange);

  return {
    attach(next) {
      canvas = next;
      ctx = next.getContext('2d');
      refresh();
    },
    setProject(next) {
      project = next;
      audio?.setProject(next);
      time = Math.min(time, duration());
      refresh();
    },
    setSources(next) {
      // A video that failed is loaded again when its media is given a new source.
      for (const [key, stream] of [...streams]) {
        if (failed(stream) && next.get(stream.mediaId) !== sources.get(stream.mediaId)) {
          release(key);
        }
      }
      sources = next;
      refresh();
    },
    setAccess(next) {
      audio?.setAccess(next);
    },
    play() {
      if (disposed || !project) {
        return Promise.resolve();
      }
      if (time >= duration() - EPSILON) {
        time = 0;
      }
      const startedClip = (): Promise<void> => {
        if (!project || !playing) {
          return Promise.resolve();
        }
        const clipKey = playbackTargets(project, time).active.find((t) => isBaseKey(t.key))?.key;
        const base = clipKey === undefined ? undefined : streams.get(clipKey);
        return base?.started ?? Promise.resolve();
      };
      // The sound starts now, inside the caller's tap; a player already playing keeps its own,
      // and the promise waits for it if it is still starting.
      let sound: Promise<void> | null = null;
      if (audio && !playing) {
        sound = startSound(audio);
      } else if (playing) {
        sound = soundStart?.started ?? null;
      }
      playing = true;
      lastNow = performance.now();
      // Runs `sync`, which calls the current clip's `play()` now, inside the caller's tap, or
      // once the sound has started (every element is then muted, so no tap is needed).
      refresh();
      return sound ? sound.then(startedClip) : startedClip();
    },
    pause,
    seek(to) {
      time = Math.min(Math.max(to, 0), duration());
      if (audio && playing) {
        stopSound();
        void startSound(audio);
      }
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
    onSourceError(listener) {
      sourceErrorListeners.add(listener);
      return () => {
        sourceErrorListeners.delete(listener);
      };
    },
    onSoundError(listener) {
      soundErrorListeners.add(listener);
      return () => {
        soundErrorListeners.delete(listener);
      };
    },
    dispose() {
      disposed = true;
      playing = false;
      stopSound();
      if (frameRequest !== null) {
        cancelAnimationFrame(frameRequest);
        frameRequest = null;
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
      for (const key of [...streams.keys()]) {
        release(key);
      }
      listeners.clear();
      sourceErrorListeners.clear();
      soundErrorListeners.clear();
      stopListeningToAudio?.();
      canvas = null;
      ctx = null;
      project = null;
    },
  };
}
