import type { Input, InputAudioTrack } from 'mediabunny';
import { recordError } from '../platform/errorLog';
import type { MediaAccess } from '../platform/storage';
import { mixParts } from '../project/mix';
import type { MediaEntry, Project } from '../project/schema';
import { totalDuration } from '../project/timeline';
import { EXPORT_SAMPLE_RATE } from './capabilities';
import type { AudioOutput } from './audioOutput';
import { openSound, soundingMedia, soundRange } from './exportMedia';
import { openMediaInput } from './mediaSource';
import { createMixer, type Mixer } from './mixer';

/** How much mixed sound, in seconds, is kept scheduled ahead of the clock while running. */
export const AHEAD_SECONDS = 0.6;

/** How long after `now()`, in seconds, the first block of a start plays. */
export const START_LEAD_SECONDS = 0.05;

/**
 * How long, in seconds, a start may take to schedule its first block (opening the sounds and
 * decoding included) before it gives up and the preview plays without sound.
 */
export const START_TIMEOUT_SECONDS = 3;

/**
 * How long, in seconds, what a running mix plays must stay unchanged before the mix is rebuilt
 * for it: a drag or trim that changes the sound rebuilds once it settles, not on every move.
 */
export const REBUILD_SETTLE_SECONDS = 0.15;

/** How long, in milliseconds, the device may take to start the sound before the start gives up. */
const RESUME_TIMEOUT_MS = 1000;

/** How often, in milliseconds, the sound scheduled ahead is topped up while running. */
const PUMP_INTERVAL_MS = 50;

/**
 * The preview's sound: the project's mix, decoded ahead by the mixer and scheduled on an
 * {@link AudioOutput}, whose clock the preview then follows.
 */
export interface PreviewAudio {
  /**
   * Shows a project, or a new version of it after an edit. While running, a change of `mix` only
   * changes the mixer's settings, at once; a change of what is heard (the mix parts, or the
   * timeline's length) rebuilds the mix from the time heard, once what is heard has stayed
   * unchanged for `REBUILD_SETTLE_SECONDS` (the mix playing meanwhile, so a drag is not silent);
   * before the first block is scheduled it rebuilds at once. A change only to what is seen does
   * neither. A stop, a start or a project that sounds as the mix again drops a waiting rebuild.
   *
   * @param project - The project, or `null`.
   */
  setProject(project: Project | null): void;
  /**
   * Sets how each media file is read, by media id. While running, a change for a media the mix
   * uses rebuilds the mix from the time heard.
   *
   * @param access - The access of every media that can be read.
   */
  setAccess(access: ReadonlyMap<string, MediaAccess>): void;
  /**
   * Starts the mix at a timeline time; call it inside the tap, where a web view lets sound start.
   * When the device refuses or does not answer within a second, no block is scheduled within
   * `START_TIMEOUT_SECONDS`, or decoding fails, the sound stops itself and the error is recorded
   * and told to the `onError` listeners; the next start tries again.
   *
   * @param time - The timeline time, in seconds.
   * @returns A promise settled once sound is scheduled (after any rebuild made meanwhile), or as
   *   soon as it cannot start, ends or is stopped; it never rejects. Once it settles, `position()`
   *   is never below `time` while this start runs.
   */
  start(time: number): Promise<void>;
  /** Stops the sound: clears what is scheduled, ends the decoding and ends any hold. */
  stop(): void;
  /**
   * Holds the sound while the picture waits: the output's clock stops. During a start, before the
   * device has started, the hold is kept and the clock is stopped only once the device has
   * started: a web view such as Chromium leaves a start pending for ever when it is stopped
   * straight after being asked to start. Nothing happens when no sound runs.
   */
  hold(): void;
  /** Releases a hold: the output's clock runs on. A hold not yet applied is dropped. */
  release(): void;
  /**
   * Tells the timeline time being heard now.
   *
   * @returns `startTime + (now − startClock)`, never before the start time; `null` before the
   *   first block is scheduled, after `stop`, and when no sound runs.
   */
  position(): number | null;
  /**
   * Calls a listener when the sound has a problem a person should know of: a media's sound cannot
   * be opened, the device does not let the sound start, decoding fails, or the sound takes longer
   * than `START_TIMEOUT_SECONDS` to start. Each problem is told once, as the sentence also kept in
   * the diagnostics log.
   *
   * @param listener - Called with the problem, as a sentence.
   * @returns A function that removes the listener.
   */
  onError(listener: (message: string) => void): () => void;
  /**
   * Stops the sound and releases every input it opened, and forgets its listeners. The output is
   * the caller's to close.
   */
  dispose(): void;
}

