import { afterEach, describe, expect, it, type Mock, vi } from 'vitest';
import { displaySize } from '../project/geometry';
import { ABOVE_HEAD_SLOT } from '../project/layout';
import { defaultReframe } from '../project/reframe';
import { MIX_DEFAULTS, type MediaEntry, type Project } from '../project/schema';
import { getErrors } from '../platform/errorLog';
import { defined } from '../project/testHelpers';
import type { PreviewAudio } from './previewAudio';
import { createPreviewPlayer, type PreviewPlayer, type PreviewSource } from './previewPlayer';

type Rgb = readonly [number, number, number];

/**
 * Describes a fixture video as a media entry.
 *
 * @param name - The fixture's file name, which is also its media id.
 * @param durationSeconds - Its length.
 * @param rotation - Its rotation metadata.
 * @returns The entry; every fixture video is coded 320 by 180.
 */
function fixture(name: string, durationSeconds: number, rotation: 0 | 90 = 0): MediaEntry {
  return {
    id: name,
    kind: 'video',
    name,
    durationSeconds,
    codedSize: { width: 320, height: 180 },
    rotation,
    hasAudio: name === 'long.mp4',
    storage: { kind: 'stored', file: name },
  };
}

/**
 * Makes a project of clips in series, each with its media's default reframe.
 *
 * @param clips - The clips: a media entry and its source range.
 * @returns The project.
 */
function projectOf(clips: { media: MediaEntry; start: number; end: number }[]): Project {
  const media = [...new Map(clips.map((c) => [c.media.id, c.media])).values()];
  return {
    version: 2,
    id: 'p',
    name: 'Player',
    createdAt: 0,
    updatedAt: 0,
    canvas: { width: 1080, height: 1920, fps: 30 },
    media,
    segments: clips.map((c, i) => ({
      id: `s${String(i + 1)}`,
      mediaId: c.media.id,
      sourceStart: c.start,
      sourceEnd: c.end,
      reframe: defaultReframe(displaySize(c.media.codedSize, c.media.rotation)),
    })),
    overlays: [],
    texts: [],
    music: [],
    mix: { ...MIX_DEFAULTS },
  };
}

/**
 * Serves each of a project's media from the asset simulator.
 *
 * @param project - The project.
 * @returns The sources, by media id.
 */
function sourcesOf(project: Project): Map<string, PreviewSource> {
  return new Map(
    project.media.map((m) => [m.id, { kind: 'video', url: `/asset-sim/${m.name}` } as const]),
  );
}

let player: PreviewPlayer | null = null;
let canvas: HTMLCanvasElement | null = null;

/**
 * Makes a player on a 1080 by 1920 canvas, showing a project with its media served.
 *
 * @param project - The project.
 * @returns The player.
 */
function playerFor(project: Project, audio: PreviewAudio | null = null): PreviewPlayer {
  canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  document.body.append(canvas);
  player = createPreviewPlayer({ audio });
  player.attach(canvas);
  player.setProject(project);
  player.setSources(sourcesOf(project));
  return player;
}

afterEach(() => {
  player?.dispose();
  player = null;
  canvas?.remove();
  canvas = null;
  // dispose() releases every element the player made.
  expect(document.querySelectorAll('video')).toHaveLength(0);
});

/**
 * Waits until a condition holds, checking every few milliseconds.
 *
 * @param condition - The condition.
 * @param what - What is awaited, for the failure message.
 * @param timeoutMs - How long to wait before failing.
 */
