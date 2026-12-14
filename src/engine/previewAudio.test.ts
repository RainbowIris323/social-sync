import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { getErrors } from '../platform/errorLog';
import type { MediaAccess } from '../platform/storage';
import type { Project } from '../project/schema';
import { sampleProject, sampleProjectWithMusic } from '../project/sampleProject';
import { defined } from '../project/testHelpers';
import type { AudioOutput } from './audioOutput';
import { MIX_BLOCK_FRAMES, type Mixer } from './mixer';
import {
  AHEAD_SECONDS,
  createPreviewAudio,
  type OpenMix,
  type PreviewAudio,
  REBUILD_SETTLE_SECONDS,
  START_LEAD_SECONDS,
  START_TIMEOUT_SECONDS,
} from './previewAudio';

/** The mix's sample rate. */
const RATE = 48_000;

/** One block handed to the fake output. */
interface Scheduled {
  /** The clock time it plays at. */
  at: number;
  /** Its length in frames. */
  frames: number;
}

/** An `AudioOutput` whose clock the test moves, recording what is scheduled. */
interface FakeOutput extends AudioOutput {
  schedule: Mock<AudioOutput['schedule']>;
  clear: Mock<AudioOutput['clear']>;
  resume: Mock<AudioOutput['resume']>;
  suspend: Mock<AudioOutput['suspend']>;
  /** Every block scheduled since the last `clear`, in order. */
  blocks: Scheduled[];
  /** Moves the clock on. */
  tick(seconds: number): void;
}

/**
 * Makes a fake output whose clock starts at 10 s.
 *
 * @returns The output.
 */
function fakeOutput(): FakeOutput {
  let clock = 10;
  const blocks: Scheduled[] = [];
  return {
    blocks,
    tick(seconds) {
      clock += seconds;
    },
    now: () => clock,
    schedule: vi.fn((left: Float32Array, _right: Float32Array, at: number) => {
      blocks.push({ at, frames: left.length });
    }),
    clear: vi.fn(() => {
      blocks.length = 0;
    }),
    resume: vi.fn(() => Promise.resolve(true)),
    suspend: vi.fn(() => Promise.resolve()),
    close: vi.fn(),
  };
}

/** A mixer whose methods are mocks. */
interface FakeMixer extends Mixer {
  next: Mock<Mixer['next']>;
  setSettings: Mock<Mixer['setSettings']>;
  close: Mock<Mixer['close']>;
}

/**
 * Makes a mixer of a 10 s mix that gives blocks of a constant at once.
 *
 * @param fromFrame - The frame it starts at.
 * @returns The mixer.
 */
function fakeMixer(fromFrame: number): FakeMixer {
  const total = 10 * RATE;
  let position = fromFrame;
  return {
    get position() {
      return position;
    },
    next: vi.fn((maxFrames = MIX_BLOCK_FRAMES) => {
      if (position >= total) {
        return Promise.resolve(null);
      }
      const frames = Math.min(maxFrames, total - position);
      position += frames;
      return Promise.resolve([
        new Float32Array(frames).fill(0.1),
        new Float32Array(frames).fill(0.1),
      ]);
    }),
    setSettings: vi.fn(),
    close: vi.fn(() => Promise.resolve()),
  };
}

let output: FakeOutput;
let mixers: FakeMixer[];
let openMix: Mock<OpenMix>;
let audio: PreviewAudio;
const project = sampleProject();
const rejections: unknown[] = [];
const onRejection = (reason: unknown): void => {
  rejections.push(reason);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  process.on('unhandledRejection', onRejection);
  output = fakeOutput();
  mixers = [];
  openMix = vi.fn((_project: Project, _access: ReadonlyMap<string, MediaAccess>, from: number) => {
    const mixer = fakeMixer(from);
    mixers.push(mixer);
    return Promise.resolve<Mixer | null>(mixer);
  });
  audio = createPreviewAudio(output, openMix);
  audio.setProject(project);
});

afterEach(async () => {
  audio.dispose();
  // A real turn of the event loop, after which any unhandled rejection has been reported.
  await new Promise((resolve) => setImmediate(resolve));
  process.off('unhandledRejection', onRejection);
  vi.useRealTimers();
  expect(rejections.splice(0)).toEqual([]);
});