/**
 * The seam tests replace: builds the mixer for a project from a frame.
 *
 * @param project - The project.
 * @param access - How each media file is read, by media id.
 * @param fromFrame - The 48 kHz frame of the timeline to start at.
 * @returns The mixer, or `null` when the project has no sound.
 */
export type OpenMix = (
  project: Project,
  access: ReadonlyMap<string, MediaAccess>,
  fromFrame: number,
) => Promise<Mixer | null>;

/** A media's sound as the preview keeps it open. */
interface OpenedSound {
  /** The input, disposed when the sound is dropped; `null` when it could not be opened. */
  input: Input | null;
  /** The decodable sound track, or `null` when there is none. */
  track: InputAudioTrack | null;
  /** The track's range, in media seconds, or `null` without a track. */
  range: { start: number; end: number } | null;
}

/**
 * Opens a media's sound for the preview. A failure is reported and leaves the media silent.
 *
 * @param media - The media entry.
 * @param access - How its file is read.
 * @param report - Records and tells a problem.
 * @returns The opened sound; it never rejects.
 */
async function openPreviewSound(
  media: MediaEntry,
  access: MediaAccess,
  report: (message: string) => void,
): Promise<OpenedSound> {
  let input: Input | null = null;
  try {
    input = openMediaInput(access);
    const track = await openSound(media, input);
    return { input, track, range: track && (await soundRange(track)) };
  } catch (error) {
    report(`The preview cannot play the sound of "${media.name}": ${messageOf(error)}`);
    return { input, track: null, range: null };
  }
}

/**
 * Turns a thrown value into a sentence.
 *
 * @param error - Whatever was thrown.
 * @returns Its message.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The inputs the preview keeps open, and the mixer built from them. */
interface SoundCache {
  /** Builds the mixer, opening the sound of each media it lacks. */
  openMix: OpenMix;
  /** Disposes the inputs of media whose access changed or is gone. */
  prune: (access: ReadonlyMap<string, MediaAccess>) => void;
  /** Disposes every input. */
  dispose: () => void;
}

/**
 * Keeps one input per sounding media open while its access is unchanged, with its sound range,
 * and builds the preview's mixer from them.
 *
 * @param report - Records and tells a sound that cannot be opened; once per media and access.
 * @returns The cache.
 */
function createSoundCache(report: (message: string) => void): SoundCache {
  const cache = new Map<string, { access: MediaAccess; opened: Promise<OpenedSound> }>();
  const drop = (mediaId: string): void => {
    const entry = cache.get(mediaId);
    cache.delete(mediaId);
    void entry?.opened.then(({ input }) => input?.dispose());
  };
  const prune = (access: ReadonlyMap<string, MediaAccess>): void => {
    for (const [mediaId, entry] of [...cache]) {
      if (access.get(mediaId) !== entry.access) {
        drop(mediaId);
      }
    }
  };
  const openMix: OpenMix = async (project, access, fromFrame) => {
    prune(access);
    const sounding = soundingMedia(project);
    const wanted = project.media.filter((m) => m.kind !== 'image' && sounding.has(m.id));
    const opened = await Promise.all(
      wanted.map(async (media) => {
        const file = access.get(media.id);
        if (!file) {
          // A missing file is silent; the missing-media notice already tells the person.
          return null;
        }
        let entry = cache.get(media.id);
        if (!entry) {
          entry = { access: file, opened: openPreviewSound(media, file, report) };
          cache.set(media.id, entry);
        }
        return { mediaId: media.id, ...(await entry.opened) };
      }),
    );
    const tracks = new Map<string, InputAudioTrack>();
    const ranges = new Map<string, { start: number; end: number }>();
    for (const sound of opened) {
      if (sound?.track && sound.range) {
        tracks.set(sound.mediaId, sound.track);
        ranges.set(sound.mediaId, sound.range);
      }
    }
    const parts = mixParts(project, ranges);
    if (parts.length === 0) {
      return null;
    }
    return createMixer({
      parts,
      tracks,
      settings: project.mix,
      totalFrames: Math.round(totalDuration(project.segments) * EXPORT_SAMPLE_RATE),
      fromFrame,
    });
  };
  return {
    openMix,
    prune,
    dispose: () => {
      for (const mediaId of [...cache.keys()]) {
        drop(mediaId);
      }
    },
  };
}