async function waitUntil(condition: () => boolean, what: string, timeoutMs = 15_000) {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) {
      throw new Error(`Timed out after ${String(timeoutMs)} ms waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Waits a fixed time.
 *
 * @param ms - The time, in milliseconds.
 */
async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Reads one pixel of the canvas.
 *
 * @param x - The column.
 * @param y - The row.
 * @returns Its red, green and blue.
 */
function pixel(x: number, y: number): Rgb {
  const ctx = defined(defined(canvas).getContext('2d'));
  const [r = 0, g = 0, b = 0] = ctx.getImageData(x, y, 1, 1).data;
  return [r, g, b];
}

const isRed = ([r, g, b]: Rgb): boolean => r > 180 && g < 90 && b < 90;
const isGreen = ([r, g, b]: Rgb): boolean => g > 180 && r < 90 && b < 90;
const isBlue = ([r, g, b]: Rgb): boolean => b > 180 && r < 90 && g < 90;
const isPlaceholder = (rgb: Rgb): boolean =>
  [0x2a, 0x2a, 0x2e].every((want, i) => Math.abs((rgb[i] ?? 0) - want) <= 6);

const BANDS = fixture('bands.mp4', 1);
const LONG = fixture('long.mp4', 30);

describe('the preview player', () => {
  it('paints after a seek', async () => {
    const p = playerFor(projectOf([{ media: BANDS, start: 0, end: 1 }]));
    p.seek(0.5);
    expect(p.getSnapshot().time).toBe(0.5);
    await waitUntil(() => !p.getSnapshot().waiting, 'the seek');
    expect(isGreen(pixel(540, 960))).toBe(true);
  });

  it('plays and stops', async () => {
    const p = playerFor(projectOf([{ media: BANDS, start: 0, end: 1 }]));
    p.seek(0);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    let notified = 0;
    const unsubscribe = p.subscribe(() => {
      notified += 1;
    });

    const started = p.play();
    await sleep(500);
    await started;
    const playing = p.getSnapshot();
    expect(playing.playing).toBe(true);
    expect(playing.time).toBeGreaterThan(0.3);
    expect(playing.time).toBeLessThan(0.7);
    expect(notified).toBeGreaterThan(0);

    p.pause();
    const paused = p.getSnapshot();
    expect(paused.playing).toBe(false);
    await sleep(200);
    expect(p.getSnapshot().time).toBe(paused.time);
    unsubscribe();
  });

  it('crosses a cut within one file', async () => {
    const p = playerFor(
      projectOf([
        { media: LONG, start: 1, end: 2 },
        { media: LONG, start: 22, end: 23 },
      ]),
    );
    p.seek(0.9);
    await waitUntil(() => !p.getSnapshot().waiting, 'the seek');
    expect(isRed(pixel(540, 960))).toBe(true);
    await p.play();
    await waitUntil(() => p.getSnapshot().time >= 1.2, 'the time to pass 1.2 s');
    expect(isBlue(pixel(540, 960))).toBe(true);
  });

  it('pauses at the end, and plays again from the start', async () => {
    const p = playerFor(
      projectOf([
        { media: LONG, start: 1, end: 2 },
        { media: LONG, start: 22, end: 23 },
      ]),
    );
    p.seek(1.6);
    await waitUntil(() => !p.getSnapshot().waiting, 'the seek');
    await p.play();
    await waitUntil(() => !p.getSnapshot().playing, 'the end');
    expect(p.getSnapshot()).toMatchObject({ playing: false, time: 2, duration: 2 });

    await p.play();
    expect(p.getSnapshot().playing).toBe(true);
    expect(p.getSnapshot().time).toBeLessThan(0.5);
    p.pause();
  });

  it('crosses to another file', async () => {
    const p = playerFor(
      projectOf([
        { media: LONG, start: 1, end: 2 },
        { media: BANDS, start: 0, end: 1 },
      ]),
    );
    p.seek(0.9);
    await waitUntil(() => !p.getSnapshot().waiting, 'the seek');
    await p.play();
    await waitUntil(() => p.getSnapshot().time >= 1.2, 'the time to pass 1.2 s', 2_000);
    expect(isGreen(pixel(540, 960))).toBe(true);
  });

  it('shows a portrait video upright', async () => {
    const p = playerFor(projectOf([{ media: fixture('rotated.mp4', 1, 90), start: 0, end: 1 }]));
    p.seek(0.5);
    await waitUntil(() => !p.getSnapshot().waiting, 'the seek');
    expect(isRed(pixel(540, 200))).toBe(true);
    expect(isBlue(pixel(540, 1700))).toBe(true);
  });

  it('paints a placeholder for a missing source', async () => {
    const p = playerFor(projectOf([{ media: BANDS, start: 0, end: 1 }]));
    p.setSources(new Map());
    p.seek(0.5);
    // The centred label "Missing media" covers (540, 960); the colour is read just above it.
    await waitUntil(() => isPlaceholder(pixel(540, 900)), 'the placeholder');
    expect(p.getSnapshot().waiting).toBe(false);
    await expect(p.play()).resolves.toBeUndefined();
    p.pause();
  });

  it('keeps playing past an overlay whose file fails to load', async () => {
    const project = projectOf([{ media: LONG, start: 1, end: 3 }]);
    // Served from /asset-sim/gone.mp4, which answers 404.
    const gone = fixture('gone.mp4', 5);
    project.media.push(gone);
    project.overlays.push({
      id: 'o1',
      mediaId: gone.id,
      layer: 0,
      start: 0,
      end: 2,
      sourceStart: 0,
      crop: { x: 0, y: 0, width: 1, height: 1 },
      frame: { ...ABOVE_HEAD_SLOT },
      credit: '',
      muted: true,
    });
    const p = playerFor(project);
    // At once, so the overlay's play() is refused before its load has failed.
    const started = p.play();
    await waitUntil(() => p.getSnapshot().time >= 0.6, 'the time to pass 0.6 s', 5_000);
    expect(p.getSnapshot().playing).toBe(true);
    await started;
    // The overlay is shown as missing; its label is centred lower in the slot.
    expect(isPlaceholder(pixel(540, 200))).toBe(true);
  });

  it('tells which source failed to load, and loads it again when it is given again', async () => {
    // Served from /asset-sim/gone.mp4, which answers 404.
    const p = playerFor(projectOf([{ media: fixture('gone.mp4', 5), start: 0, end: 2 }]));
    const errors: [string, string][] = [];
    const stop = p.onSourceError((mediaId, message) => {
      errors.push([mediaId, message]);
    });
    await expect(p.play()).resolves.toBeUndefined();
    await waitUntil(() => errors.length > 0, 'the source error', 5_000);
    const [mediaId, message] = defined(errors[0]);
    expect(mediaId).toBe('gone.mp4');
    expect(message).not.toBe('');
    p.pause();

    // The same URL in a new source, as the editor gives after "Reload": the video is tried again.
    p.setSources(new Map([['gone.mp4', { kind: 'video', url: '/asset-sim/gone.mp4' }]]));
    p.seek(0.5);
    await waitUntil(() => errors.length > 1, 'the second source error', 5_000);
    stop();
  });

  it('pauses when the page is hidden, and stops listening once disposed', async () => {
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    try {
      const p = playerFor(projectOf([{ media: LONG, start: 1, end: 3 }]));
      const handler = added.mock.calls.find(([type]) => type === 'visibilitychange')?.[1];
      p.seek(0);
      await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
      await p.play();
      await waitUntil(() => p.getSnapshot().time >= 0.2, 'the time to pass 0.2 s');

      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(p.getSnapshot().playing).toBe(false);
      const videos = [...document.querySelectorAll('video')];
      expect(videos.length).toBeGreaterThan(0);
      expect(videos.every((video) => video.paused)).toBe(true);

      p.dispose();
      player = null;
      expect(handler).toBeDefined();
      expect(removed).toHaveBeenCalledWith('visibilitychange', handler);
      const after = p.getSnapshot();
      expect(() => document.dispatchEvent(new Event('visibilitychange'))).not.toThrow();
      expect(p.getSnapshot()).toBe(after);
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
      added.mockRestore();
      removed.mockRestore();
    }
  });
});

/** A preview audio whose methods are mocks, telling a time that runs at a given rate. */
interface FakeAudio extends PreviewAudio {
  start: Mock<PreviewAudio['start']>;
  stop: Mock<PreviewAudio['stop']>;
  setAccess: Mock<PreviewAudio['setAccess']>;
  hold: Mock<PreviewAudio['hold']>;
  release: Mock<PreviewAudio['release']>;
  onError: Mock<PreviewAudio['onError']>;
  /**
   * Tells the listeners given to `onError` of a problem, as the preview audio does.
   *
   * @param message - The problem, as a sentence.
   */
  fail(message: string): void;
  /** The last time `position` told, or `null`. */
  told: number | null;
}

/**
 * Makes a fake preview audio. Its `start` settles after `startDelayMs` (at once by default);
 * from then its time runs from the start time at `rate` times the wall clock, unless it is
 * `silent`. A start settles even after `stop`, as a stale start would, but then tells no time.
 *
 * @param rate - How fast its time runs.
 * @param options - `silent`: it never tells a time, as when no sound could start;
 *   `startDelayMs`: how long `start` takes.
 * @returns The fake.
 */
function fakeAudio(
  rate: number,
  options: { silent?: boolean; startDelayMs?: number } = {},
): FakeAudio {
  const { silent = false, startDelayMs = 0 } = options;
  let started: { time: number; at: number } | null = null;
  let generation = 0;
  const errorListeners = new Set<(message: string) => void>();
  const fake: FakeAudio = {
    told: null,
    onError: vi.fn((listener: (message: string) => void) => {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    }),
    fail(message) {
      for (const listener of [...errorListeners]) {
        listener(message);
      }
    },
    setProject: vi.fn(),
    setAccess: vi.fn(),
    start: vi.fn(async (time: number) => {
      generation += 1;
      const mine = generation;
      started = null;
      if (startDelayMs > 0) {
        await sleep(startDelayMs);
      }
      if (mine === generation) {
        started = { time, at: performance.now() };
      }
    }),
    stop: vi.fn(() => {
      generation += 1;
      started = null;
    }),
    hold: vi.fn(),
    release: vi.fn(),
    position: () => {
      fake.told =
        silent || started === null
          ? null
          : started.time + ((performance.now() - started.at) / 1000) * rate;
      return fake.told;
    },
    dispose: vi.fn(),
  };
  return fake;
}

describe('the preview player with mixed sound', () => {
  it('follows the time of the sound', async () => {
    const audio = fakeAudio(1);
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 3 }]), audio);
    p.seek(0);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    await p.play();
    expect(audio.start).toHaveBeenCalledWith(0);
    await sleep(500);
    // The playhead is the time the sound last told, not a sum of wall-clock steps.
    const { time } = p.getSnapshot();
    expect(time).toBe(audio.told);
    expect(time).toBeGreaterThan(0.3);
    expect(time).toBeLessThan(0.7);
    p.pause();
  });

  it('runs on the wall clock while the sound tells no time', async () => {
    const audio = fakeAudio(1, { silent: true });
    const p = playerFor(projectOf([{ media: BANDS, start: 0, end: 1 }]), audio);
    p.seek(0);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    const started = p.play();
    await sleep(500);
    await started;
    expect(p.getSnapshot().time).toBeGreaterThan(0.3);
    expect(p.getSnapshot().time).toBeLessThan(0.7);
    p.pause();
  });

  it('stops the sound on pause, and starts it again at the new time on a seek', async () => {
    const audio = fakeAudio(1);
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 3 }]), audio);
    p.seek(0);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    await p.play();
    p.seek(1);
    expect(audio.stop).toHaveBeenCalledTimes(1);
    expect(audio.start).toHaveBeenLastCalledWith(1);
    p.pause();
    expect(audio.stop).toHaveBeenCalledTimes(2);
    p.seek(0.5);
    expect(audio.start).toHaveBeenCalledTimes(2);
  });

  it('mutes every video when the sound is mixed', async () => {
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 3 }]), fakeAudio(1));
    p.seek(0);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    await p.play();
    await sleep(200);
    const videos = [...document.querySelectorAll('video')];
    expect(videos.length).toBeGreaterThan(0);
    expect(videos.every((video) => video.muted)).toBe(true);
    // Muted, and running: they start once the sound has, with no tap needed.
    expect(videos.some((video) => !video.paused)).toBe(true);
    p.pause();
  });

  it("plays the current clip's own sound when there is no mixed sound", async () => {
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 3 }]));
    p.seek(0);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    await p.play();
    await sleep(200);
    const videos = [...document.querySelectorAll('video')];
    expect(videos).toHaveLength(1);
    expect(defined(videos[0]).muted).toBe(false);
    p.pause();
  });

  it('waits, its playhead still, until the sound has started, and never steps back', async () => {
    const audio = fakeAudio(1, { startDelayMs: 300 });
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 3 }]), audio);
    p.seek(0.5);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    const published: number[] = [];
    const unsubscribe = p.subscribe(() => {
      published.push(p.getSnapshot().time);
    });
    let settled = false;
    const started = p.play().then(() => {
      settled = true;
    });
    expect(audio.start).toHaveBeenCalledWith(0.5);
    await sleep(150);
    expect(settled).toBe(false);
    expect(p.getSnapshot()).toMatchObject({ playing: true, waiting: true, time: 0.5 });
    expect([...document.querySelectorAll('video')].every((video) => video.paused)).toBe(true);
    await started;
    await sleep(500);
    expect(p.getSnapshot()).toMatchObject({ playing: true, waiting: false });
    expect(p.getSnapshot().time).toBeGreaterThan(0.8);
    expect([...document.querySelectorAll('video')].some((video) => !video.paused)).toBe(true);
    p.pause();
    unsubscribe();
    expect(published.length).toBeGreaterThan(2);
    published.forEach((time, i) => {
      expect(time).toBeGreaterThanOrEqual(i === 0 ? 0.5 : (published[i - 1] ?? 0));
    });
  });

  it('cancels the wait on a pause, and a late start then changes nothing', async () => {
    const audio = fakeAudio(1, { startDelayMs: 300 });
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 3 }]), audio);
    p.seek(0);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    const started = p.play();
    await sleep(100);
    p.pause();
    expect(p.getSnapshot().playing).toBe(false);
    await started;
    await sleep(400);
    expect(p.getSnapshot()).toMatchObject({ playing: false, waiting: false, time: 0 });
    expect([...document.querySelectorAll('video')].every((video) => video.paused)).toBe(true);
    expect(audio.start).toHaveBeenCalledTimes(1);
  });

  it('runs on the wall clock from the moment a sound that tells no time has started', async () => {
    const audio = fakeAudio(1, { silent: true, startDelayMs: 300 });
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 3 }]), audio);
    p.seek(0);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    const tapped = performance.now();
    await p.play();
    expect(performance.now() - tapped).toBeGreaterThanOrEqual(290);
    await sleep(500);
    // About 0.5 s from when the sound settled, not 0.8 s from the tap.
    expect(p.getSnapshot().time).toBeGreaterThan(0.3);
    expect(p.getSnapshot().time).toBeLessThan(0.7);
    p.pause();
  });

  it("tells its sound listeners of the sound's problems, until disposed", () => {
    const audio = fakeAudio(1);
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 3 }]), audio);
    const told: string[] = [];
    const stop = p.onSoundError((message) => {
      told.push(message);
    });
    const other: string[] = [];
    p.onSoundError((message) => {
      other.push(message);
    });
    audio.fail('The sound took too long to start, so the preview is playing without it.');
    expect(told).toEqual([
      'The sound took too long to start, so the preview is playing without it.',
    ]);
    stop();
    audio.fail("The preview's sound stopped: Decoding failed");
    expect(told).toHaveLength(1);
    expect(other).toHaveLength(2);
    p.dispose();
    player = null;
    audio.fail("The preview's sound stopped: Decoding failed");
    expect(other).toHaveLength(2);
  });

  it('tells its sound listeners when the device refuses to start the clip', async () => {
    const audio = fakeAudio(1);
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 10 }]), audio);
    const told: string[] = [];
    p.onSoundError((message) => {
      told.push(message);
    });
    p.seek(0.5);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValue(new DOMException('Not allowed', 'NotAllowedError'));
    try {
      await p.play();
      await waitUntil(() => !p.getSnapshot().playing, 'the player to pause', 2_000);
    } finally {
      play.mockRestore();
    }
    expect(told).toEqual(['This device did not let the video start. Press Play again.']);
  });

  it('pauses, and says so, when the device refuses to start the clip after the tap', async () => {
    const audio = fakeAudio(1);
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 10 }]), audio);
    p.seek(0.5);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    const before = getErrors().length;
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValue(new DOMException('Not allowed', 'NotAllowedError'));
    let refused: number;
    try {
      await p.play();
      await waitUntil(() => !p.getSnapshot().playing, 'the player to pause', 2_000);
    } finally {
      refused = play.mock.calls.length;
      play.mockRestore();
    }
    expect(refused).toBeGreaterThan(0);
    expect(
      getErrors()
        .slice(before)
        .map((e) => e.message),
    ).toEqual(['This device did not let the video start. Press Play again.']);
    expect(audio.stop).toHaveBeenCalled();
    // The clip is still shown, not painted as missing.
    p.seek(0.5);
    await waitUntil(() => !p.getSnapshot().waiting, 'the frame');
    expect(isRed(pixel(540, 960)) || isBlue(pixel(540, 960))).toBe(true);
    expect(isPlaceholder(pixel(540, 900))).toBe(false);
  });
});

/** `HTMLMediaElement.HAVE_CURRENT_DATA`: a frame to show, but nothing to play on with. */
const HAVE_CURRENT_DATA = 2;

/** `HTMLMediaElement.HAVE_ENOUGH_DATA`. */
const HAVE_ENOUGH_DATA = 4;

/**
 * Makes every `<video>` tell a ready state the test sets, as a web view that buffers no further
 * than the current frame while paused, or a clip that stops buffering, would.
 *
 * @param initial - The ready state told at first.
 * @returns `set`, which changes it, and `restore`, which removes the stub.
 */
function stubReadyState(initial: number): { set: (state: number) => void; restore: () => void } {
  let state = initial;
  const spy = vi
    .spyOn(HTMLMediaElement.prototype, 'readyState', 'get')
    .mockImplementation(() => state);
  return {
    set: (next) => {
      state = next;
    },
    restore: () => {
      spy.mockRestore();
    },
  };
}

describe('the preview player, holding the sound while its clip waits', () => {
  /** The stub, restored after each test. */
  let ready: { set: (state: number) => void; restore: () => void } | null = null;

  afterEach(() => {
    ready?.restore();
    ready = null;
  });

  /**
   * Makes a player with a fake audio whose start takes 300 ms, its clip settled at 0.5 s, and
   * every element then telling `HAVE_CURRENT_DATA`: a frame, but nothing to play on with.
   *
   * @returns The player and the audio.
   */
  async function heldAtPlay(): Promise<{ p: PreviewPlayer; audio: FakeAudio }> {
    const audio = fakeAudio(1, { startDelayMs: 300 });
    const p = playerFor(projectOf([{ media: LONG, start: 1, end: 10 }]), audio);
    p.seek(0.5);
    await waitUntil(() => !p.getSnapshot().waiting, 'the first frame');
    ready = stubReadyState(HAVE_CURRENT_DATA);
    return { p, audio };
  }

  it('starts the sound before holding it for a clip that cannot play on at Play', async () => {
    const { p, audio } = await heldAtPlay();
    let settled = false;
    const started = p.play().then(() => {
      settled = true;
    });
    await sleep(150);
    // The sound is starting: it is not held, and the picture waits for it.
    expect(settled).toBe(false);
    expect(audio.hold).not.toHaveBeenCalled();
    expect(p.getSnapshot()).toMatchObject({ playing: true, waiting: true, time: 0.5 });
    await waitUntil(() => audio.hold.mock.calls.length > 0, 'the hold');
    expect(audio.start).toHaveBeenCalledTimes(1);
    expect(audio.hold).toHaveBeenCalledTimes(1);
    expect(p.getSnapshot()).toMatchObject({ playing: true, waiting: true, time: 0.5 });
    defined(ready).set(HAVE_ENOUGH_DATA);
    await waitUntil(() => audio.release.mock.calls.length > 0, 'the release');
    await started;
    await waitUntil(() => p.getSnapshot().time > 0.6, 'the playhead to move on');
    expect(p.getSnapshot()).toMatchObject({ playing: true, waiting: false });
    expect(audio.hold).toHaveBeenCalledTimes(1);
    p.pause();
  });

  it('holds and releases the sound for a clip that stops being able to play on', async () => {
    const { p, audio } = await heldAtPlay();
    defined(ready).set(HAVE_ENOUGH_DATA);
    await p.play();
    await sleep(100);
    expect(audio.hold).not.toHaveBeenCalled();
    defined(ready).set(HAVE_CURRENT_DATA);
    await waitUntil(() => audio.hold.mock.calls.length > 0, 'the hold');
    expect(p.getSnapshot().waiting).toBe(true);
    defined(ready).set(HAVE_ENOUGH_DATA);
    await waitUntil(() => audio.release.mock.calls.length > 0, 'the release');
    expect(p.getSnapshot().waiting).toBe(false);
    p.pause();
  });

  it('starts the sound again on a seek during a hold, and holds it only once started', async () => {
    const { p, audio } = await heldAtPlay();
    void p.play();
    await waitUntil(() => audio.hold.mock.calls.length > 0, 'the hold');
    const published: number[] = [];
    const unsubscribe = p.subscribe(() => {
      published.push(p.getSnapshot().time);
    });
    p.seek(3);
    expect(audio.stop).toHaveBeenCalledTimes(1);
    expect(audio.start).toHaveBeenLastCalledWith(3);
    await sleep(150);
    // The new start is pending: no second hold yet, and nothing released.
    expect(audio.hold).toHaveBeenCalledTimes(1);
    expect(audio.release).not.toHaveBeenCalled();
    await waitUntil(() => audio.hold.mock.calls.length > 1, 'the second hold');
    defined(ready).set(HAVE_ENOUGH_DATA);
    await waitUntil(() => audio.release.mock.calls.length > 0, 'the release');
    await waitUntil(() => p.getSnapshot().time > 3.1, 'the playhead to move on');
    p.pause();
    unsubscribe();
    published.forEach((time, i) => {
      expect(time).toBeGreaterThanOrEqual(i === 0 ? 3 : (published[i - 1] ?? 0));
    });
  });

  it('ends a hold on Pause, and holds a later start only once it has started', async () => {
    const { p, audio } = await heldAtPlay();
    void p.play();
    await waitUntil(() => audio.hold.mock.calls.length > 0, 'the hold');
    p.pause();
    expect(audio.stop).toHaveBeenCalledTimes(1);
    await sleep(100);
    // The sound was stopped, which ends its hold: nothing is released.
    expect(audio.release).not.toHaveBeenCalled();
    void p.play();
    await sleep(150);
    expect(audio.start).toHaveBeenCalledTimes(2);
    expect(audio.hold).toHaveBeenCalledTimes(1);
    await waitUntil(() => audio.hold.mock.calls.length > 1, 'the second hold');
    p.pause();
    expect(audio.release).not.toHaveBeenCalled();
  });

  it('ends a hold when the page is hidden, and on dispose', async () => {
    try {
      const { p, audio } = await heldAtPlay();
      void p.play();
      await waitUntil(() => audio.hold.mock.calls.length > 0, 'the hold');
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(p.getSnapshot().playing).toBe(false);
      expect(audio.stop).toHaveBeenCalledTimes(1);
      Reflect.deleteProperty(document, 'visibilityState');
      void p.play();
      await waitUntil(() => audio.hold.mock.calls.length > 1, 'the second hold');
      p.dispose();
      player = null;
      expect(audio.stop).toHaveBeenCalledTimes(2);
      defined(ready).set(HAVE_ENOUGH_DATA);
      await sleep(100);
      expect(audio.release).not.toHaveBeenCalled();
      expect(audio.hold).toHaveBeenCalledTimes(2);
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
    }
  });

  it('lets a newer Play beat a stale start, holding only once the newer one has started', async () => {
    const { p, audio } = await heldAtPlay();
    void p.play();
    await sleep(100);
    p.pause();
    void p.play();
    // The first start settles at about 300 ms, stale; the second at about 400 ms.
    await sleep(250);
    expect(audio.start).toHaveBeenCalledTimes(2);
    expect(audio.hold).not.toHaveBeenCalled();
    expect(p.getSnapshot()).toMatchObject({ playing: true, waiting: true, time: 0.5 });
    expect([...document.querySelectorAll('video')].every((video) => video.paused)).toBe(true);
    await waitUntil(() => audio.hold.mock.calls.length > 0, 'the hold');
    defined(ready).set(HAVE_ENOUGH_DATA);
    await waitUntil(() => !p.getSnapshot().waiting, 'the clip');
    p.pause();
  });

  it('settles a second Play, made while the sound starts, only once it has started', async () => {
    const { p, audio } = await heldAtPlay();
    defined(ready).set(HAVE_ENOUGH_DATA);
    let firstSettled = false;
    let secondSettled = false;
    const first = p.play().then(() => {
      firstSettled = true;
    });
    await sleep(50);
    const second = p.play().then(() => {
      secondSettled = true;
    });
    await sleep(100);
    expect(audio.start).toHaveBeenCalledTimes(1);
    expect(secondSettled).toBe(false);
    await Promise.all([first, second]);
    expect(firstSettled).toBe(true);
    expect(p.getSnapshot()).toMatchObject({ playing: true, waiting: false });
    p.pause();
  });
});