/**
 * Moves the output's clock and the timers on together, letting the pump run.
 *
 * @param seconds - How far.
 */
async function advance(seconds: number): Promise<void> {
  output.tick(seconds);
  await vi.advanceTimersByTimeAsync(seconds * 1000);
}

/**
 * Tells how far ahead of the clock the scheduled sound reaches.
 *
 * @returns Seconds from now to the end of the last block.
 */
function ahead(): number {
  const last = defined(output.blocks.at(-1));
  return last.at + last.frames / RATE - output.now();
}

/**
 * Checks that the scheduled blocks follow one another with no gap or overlap, each at the clock
 * time its first frame belongs at, counted from the first block.
 */
function expectContiguous(): void {
  const first = defined(output.blocks[0]);
  let frames = 0;
  for (const block of output.blocks) {
    expect(block.at).toBeCloseTo(first.at + frames / RATE, 9);
    frames += block.frames;
  }
}

/**
 * Unmutes every overlay: an edit that changes what is heard.
 *
 * @param p - The project.
 * @returns The project with its overlays heard.
 */
function unmuted(p: Project): Project {
  return { ...p, overlays: p.overlays.map((o) => ({ ...o, muted: false })) };
}

describe('createPreviewAudio', () => {
  it('schedules blocks one after another from just after now, and keeps sound ahead', async () => {
    await audio.start(2);
    expect(openMix).toHaveBeenCalledWith(project, expect.any(Map), 2 * RATE);
    expect(defined(output.blocks[0]).at).toBeCloseTo(10 + START_LEAD_SECONDS, 9);
    expect(ahead()).toBeGreaterThanOrEqual(AHEAD_SECONDS);
    for (let i = 0; i < 30; i++) {
      await advance(0.1);
      expect(ahead()).toBeGreaterThanOrEqual(0.5);
    }
    expectContiguous();
    // Each block's time is counted from the start, not summed, so 30 steps leave no drift.
    const last = defined(output.blocks.at(-1));
    const framesBefore = output.blocks.slice(0, -1).reduce((sum, b) => sum + b.frames, 0);
    expect(last.at).toBe(10 + START_LEAD_SECONDS + framesBefore / RATE);
  });

  it('never runs two blocks of the mixer at once', async () => {
    const mixer = fakeMixer(2 * RATE);
    let running = 0;
    let most = 0;
    const next = mixer.next.getMockImplementation();
    mixer.next.mockImplementation(async (frames) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 30));
      running -= 1;
      return defined(next)(frames);
    });
    openMix.mockResolvedValue(mixer);
    void audio.start(2);
    for (let i = 0; i < 20; i++) {
      await advance(0.05);
    }
    expect(most).toBe(1);
  });

  it('tells the time heard: none before the first block, then from the start time on', async () => {
    let open: (mixer: Mixer) => void = () => undefined;
    openMix.mockReturnValue(
      new Promise<Mixer>((resolve) => {
        open = resolve;
      }),
    );
    expect(audio.position()).toBeNull();
    const started = audio.start(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(audio.position()).toBeNull();
    open(fakeMixer(2 * RATE));
    await started;
    // The first block plays a lead after now; until then the time heard is the start time.
    expect(audio.position()).toBe(2);
    await advance(START_LEAD_SECONDS + 0.3);
    expect(audio.position()).toBeCloseTo(2.3, 9);
  });

  it('stops: clears the output, closes the mixer and tells no time', async () => {
    await audio.start(2);
    await advance(0.2);
    audio.stop();
    expect(output.clear).toHaveBeenCalled();
    expect(defined(mixers[0]).close).toHaveBeenCalled();
    expect(audio.position()).toBeNull();
    const calls = output.schedule.mock.calls.length;
    await advance(1);
    expect(output.schedule.mock.calls.length).toBe(calls);
  });

  it('changes only the settings when only the mix changes, with no gap', async () => {
    await audio.start(2);
    await advance(0.3);
    const mix = { ...project.mix, music: 0.5, duck: false };
    audio.setProject({ ...project, mix });
    expect(defined(mixers[0]).setSettings).toHaveBeenCalledWith(mix);
    for (let i = 0; i < 5; i++) {
      await advance(0.1);
    }
    expect(openMix).toHaveBeenCalledTimes(1);
    expect(output.clear).not.toHaveBeenCalled();
    expectContiguous();
  });

  it('rebuilds the mix from the time heard when what is heard changes', async () => {
    await audio.start(2);
    await advance(1);
    // The clock is 11 s; the start was anchored at 10.05 s, so 2.95 s is heard.
    expect(audio.position()).toBeCloseTo(2.95, 9);
    audio.setProject(unmuted(project));
    // The rebuild waits until the edits have settled; the clock stands still meanwhile.
    await vi.advanceTimersByTimeAsync(REBUILD_SETTLE_SECONDS * 1000);
    expect(output.clear).toHaveBeenCalled();
    expect(defined(mixers[0]).close).toHaveBeenCalled();
    // The new mix starts where the time heard will be when its first block plays.
    expect(audio.position()).toBeCloseTo(2.95, 9);
    await vi.advanceTimersByTimeAsync(0);
    expect(openMix).toHaveBeenCalledTimes(2);
    expect(openMix.mock.calls[1]?.[2]).toBe(Math.round((2.95 + START_LEAD_SECONDS) * RATE));
    expect(defined(output.blocks[0]).at).toBeCloseTo(11 + START_LEAD_SECONDS, 9);
    expectContiguous();
    await advance(0.5);
    expect(audio.position()).toBeCloseTo(3.45, 9);
  });

  it('settles a start rebuilt before its first block only once the rebuilt mix is heard', async () => {
    const opens: ((mixer: Mixer) => void)[] = [];
    openMix.mockImplementation(
      () =>
        new Promise<Mixer>((resolve) => {
          opens.push(resolve);
        }),
    );
    let heardWhenSettled: number | null | undefined;
    const started = audio.start(2).then(() => {
      heardWhenSettled = audio.position();
    });
    await vi.advanceTimersByTimeAsync(0);
    audio.setProject(unmuted(project));
    await vi.advanceTimersByTimeAsync(0);
    expect(openMix).toHaveBeenCalledTimes(2);
    expect(openMix.mock.calls[1]?.[2]).toBe(2 * RATE);
    // The first mix arrives late: it is closed unused, and the start is still pending.
    const stale = fakeMixer(2 * RATE);
    defined(opens[0])(stale);
    await vi.advanceTimersByTimeAsync(0);
    expect(stale.close).toHaveBeenCalled();
    expect(stale.next).not.toHaveBeenCalled();
    expect(heardWhenSettled).toBeUndefined();
    defined(opens[1])(fakeMixer(2 * RATE));
    await started;
    // Settled with sound scheduled, heard from the start time: never below it.
    expect(heardWhenSettled).toBe(2);
    await advance(0.5);
    expect(audio.position()).toBeCloseTo(2.45, 9);
  });

  it('holds and releases the output', async () => {
    await audio.start(2);
    audio.hold();
    expect(output.suspend).toHaveBeenCalledTimes(1);
    audio.release();
    expect(output.resume).toHaveBeenCalledTimes(2);
  });

  it('gives up, telling no time, when the device refuses to start the sound', async () => {
    const before = getErrors().length;
    output.resume.mockResolvedValue(false);
    await audio.start(2);
    expect(audio.position()).toBeNull();
    expect(openMix).not.toHaveBeenCalled();
    expect(getErrors().length).toBe(before + 1);
  });

  it('gives up within a second when the device never answers', async () => {
    const before = getErrors().length;
    output.resume.mockReturnValue(new Promise<boolean>(() => undefined));
    let settled = false;
    void audio.start(2).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(1100);
    expect(settled).toBe(true);
    expect(audio.position()).toBeNull();
    expect(getErrors().length).toBe(before + 1);
  });

  it('stops and records the error when decoding fails', async () => {
    const before = getErrors().length;
    const mixer = fakeMixer(2 * RATE);
    const next = defined(mixer.next.getMockImplementation());
    mixer.next.mockImplementation((frames) =>
      mixer.position >= 2 * RATE + 3 * MIX_BLOCK_FRAMES
        ? Promise.reject(new Error('Decoding failed'))
        : next(frames),
    );
    openMix.mockResolvedValue(mixer);
    await audio.start(2);
    expect(audio.position()).toBeNull();
    expect(mixer.close).toHaveBeenCalled();
    expect(output.clear).toHaveBeenCalled();
    expect(getErrors().at(-1)?.message).toContain('Decoding failed');
    expect(getErrors().length).toBe(before + 1);
    await advance(1);
    expect(mixer.next).toHaveBeenCalledTimes(4);
  });

  it('schedules nothing from a start that was stopped while it opened the mix', async () => {
    let open: (mixer: Mixer) => void = () => undefined;
    openMix.mockReturnValue(
      new Promise<Mixer>((resolve) => {
        open = resolve;
      }),
    );
    const started = audio.start(2);
    await vi.advanceTimersByTimeAsync(0);
    audio.stop();
    const mixer = fakeMixer(2 * RATE);
    open(mixer);
    await started;
    await advance(1);
    expect(output.schedule).not.toHaveBeenCalled();
    expect(mixer.close).toHaveBeenCalled();
    expect(audio.position()).toBeNull();
  });
});

