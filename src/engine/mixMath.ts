/** The level, from 0 to 1, below which {@link softClip} leaves a sample alone. */
export const SOFT_CLIP_KNEE = 0.9;

/** The largest double below 1. */
const LARGEST_BELOW_ONE = 1 - Number.EPSILON / 2;

/**
 * Keeps a sample inside -1 to 1 without the harshness of hard clipping: unchanged up to the
 * knee, then bent smoothly toward 1.
 *
 * @param sample - The sample.
 * @returns The sample, continuous and monotonic in the input, and always within -1 to 1.
 */
export function softClip(sample: number): number {
  const level = Math.abs(sample);
  if (level <= SOFT_CLIP_KNEE) {
    return sample;
  }
  const room = 1 - SOFT_CLIP_KNEE;
  const bent = SOFT_CLIP_KNEE + room * Math.tanh((level - SOFT_CLIP_KNEE) / room);
  // The tanh rounds to exactly 1 for a loud sample; stay just below 1, as the curve does.
  return Math.sign(sample) * Math.min(bent, LARGEST_BELOW_ONE);
}

/** The gain music is ducked to under speech. */
export const DUCK_FLOOR = 0.5;
/** The RMS of the voice over a 10 ms window above which it counts as speech. */
export const DUCK_THRESHOLD = 0.02;
/** How long the music takes to duck from 1 to `DUCK_FLOOR`, in seconds. */
export const DUCK_ATTACK_SECONDS = 0.15;
/** How long the music takes to return from `DUCK_FLOOR` to 1, in seconds. */
export const DUCK_RELEASE_SECONDS = 0.6;

/** The length of one window the voice is measured over, in seconds. */
const WINDOW_SECONDS = 0.01;

/** Follows the voice and says how far to turn the music down. */
export interface Ducker {
  /**
   * Finds the gain of each frame of the next stretch of voice.
   *
   * @param voiceLeft - The left channel of the voice.
   * @param voiceRight - The right channel, as long as the left.
   * @returns One gain per frame, from 1 (no speech) down to `DUCK_FLOOR`. State carries across
   *   calls, so the gains do not depend on how the voice is split into pieces.
   */
  gains(voiceLeft: Float32Array, voiceRight: Float32Array): Float32Array;
}

/**
 * Makes a ducker. It measures the RMS of the mono voice over consecutive 10 ms windows; a window
 * above `DUCK_THRESHOLD` aims the gain at `DUCK_FLOOR` and any other at 1, and the gain moves
 * linearly toward its aim, at the attack rate downward and the release rate upward. A window's
 * aim takes hold from the frame after the window ends.
 *
 * @param sampleRate - The sample rate in Hz.
 * @returns A new ducker, at gain 1 with no window started.
 */
export function createDucker(sampleRate: number): Ducker {
  const windowFrames = Math.max(1, Math.round(sampleRate * WINDOW_SECONDS));
  const down = (1 - DUCK_FLOOR) / DUCK_ATTACK_SECONDS / sampleRate;
  const up = (1 - DUCK_FLOOR) / DUCK_RELEASE_SECONDS / sampleRate;
  let sumSquares = 0;
  let inWindow = 0;
  let aim = 1;
  let gain = 1;
  return {
    gains(voiceLeft, voiceRight) {
      const out = new Float32Array(voiceLeft.length);
      for (let i = 0; i < voiceLeft.length; i += 1) {
        const mono = ((voiceLeft[i] ?? 0) + (voiceRight[i] ?? 0)) / 2;
        sumSquares += mono * mono;
        inWindow += 1;
        // The gain of this frame follows the aim from the windows that ended before it.
        gain = gain > aim ? Math.max(aim, gain - down) : Math.min(aim, gain + up);
        out[i] = gain;
        if (inWindow === windowFrames) {
          aim = Math.sqrt(sumSquares / windowFrames) > DUCK_THRESHOLD ? DUCK_FLOOR : 1;
          sumSquares = 0;
          inWindow = 0;
        }
      }
      return out;
    },
  };
}
