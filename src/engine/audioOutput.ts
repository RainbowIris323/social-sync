import { EXPORT_CHANNELS, EXPORT_SAMPLE_RATE } from './capabilities';

/** Where the preview's mixed sound is played: a clock, and blocks scheduled on it. */
export interface AudioOutput {
  /**
   * Tells the output's clock, which runs only while the output does.
   *
   * @returns The clock, in seconds.
   */
  now(): number;
  /**
   * Plays a 48 kHz stereo block at a clock time. A block whose time has passed plays at once,
   * from the frame that belongs to now, so later blocks stay in step.
   *
   * @param left - The left channel.
   * @param right - The right channel, as long as the left.
   * @param at - The clock time of its first frame, in seconds.
   */
  schedule(left: Float32Array, right: Float32Array, at: number): void;
  /** Stops everything scheduled. */
  clear(): void;
  /**
   * Starts the clock; call it inside a tap, where a web view lets sound start.
   *
   * @returns A promise of `false` when the device refuses; it never rejects.
   */
  resume(): Promise<boolean>;
  /**
   * Stops the clock, keeping what is scheduled.
   *
   * @returns A promise settled once stopped; it never rejects.
   */
  suspend(): Promise<void>;
  /** Stops everything and releases the device. */
  close(): void;
}

/** `navigator.audioSession`, which TypeScript's DOM types do not list yet. */
interface AudioSessionNavigator {
  /** The page's audio session, where the web view has one (Safari 16.4 and later). */
  audioSession?: {
    /** What the page's sound is for; `playback` is not silenced by an iPhone's silent switch. */
    type: string;
  };
}

/**
 * Makes the context, at 48 kHz where the browser allows it, else at the device's own rate (a
 * 48 kHz buffer is then resampled as it plays).
 *
 * @param context - The `AudioContext` constructor.
 * @returns The context, or `null` when none can be made.
 */
function makeContext(context: typeof AudioContext): AudioContext | null {
  try {
    return new context({ sampleRate: EXPORT_SAMPLE_RATE });
  } catch {
    try {
      return new context();
    } catch {
      return null;
    }
  }
}

/**
 * Makes the output on the Web Audio API. It sets `navigator.audioSession.type` to `playback`
 * where that exists, so an iPhone's silent switch does not mute the preview.
 *
 * @returns The output, or `null` when the web view has no Web Audio.
 */
export function createWebAudioOutput(): AudioOutput | null {
  const api = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
  const context = api ? makeContext(api) : null;
  if (!context) {
    return null;
  }
  const session = (navigator as Navigator & AudioSessionNavigator).audioSession;
  if (session) {
    try {
      session.type = 'playback';
    } catch {
      // An older audio session that refuses the type leaves the default; the preview still plays.
    }
  }
  const playing = new Set<AudioBufferSourceNode>();

  /**
   * Stops and forgets one scheduled block.
   *
   * @param node - The block's source.
   */
  const end = (node: AudioBufferSourceNode): void => {
    playing.delete(node);
    node.onended = null;
    try {
      node.stop();
    } catch {
      // Not started, or already stopped.
    }
    node.disconnect();
  };

  return {
    now: () => context.currentTime,
    schedule(left, right, at) {
      if (left.length === 0 || context.state === 'closed') {
        return;
      }
      const buffer = context.createBuffer(EXPORT_CHANNELS, left.length, EXPORT_SAMPLE_RATE);
      buffer.getChannelData(0).set(left);
      buffer.getChannelData(1).set(right);
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(context.destination);
      node.onended = () => {
        end(node);
      };
      playing.add(node);
      const now = context.currentTime;
      // Late: start now, from the frame that belongs to now.
      node.start(Math.max(at, now), Math.max(0, now - at));
    },
    clear() {
      for (const node of [...playing]) {
        end(node);
      }
    },
    resume: () =>
      context.resume().then(
        () => true,
        () => false,
      ),
    suspend: () =>
      context.suspend().then(
        () => undefined,
        () => undefined,
      ),
    close() {
      for (const node of [...playing]) {
        end(node);
      }
      context.close().catch(() => undefined);
    },
  };
}
