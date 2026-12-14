import type { Segment } from '../project/schema';
import { EPSILON } from '../project/timeline';

/**
 * One step of an export's sound, in timeline order: copy part of a media's sound, or add silence.
 * `sourceStart` and `sourceEnd` are times in the media, in seconds.
 */
export type AudioStep =
  | { kind: 'copy'; mediaId: string; sourceStart: number; sourceEnd: number }
  | { kind: 'silence'; seconds: number };

/**
 * Plans an export's sound clip by clip, from each clip's own media: the part of the clip that the
 * media's sound covers is copied, and the rest of the clip is silence. Adjacent silences are
 * merged, and steps shorter than a nanosecond are left out.
 *
 * @param segments - The Video row's clips, in order.
 * @param audio - Each media's decodable sound, from its sound track's first timestamp to its end,
 * in seconds. A media with no sound track, or one this device cannot decode, is absent.
 * @returns The steps, whose lengths add up to the timeline's length.
 */
export function audioSteps(
  segments: readonly Segment[],
  audio: ReadonlyMap<string, { start: number; end: number }>,
): AudioStep[] {
  const steps: AudioStep[] = [];
  const addSilence = (seconds: number): void => {
    if (seconds <= EPSILON) {
      return;
    }
    const last = steps.at(-1);
    if (last?.kind === 'silence') {
      last.seconds += seconds;
    } else {
      steps.push({ kind: 'silence', seconds });
    }
  };
  for (const segment of segments) {
    const range = audio.get(segment.mediaId);
    const start = range ? Math.max(segment.sourceStart, range.start) : segment.sourceEnd;
    const end = range ? Math.min(segment.sourceEnd, range.end) : segment.sourceEnd;
    if (end - start <= EPSILON) {
      addSilence(segment.sourceEnd - segment.sourceStart);
      continue;
    }
    addSilence(start - segment.sourceStart);
    steps.push({ kind: 'copy', mediaId: segment.mediaId, sourceStart: start, sourceEnd: end });
    addSilence(segment.sourceEnd - end);
  }
  return steps;
}

/**
 * Gives the running frame count at which each step ends, so every step is trimmed or padded to
 * end exactly there and cuts add no drift.
 *
 * @param steps - The steps, from {@link audioSteps}.
 * @param sampleRate - The output sample rate in hertz.
 * @param totalSeconds - The timeline's length, used as the last step's end when given, so that
 * rounding in the sum cannot move it.
 * @returns For each step, `round(end × sampleRate)`, where `end` is its end on the timeline.
 */
export function stepEndFrames(
  steps: readonly AudioStep[],
  sampleRate: number,
  totalSeconds?: number,
): number[] {
  let end = 0;
  return steps.map((step, index) => {
    end += step.kind === 'copy' ? step.sourceEnd - step.sourceStart : step.seconds;
    const seconds = index === steps.length - 1 && totalSeconds !== undefined ? totalSeconds : end;
    return Math.round(seconds * sampleRate);
  });
}

/**
 * Finds the frames of a decoded sound sample that lie in a time range.
 *
 * @param timestamp - When the sample starts, in seconds.
 * @param sampleRate - Its sample rate in hertz.
 * @param frames - How many frames it has.
 * @param start - The range's start, in seconds.
 * @param end - The range's end, in seconds.
 * @returns The first frame kept and the frame after the last; `{ from: 0, to: 0 }` when none is.
 */
export function sliceFrames(
  timestamp: number,
  sampleRate: number,
  frames: number,
  start: number,
  end: number,
): { from: number; to: number } {
  const clamp = (value: number): number => Math.min(frames, Math.max(0, value));
  const from = clamp(Math.round((start - timestamp) * sampleRate));
  const to = clamp(Math.round((end - timestamp) * sampleRate));
  return to > from ? { from, to } : { from: 0, to: 0 };
}

/** The weight of the centre and surround channels in a 5.1 mix-down, as in ITU-R BS.775. */
const MIX_WEIGHT = Math.SQRT1_2;

/** The weight of each extra channel, beyond the first two, in other mix-downs. */
const EXTRA_WEIGHT = 0.5;

/**
 * Turns decoded sound of any channel count into stereo: stereo is kept, mono is copied to both
 * sides, 5.1 (L, R, C, LFE, SL, SR) is mixed down without its low-frequency channel, and any other
 * count keeps its first two channels as left and right with the rest shared equally between them.
 * Mixes are scaled so that full-scale input stays within full scale.
 *
 * @param planes - One array of samples per channel, all the same length.
 * @returns The left and right channels; for stereo input, the input arrays themselves.
 */