/** Edits that change only what is seen, never what is heard. */
const UNHEARD: [string, (p: Project) => Project][] = [
  [
    "moves an overlay's box",
    (p) => ({
      ...p,
      overlays: p.overlays.map((o) => ({ ...o, frame: { ...o.frame, x: o.frame.x + 0.05 } })),
    }),
  ],
  [
    "changes a clip's reframe",
    (p) => ({
      ...p,
      segments: p.segments.map((s) => ({ ...s, reframe: { mode: 'fit', background: 'dark' } })),
    }),
  ],
  ['edits a text', (p) => ({ ...p, texts: p.texts.map((t) => ({ ...t, text: 'OTHER WORDS' })) })],
];

/** Edits that change what is heard. */
const HEARD: [string, (p: Project) => Project][] = [
  [
    'unmutes an overlay',
    (p) => ({ ...p, overlays: p.overlays.map((o) => ({ ...o, muted: false })) }),
  ],
  [
    'moves a music item',
    (p) => ({ ...p, music: p.music.map((m) => ({ ...m, start: m.start + 0.5 })) }),
  ],
  [
    'trims a clip on the Video row',
    (p) => ({
      ...p,
      segments: p.segments.map((s, i) => (i === 0 ? { ...s, sourceEnd: s.sourceEnd - 0.5 } : s)),
    }),
  ],
];