/**
 * Describes what a project's mix plays, apart from its settings: the timeline's length and the
 * mix parts as planned before they are cut to each media's sound (which depends only on the
 * media, read the same way while its access is unchanged). Two projects with the same key sound
 * the same at the same settings; an edit that changes only what is seen (an overlay's box, a
 * clip's reframe, a text) keeps the key.
 *
 * @param project - The project.
 * @returns The key, as text.
 */
function soundKey(project: Project): string {
  const unbounded = { start: -Infinity, end: Infinity };
  const parts = mixParts(project, new Map(project.media.map((m) => [m.id, unbounded])));
  return JSON.stringify([totalDuration(project.segments), parts]);
}

/**
 * Waits for the output to start, at most a second.
 *
 * @param output - The output; its `resume` is called at once, inside the caller's tap.
 * @returns `true` once started; `false` when refused or not answered in time.
 */
function resumeWithin(output: AudioOutput): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, RESUME_TIMEOUT_MS);
  });
  const resumed = output.resume().catch(() => false);
  return Promise.race([resumed, late]).finally(() => {
    clearTimeout(timer);
  });
}

/** One run of the sound, from a start or a rebuild until it is stopped or replaced. */
interface Run {
  /** The timeline time heard at `startClock`. */
  startTime: number;
  /** The frame of `startTime`, from which every block's clock time is counted. */
  startFrame: number;
  /** The output clock time at which `startTime` is heard; `null` until the first block. */
  startClock: number | null;
  /** The frame the mixer starts at: `startFrame`, or later after a rebuild. */
  fromFrame: number;
  /** Whether the output started; shared by the runs a rebuild makes from one start. */
  resumed: Promise<boolean>;
  /**
   * How `resumed` settled: `null` while pending, then whether the output started. Shared with it.
   */
  device: { started: boolean | null };
  /**
   * Settles the promise `start` returned: once sound is scheduled, or the sound has ended or
   * stopped. Shared by the runs a rebuild makes from one start, so a rebuild before the first
   * block does not settle it early. Safe to call more than once.
   */
  settle: () => void;
  /** The project the mixer was built from; `null` until it is being built. */
  mixed: Project | null;
  /** The {@link soundKey} of `mixed`; `null` with it. */
  mixedKey: string | null;
  /** The mixer, once built. */
  mixer: Mixer | null;
  /** Whether a block is being mixed, so that two never run at once. */
  pumping: boolean;
  /** Whether the mixer has given its last block. */
  ended: boolean;
  /** The next top-up. */
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * Makes the preview's sound. It plays the same mix as the export: `mixParts` and `createMixer`,
 * from the time asked, with every part of the project that sounds.
 *
 * @param output - Where the sound plays.
 * @param openMix - Builds the mixer; by default from inputs kept open per media while its access
 *   is unchanged, disposed with the preview audio.
 * @returns The preview audio; the caller disposes it.
 */
export function createPreviewAudio(output: AudioOutput, openMix?: OpenMix): PreviewAudio {
  const errorListeners = new Set<(message: string) => void>();
  /**
   * Records a problem in the diagnostics log and tells the listeners.
   *
   * @param message - The problem, as a sentence.
   */
  const report = (message: string): void => {
    recordError(message);
    for (const listener of [...errorListeners]) {
      listener(message);
    }
  };
  let sounds: SoundCache | null = null;
  let open: OpenMix;
  if (openMix) {
    open = openMix;
  } else {
    sounds = createSoundCache(report);
    open = sounds.openMix;
  }
  let project: Project | null = null;
  let access: ReadonlyMap<string, MediaAccess> = new Map();
  /** The run now playing; any other run is stale, and nothing it mixes is scheduled. */
  let current: Run | null = null;
  /** Whether the caller holds the sound. */
  let held = false;
  /** Whether the output's clock was stopped for the hold. */
  let suspended = false;
  /** The rebuild waiting for the edits to settle, or `null`. */
  let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  /** The {@link soundKey} the waiting rebuild is for; `null` with it. */
  let rebuildKey: string | null = null;
  let disposed = false;

  /** Drops a rebuild that waits for the edits to settle. */
  const cancelRebuild = (): void => {
    if (rebuildTimer !== null) {
      clearTimeout(rebuildTimer);
      rebuildTimer = null;
    }
    rebuildKey = null;
  };

  /**
   * Brings the output in line with the hold: stops its clock for a hold, or runs it again once
   * the hold is released. Nothing is done until the device has started the current run, so that
   * a start is never stopped while it is pending.
   */
  const applyHold = (): void => {
    if (current?.device.started !== true) {
      return;
    }
    if (held && !suspended) {
      suspended = true;
      void output.suspend();
    } else if (!held && suspended) {
      suspended = false;
      void output.resume();
    }
  };

  /**
   * Tells the clock time at which a frame of the timeline is heard.
   *
   * @param run - The run.
   * @param startClock - Its start clock.
   * @param frame - The frame.
   * @returns The clock time, counted in whole frames from the start, so no rounding piles up.
   */
  const clockOf = (run: Run, startClock: number, frame: number): number =>
    startClock + (frame - run.startFrame) / EXPORT_SAMPLE_RATE;

  /**
   * Ends a run's decoding and top-ups. Its mixer's `close` is not awaited: a block still being
   * mixed is dropped when it arrives.
   *
   * @param run - The run.
   */
  const retire = (run: Run): void => {
    if (run.timer !== null) {
      clearTimeout(run.timer);
      run.timer = null;
    }
    const mixer = run.mixer;
    run.mixer = null;
    void mixer?.close().catch(() => undefined);
  };

  const stop = (): void => {
    cancelRebuild();
    const run = current;
    current = null;
    // The output's clock may stay stopped: the next start runs it again.
    held = false;
    suspended = false;
    if (run) {
      retire(run);
      output.clear();
      run.settle();
    }
  };

  /**
   * Stops the sound because it failed, and records why. A stale run's failure is ignored.
   *
   * @param run - The run that failed.
   * @param error - Why.
   */
  const fail = (run: Run, error: unknown): void => {
    if (current !== run) {
      return;
    }
    stop();
    report(`The preview's sound stopped: ${messageOf(error)}`);
  };

  /**
   * Mixes and schedules blocks until `AHEAD_SECONDS` of sound is ahead of the clock, then asks
   * for the next top-up.
   *
   * @param run - The run.
   * @throws Whatever the mixer throws.
   */
  const pump = async (run: Run): Promise<void> => {
    if (run.pumping) {
      return;
    }
    run.pumping = true;
    try {
      while (current === run && run.mixer !== null && !run.ended) {
        const mixer = run.mixer;
        const from = mixer.position;
        if (
          run.startClock !== null &&
          clockOf(run, run.startClock, from) - output.now() >= AHEAD_SECONDS
        ) {
          break;
        }
        const block = await mixer.next();
        if (current !== run) {
          // Stopped or replaced while mixing: this block is never heard.
          return;
        }
        if (block === null) {
          run.ended = true;
          break;
        }
        run.startClock ??= output.now() + START_LEAD_SECONDS;
        output.schedule(block[0], block[1], clockOf(run, run.startClock, from));
      }
    } finally {
      run.pumping = false;
    }
    if (current === run && (run.startClock !== null || run.ended)) {
      // Sound is scheduled, or the mix has nothing more to give.
      run.settle();
    }
    if (current === run && !run.ended) {
      run.timer = setTimeout(() => {
        run.timer = null;
        pump(run).catch((error: unknown) => {
          fail(run, error);
        });
      }, PUMP_INTERVAL_MS);
    }
  };

  /**
   * Waits for the output, builds the run's mixer and fills the sound ahead.
   *
   * @param run - The run.
   * @returns A promise settled once the run's first fill is done, or it failed or was replaced;
   *   it never rejects. The promise `start` gives is settled through `run.settle` instead.
   */
  const begin = async (run: Run): Promise<void> => {
    try {
      if (!(await run.resumed)) {
        throw new Error('The device did not let the sound start.');
      }
      if (current !== run) {
        return;
      }
      if (project === null) {
        stop();
        return;
      }
      const mixed = project;
      run.mixed = mixed;
      run.mixedKey = soundKey(mixed);
      const mixer = await open(mixed, access, run.fromFrame);
      if (current !== run) {
        void mixer?.close().catch(() => undefined);
        return;
      }
      if (mixer === null) {
        // Nothing in the project sounds: the picture runs on its own clock.
        stop();
        return;
      }
      run.mixer = mixer;
      if (run.mixed.mix !== mixed.mix) {
        // The volumes changed while the mixer was being built.
        mixer.setSettings(run.mixed.mix);
      }
      await pump(run);
    } catch (error) {
      fail(run, error);
    }
  };

  /**
   * Replaces the running mix by one built from the project and media as they are now, from the
   * time that will be heard when its first block plays, keeping the clock of the run before.
   *
   * @param run - The run to replace.
   */
  const rebuild = (run: Run): void => {
    cancelRebuild();
    const { startClock } = run;
    let fromFrame = run.fromFrame;
    if (startClock !== null) {
      const at = output.now() + START_LEAD_SECONDS;
      fromFrame = Math.round((run.startTime + Math.max(0, at - startClock)) * EXPORT_SAMPLE_RATE);
    }
    retire(run);
    output.clear();
    const next: Run = {
      startTime: run.startTime,
      startFrame: run.startFrame,
      startClock,
      fromFrame,
      resumed: run.resumed,
      device: run.device,
      settle: run.settle,
      mixed: null,
      mixedKey: null,
      mixer: null,
      pumping: false,
      ended: false,
      timer: null,
    };
    current = next;
    void begin(next);
  };

  return {
    setProject(next) {
      project = next;
      const run = current;
      if (!run?.mixed) {
        // Not running, or the mix is not built yet: it is built from the latest project.
        return;
      }
      if (next === null) {
        stop();
        return;
      }
      if (run.mixed.mix !== next.mix) {
        // The volumes change at once, even while a rebuild waits.
        run.mixer?.setSettings(next.mix);
      }
      const key = soundKey(next);
      if (key === run.mixedKey) {
        // Sounds as the mix does: any rebuild waiting is no longer needed.
        cancelRebuild();
        run.mixed = next;
      } else if (run.startClock === null) {
        // Nothing is heard yet: the start waits for the rebuilt mix.
        rebuild(run);
      } else {
        if (run.mixed.mix !== next.mix) {
          // The mix keeps its project, as its key does, with the volumes now applied.
          run.mixed = { ...run.mixed, mix: next.mix };
        }
        if (key !== rebuildKey) {
          // What is heard changed again: the mix plays on, and the rebuild waits from now.
          cancelRebuild();
          rebuildKey = key;
          rebuildTimer = setTimeout(() => {
            rebuildTimer = null;
            rebuildKey = null;
            const playing = current;
            if (playing?.mixed && project && soundKey(project) !== playing.mixedKey) {
              rebuild(playing);
            }
          }, REBUILD_SETTLE_SECONDS * 1000);
        }
      }
    },

    setAccess(next) {
      const before = access;
      access = next;
      const run = current;
      if (run?.mixed?.media.some((m) => before.get(m.id) !== next.get(m.id))) {
        rebuild(run);
      }
      sounds?.prune(next);
    },

    start(time) {
      stop();
      if (disposed || project === null) {
        return Promise.resolve();
      }
      const startFrame = Math.round(time * EXPORT_SAMPLE_RATE);
      let resolveStarted: () => void = () => undefined;
      const started = new Promise<void>((resolve) => {
        resolveStarted = resolve;
      });
      // A first block not scheduled in time (opening or decoding stalled): play without sound.
      const timer = setTimeout(() => {
        if (current?.settle === settle && current.startClock === null) {
          stop();
          report('The sound took too long to start, so the preview is playing without it.');
        }
      }, START_TIMEOUT_SECONDS * 1000);
      const settle = (): void => {
        clearTimeout(timer);
        resolveStarted();
      };
      // Called now, inside the caller's tap.
      const resumed = resumeWithin(output);
      const device: Run['device'] = { started: null };
      const run: Run = {
        startTime: time,
        startFrame,
        startClock: null,
        fromFrame: startFrame,
        resumed,
        device,
        settle,
        mixed: null,
        mixedKey: null,
        mixer: null,
        pumping: false,
        ended: false,
        timer: null,
      };
      current = run;
      // Registered before `begin` waits on it, so a hold made meanwhile applies first.
      void resumed.then((ok) => {
        device.started = ok;
        applyHold();
      });
      void begin(run);
      return started;
    },

    stop,

    hold() {
      if (current !== null && !held) {
        held = true;
        applyHold();
      }
    },

    release() {
      if (held) {
        held = false;
        applyHold();
      }
    },

    position() {
      const run = current;
      const startClock = run?.startClock ?? null;
      if (run === null || startClock === null) {
        return null;
      }
      return run.startTime + Math.max(0, output.now() - startClock);
    },

    onError(listener) {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },

    dispose() {
      disposed = true;
      stop();
      sounds?.dispose();
      project = null;
      errorListeners.clear();
    },
  };
}