export function toStereo(planes: readonly Float32Array[]): [Float32Array, Float32Array] {
  const [first = new Float32Array(0), second] = planes;
  if (planes.length <= 1 || !second) {
    return [first, first.slice()];
  }
  if (planes.length === 2) {
    return [first, second];
  }
  const length = first.length;
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  if (planes.length === 6) {
    const [, , centre, , surroundLeft, surroundRight] = planes;
    const scale = 1 / (1 + 2 * MIX_WEIGHT);
    for (let i = 0; i < length; i++) {
      const c = MIX_WEIGHT * (centre?.[i] ?? 0);
      left[i] = ((first[i] ?? 0) + c + MIX_WEIGHT * (surroundLeft?.[i] ?? 0)) * scale;
      right[i] = ((second[i] ?? 0) + c + MIX_WEIGHT * (surroundRight?.[i] ?? 0)) * scale;
    }
    return [left, right];
  }
  const rest = planes.slice(2);
  const scale = 1 / (1 + EXTRA_WEIGHT * rest.length);
  for (let i = 0; i < length; i++) {
    let shared = 0;
    for (const plane of rest) {
      shared += plane[i] ?? 0;
    }
    left[i] = ((first[i] ?? 0) + EXTRA_WEIGHT * shared) * scale;
    right[i] = ((second[i] ?? 0) + EXTRA_WEIGHT * shared) * scale;
  }
  return [left, right];
}

/** Converts stereo sound from one sample rate to another, piece by piece. */
export interface StereoResampler {
  /**
   * Converts the next piece of input. Output frames that need input not yet given wait for the
   * next piece, so pieces of any size give the same output as the whole input at once.
   *
   * @param left - The left channel.
   * @param right - The right channel, as long as `left`.
   * @returns The output frames now ready, left and right.
   */
  push(left: Float32Array, right: Float32Array): [Float32Array, Float32Array];
  /**
   * Ends the input: the output frames that fall after the last input frame, but before where the
   * next one would be, hold its value.
   *
   * @returns The remaining output frames, left and right.
   */
  flush(): [Float32Array, Float32Array];
}

/**
 * Makes a resampler that converts by linear interpolation, carrying its position across pieces.
 * Output frame `j` is the input at position `j × inputRate / outputRate`, computed exactly in
 * whole numbers, so it does not drift over long inputs.
 *
 * @param inputRate - The input sample rate in hertz.
 * @param outputRate - The output sample rate in hertz.
 * @returns The resampler.
 */
export function createResampler(inputRate: number, outputRate: number): StereoResampler {
  /** The index of the next output frame. */
  let next = 0;
  /** The index of the first input frame of the piece being converted. */
  let offset = 0;
  /** The last input frame of the previous piece, which the next piece interpolates from. */
  let previous: [number, number] | null = null;

  const run = (
    left: Float32Array,
    right: Float32Array,
    holdLast: boolean,
  ): [Float32Array, Float32Array] => {
    // Input frame `k` (counted from the start) is the previous piece's last frame when
    // k = offset - 1, and left[k - offset] within this piece.
    const first = previous === null ? offset : offset - 1;
    const last = offset + left.length - 1;
    const at = (channel: 0 | 1, k: number): number => {
      if (k < offset) {
        return previous?.[channel] ?? 0;
      }
      return (channel === 0 ? left : right)[k - offset] ?? 0;
    };
    const outLeft: number[] = [];
    const outRight: number[] = [];
    for (;;) {
      const scaled = next * inputRate;
      const index = Math.floor(scaled / outputRate);
      const fraction = (scaled % outputRate) / outputRate;
      if (index < first || index > last || (fraction > 0 && index + 1 > last && !holdLast)) {
        break;
      }
      const upper = Math.min(index + 1, last);
      outLeft.push(at(0, index) + (at(0, upper) - at(0, index)) * fraction);
      outRight.push(at(1, index) + (at(1, upper) - at(1, index)) * fraction);
      next++;
    }
    if (left.length > 0) {
      previous = [left[left.length - 1] ?? 0, right[right.length - 1] ?? 0];
      offset += left.length;
    }
    return [Float32Array.from(outLeft), Float32Array.from(outRight)];
  };

  return {
    push: (left, right) => run(left, right, false),
    flush: () => run(new Float32Array(0), new Float32Array(0), true),
  };
}