describe('createPreviewAudio, on an edit while running', () => {
  it.each(UNHEARD)('keeps the mix when an edit only %s', async (_, edit) => {
    const base = sampleProjectWithMusic();
    audio.setProject(base);
    await audio.start(2);
    await advance(0.3);
    audio.setProject(edit(base));
    for (let i = 0; i < 5; i++) {
      await advance(0.1);
    }
    expect(openMix).toHaveBeenCalledTimes(1);
    expect(output.clear).not.toHaveBeenCalled();
    expectContiguous();
    expect(ahead()).toBeGreaterThanOrEqual(0.5);
  });

  it.each(HEARD)('rebuilds the mix when an edit %s', async (_, edit) => {
    const base = sampleProjectWithMusic();
    audio.setProject(base);
    await audio.start(2);
    await advance(0.3);
    audio.setProject(edit(base));
    await vi.advanceTimersByTimeAsync(REBUILD_SETTLE_SECONDS * 1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(output.clear).toHaveBeenCalledTimes(1);
    expect(openMix).toHaveBeenCalledTimes(2);
  });
});

/**
 * Moves the music items of a project later: an edit that changes what is heard, as a drag does.
 *
 * @param p - The project.
 * @param seconds - How far.
 * @returns The project with its music moved.
 */
function musicMoved(p: Project, seconds: number): Project {
  return { ...p, music: p.music.map((m) => ({ ...m, start: m.start + seconds })) };
}

describe('createPreviewAudio, on edits of the sound in quick succession', () => {
  const base = sampleProjectWithMusic();

  beforeEach(async () => {
    audio.setProject(base);
    await audio.start(2);
    await advance(0.3);
  });

  it('plays the mix on and rebuilds once, when the edits have settled', async () => {
    for (let i = 1; i <= 10; i++) {
      audio.setProject(musicMoved(base, i * 0.01));
      await advance(0.02);
    }
    // The last edit was 20 ms ago: the mix it replaces plays on meanwhile.
    expect(openMix).toHaveBeenCalledTimes(1);
    expect(output.clear).not.toHaveBeenCalled();
    expect(ahead()).toBeGreaterThanOrEqual(0.5);
    await advance(REBUILD_SETTLE_SECONDS - 0.03);
    expect(openMix).toHaveBeenCalledTimes(1);
    expect(output.clear).not.toHaveBeenCalled();
    await advance(0.02);
    expect(openMix).toHaveBeenCalledTimes(2);
    expect(output.clear).toHaveBeenCalledTimes(1);
    expect(openMix.mock.calls[1]?.[0]).toEqual(musicMoved(base, 0.1));
    await advance(1);
    expect(openMix).toHaveBeenCalledTimes(2);
    expect(ahead()).toBeGreaterThanOrEqual(0.5);
  });

  it('changes the volumes at once while a rebuild waits', async () => {
    const moved = musicMoved(base, 0.5);
    audio.setProject(moved);
    const mix = { ...moved.mix, music: 0.5 };
    audio.setProject({ ...moved, mix });
    expect(defined(mixers[0]).setSettings).toHaveBeenCalledWith(mix);
    expect(openMix).toHaveBeenCalledTimes(1);
    await advance(REBUILD_SETTLE_SECONDS + 0.05);
    expect(openMix).toHaveBeenCalledTimes(2);
    expect(openMix.mock.calls[1]?.[0].mix).toEqual(mix);
  });

  it('does not put a waiting rebuild off for an edit that changes only what is seen', async () => {
    const moved = musicMoved(base, 0.5);
    audio.setProject(moved);
    await advance(0.1);
    audio.setProject({ ...moved, texts: moved.texts.map((t) => ({ ...t, text: 'OTHER' })) });
    await advance(0.07);
    expect(openMix).toHaveBeenCalledTimes(2);
  });

  it('rebuilds nothing when an edit brings back the sound being played', async () => {
    audio.setProject(musicMoved(base, 0.5));
    await advance(0.05);
    audio.setProject(base);
    await advance(REBUILD_SETTLE_SECONDS + 0.2);
    expect(openMix).toHaveBeenCalledTimes(1);
    expect(output.clear).not.toHaveBeenCalled();
  });

  it('drops a waiting rebuild on a stop', async () => {
    audio.setProject(musicMoved(base, 0.5));
    audio.stop();
    await advance(REBUILD_SETTLE_SECONDS + 0.2);
    expect(openMix).toHaveBeenCalledTimes(1);
    expect(audio.position()).toBeNull();
  });

  it('drops a waiting rebuild on a new start, as a seek makes', async () => {
    audio.setProject(musicMoved(base, 0.5));
    await audio.start(4);
    expect(openMix).toHaveBeenCalledTimes(2);
    expect(openMix.mock.calls[1]?.[2]).toBe(4 * RATE);
    await advance(REBUILD_SETTLE_SECONDS + 0.2);
    expect(openMix).toHaveBeenCalledTimes(2);
    expect(audio.position()).toBeCloseTo(4 + REBUILD_SETTLE_SECONDS + 0.2 - START_LEAD_SECONDS, 9);
  });
});

/** A fake output that answers `resume` and `suspend` as Chromium does. */
interface ChromiumOutput extends FakeOutput {
  /** Whether the output runs: a `resume` has landed and no `suspend` came after it. */
  running(): boolean;
}

/** How long, in milliseconds, the fake device takes to start after `resume`. */
const DEVICE_START_MS = 5;

/**
 * Makes a fake output whose `resume` settles a moment after it is called, as a device starts.
 * A `suspend` before that moment leaves the resume pending until a later `resume` lands, as
 * Chromium does (seen in headless Edge, the WebView2 engine).
 *
 * @returns The output, suspended.
 */
function chromiumOutput(): ChromiumOutput {
  const fake = fakeOutput();
  let running = false;
  const pending: ((started: boolean) => void)[] = [];
  let landing: ReturnType<typeof setTimeout> | null = null;
  fake.resume.mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        pending.push(resolve);
        if (landing !== null) {
          clearTimeout(landing);
        }
        landing = setTimeout(() => {
          landing = null;
          running = true;
          for (const settle of pending.splice(0)) {
            settle(true);
          }
        }, DEVICE_START_MS);
      }),
  );
  fake.suspend.mockImplementation(() => {
    if (landing !== null) {
      // The resume under way is dropped: its promise stays pending.
      clearTimeout(landing);
      landing = null;
    }
    running = false;
    return Promise.resolve();
  });
  return { ...fake, running: () => running };
}

describe('createPreviewAudio, telling its listeners of a problem', () => {
  /** Every message the listener was given. */
  let told: string[];

  beforeEach(() => {
    told = [];
    audio.onError((message) => {
      told.push(message);
    });
  });

  it('tells once, and records, that the device did not let the sound start', async () => {
    const before = getErrors().length;
    output.resume.mockResolvedValue(false);
    await audio.start(2);
    await advance(1);
    expect(told).toEqual(["The preview's sound stopped: The device did not let the sound start."]);
    expect(
      getErrors()
        .slice(before)
        .map((e) => e.message),
    ).toEqual(told);
  });

  it('tells once, and records, that decoding failed', async () => {
    const before = getErrors().length;
    const mixer = fakeMixer(2 * RATE);
    mixer.next.mockRejectedValue(new Error('Decoding failed'));
    openMix.mockResolvedValue(mixer);
    await audio.start(2);
    await advance(1);
    expect(told).toEqual(["The preview's sound stopped: Decoding failed"]);
    expect(
      getErrors()
        .slice(before)
        .map((e) => e.message),
    ).toEqual(told);
  });

  it('tells once, and records, that the sound took too long to start', async () => {
    const before = getErrors().length;
    openMix.mockReturnValue(new Promise<Mixer>(() => undefined));
    void audio.start(2);
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_SECONDS * 1000 + 1000);
    expect(told).toEqual([
      'The sound took too long to start, so the preview is playing without it.',
    ]);
    expect(
      getErrors()
        .slice(before)
        .map((e) => e.message),
    ).toEqual(told);
  });

  it('stops telling a listener once it is removed', async () => {
    const other: string[] = [];
    const remove = audio.onError((message) => {
      other.push(message);
    });
    remove();
    output.resume.mockResolvedValue(false);
    await audio.start(2);
    expect(told).toHaveLength(1);
    expect(other).toEqual([]);
  });
});

describe('createPreviewAudio, held while it starts', () => {
  let chromium: ChromiumOutput;

  beforeEach(() => {
    audio.dispose();
    chromium = chromiumOutput();
    output = chromium;
    audio = createPreviewAudio(output, openMix);
    audio.setProject(project);
  });

  it('starts the sound when held during its start, and suspends only once it has started', async () => {
    let settled = false;
    void audio.start(2).then(() => {
      settled = true;
    });
    // As the picture holds when its clip waits at Play.
    audio.hold();
    expect(output.suspend).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(DEVICE_START_MS * 2);
    expect(settled).toBe(true);
    expect(audio.position()).toBe(2);
    expect(output.schedule).toHaveBeenCalled();
    // The hold took effect once the device had started.
    expect(output.suspend).toHaveBeenCalledTimes(1);
    expect(chromium.running()).toBe(false);
    audio.release();
    await vi.advanceTimersByTimeAsync(DEVICE_START_MS * 2);
    expect(chromium.running()).toBe(true);
    expect(output.resume).toHaveBeenCalledTimes(2);
  });

  it('never suspends for a hold released before the device has started', async () => {
    const started = audio.start(2);
    audio.hold();
    audio.release();
    await vi.advanceTimersByTimeAsync(DEVICE_START_MS * 2);
    await started;
    expect(output.suspend).not.toHaveBeenCalled();
    expect(output.resume).toHaveBeenCalledTimes(1);
    expect(chromium.running()).toBe(true);
    expect(audio.position()).toBe(2);
  });

  it('suspends nothing for a hold when the device refuses the start', async () => {
    output.resume.mockResolvedValue(false);
    const started = audio.start(2);
    audio.hold();
    await started;
    expect(output.suspend).not.toHaveBeenCalled();
    expect(audio.position()).toBeNull();
  });

  it('suspends nothing for a hold whose start is stopped before the device has started', async () => {
    const started = audio.start(2);
    audio.hold();
    audio.stop();
    await started;
    await vi.advanceTimersByTimeAsync(DEVICE_START_MS * 2);
    expect(output.suspend).not.toHaveBeenCalled();
    expect(audio.position()).toBeNull();
  });

  it('keeps a hold made during its start through a rebuild, and starts the rebuilt mix', async () => {
    let open: (mixer: Mixer) => void = () => undefined;
    openMix.mockReturnValueOnce(
      new Promise<Mixer>((resolve) => {
        open = resolve;
      }),
    );
    let settled = false;
    void audio.start(2).then(() => {
      settled = true;
    });
    audio.hold();
    await vi.advanceTimersByTimeAsync(DEVICE_START_MS * 2);
    expect(output.suspend).toHaveBeenCalledTimes(1);
    // A sound edit while the first mix still opens.
    audio.setProject(unmuted(project));
    open(fakeMixer(2 * RATE));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
    expect(openMix).toHaveBeenCalledTimes(2);
    expect(audio.position()).toBe(2);
    expect(output.suspend).toHaveBeenCalledTimes(1);
    audio.release();
    await vi.advanceTimersByTimeAsync(DEVICE_START_MS * 2);
    expect(chromium.running()).toBe(true);
  });

  it('holds a running sound at once', async () => {
    const started = audio.start(2);
    await vi.advanceTimersByTimeAsync(DEVICE_START_MS * 2);
    await started;
    audio.hold();
    expect(output.suspend).toHaveBeenCalledTimes(1);
    expect(chromium.running()).toBe(false);
    audio.release();
    await vi.advanceTimersByTimeAsync(DEVICE_START_MS * 2);
    expect(chromium.running()).toBe(true);
  });
});

describe('createPreviewAudio, when the sound is slow to start', () => {
  it('gives up after a while when the mix never opens, and tries again at the next start', async () => {
    const before = getErrors().length;
    let open: (mixer: Mixer) => void = () => undefined;
    openMix.mockReturnValueOnce(
      new Promise<Mixer>((resolve) => {
        open = resolve;
      }),
    );
    let settled = false;
    void audio.start(2).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_SECONDS * 1000 - 100);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(settled).toBe(true);
    expect(audio.position()).toBeNull();
    expect(
      getErrors()
        .slice(before)
        .map((e) => e.message),
    ).toEqual(['The sound took too long to start, so the preview is playing without it.']);
    const late = fakeMixer(2 * RATE);
    open(late);
    await advance(1);
    expect(output.schedule).not.toHaveBeenCalled();
    expect(late.close).toHaveBeenCalled();
    expect(getErrors().length).toBe(before + 1);
    await audio.start(2);
    expect(openMix).toHaveBeenCalledTimes(2);
    expect(audio.position()).toBe(2);
  });

  it('gives up after a while when the first block never comes', async () => {
    const before = getErrors().length;
    const stalled = fakeMixer(2 * RATE);
    let give: (block: [Float32Array, Float32Array]) => void = () => undefined;
    stalled.next.mockReturnValueOnce(
      new Promise((resolve) => {
        give = resolve;
      }),
    );
    openMix.mockResolvedValueOnce(stalled);
    let settled = false;
    void audio.start(2).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_SECONDS * 1000 + 100);
    expect(settled).toBe(true);
    expect(audio.position()).toBeNull();
    expect(stalled.close).toHaveBeenCalled();
    expect(getErrors().length).toBe(before + 1);
    give([new Float32Array(4800), new Float32Array(4800)]);
    await advance(1);
    expect(output.schedule).not.toHaveBeenCalled();
    expect(audio.position()).toBeNull();
  });
});
