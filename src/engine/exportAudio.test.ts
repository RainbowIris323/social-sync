import { describe, expect, it } from 'vitest';
import { defaultReframe } from '../project/reframe';
import type { Segment } from '../project/schema';
import {
  type AudioStep,
  audioSteps,
  createResampler,
  sliceFrames,
  stepEndFrames,
  toStereo,
} from './exportAudio';

const REFRAME = defaultReframe({ width: 1920, height: 1080 });

/**
 * Makes a clip.
 *
 * @param id - Its id.
 * @param mediaId - Its media.
 * @param sourceStart - Where it starts in the media, in seconds.
 * @param sourceEnd - Where it ends in the media, in seconds.
 * @returns The clip.
 */
function clip(id: string, mediaId: string, sourceStart: number, sourceEnd: number): Segment {
  return { id, mediaId, sourceStart, sourceEnd, reframe: REFRAME };
}

const copy = (mediaId: string, sourceStart: number, sourceEnd: number): AudioStep => ({
  kind: 'copy',
  mediaId,
  sourceStart,
  sourceEnd,
});
const silence = (seconds: number): AudioStep => ({ kind: 'silence', seconds });

describe('audioSteps', () => {
  const twoClips = [clip('s1', 'm1', 2, 5), clip('s2', 'm1', 8, 10)];

  it('copies the sound a clip has and fills the rest with silence', () => {
    expect(audioSteps(twoClips, new Map([['m1', { start: 0, end: 9 }]]))).toEqual([
      copy('m1', 2, 5),
      copy('m1', 8, 9),
      silence(1),
    ]);
  });

  it('merges adjacent silences', () => {
    expect(audioSteps(twoClips, new Map())).toEqual([silence(5)]);
  });

  it('pads sound that starts late', () => {
    expect(audioSteps(twoClips, new Map([['m1', { start: 3, end: 20 }]]))).toEqual([
      silence(1),
      copy('m1', 3, 5),
      copy('m1', 8, 10),
    ]);
  });

  it('uses each clip’s own media', () => {
    const clips = [clip('s1', 'm1', 2, 5), clip('s2', 'm2', 0, 2)];
    expect(audioSteps(clips, new Map([['m1', { start: 0, end: 10 }]]))).toEqual([
      copy('m1', 2, 5),
      silence(2),
    ]);
    expect(
      audioSteps(
        clips,
        new Map([
          ['m1', { start: 0, end: 10 }],
          ['m2', { start: 0, end: 8 }],
        ]),
      ),
    ).toEqual([copy('m1', 2, 5), copy('m2', 0, 2)]);
  });

  it('follows the clips’ order, not the media’s', () => {
    const clips = [clip('s1', 'm1', 8, 10), clip('s2', 'm1', 2, 5)];
    expect(audioSteps(clips, new Map([['m1', { start: 0, end: 10 }]]))).toEqual([
      copy('m1', 8, 10),
      copy('m1', 2, 5),
    ]);
  });
});

describe('stepEndFrames', () => {
  it('gives each step’s end as a rounded running frame count', () => {
    expect(
      stepEndFrames([copy('m1', 0, 1 / 3), silence(1 / 3), copy('m1', 0, 1 / 3)], 48_000),
    ).toEqual([16_000, 32_000, 48_000]);
    expect(stepEndFrames([silence(0.1), copy('m1', 2, 2.3000001)], 44_100)).toEqual([
      4_410, 17_640,
    ]);
  });

  it('ends exactly at the given total', () => {
    // 0.1 + 0.2 is 0.30000000000000004 in floating point.
    expect(stepEndFrames([silence(0.1), silence(0.2)], 48_000, 0.3)).toEqual([4_800, 14_400]);
  });
});

describe('sliceFrames', () => {
  it('keeps the frames of a decoded sample that lie in a range', () => {
    // 1024 frames at 48 kHz from 0.99 s: 480 frames before 1 s, then 544 inside.
    expect(sliceFrames(0.99, 48_000, 1_024, 1, 5)).toEqual({ from: 480, to: 1_024 });
    expect(sliceFrames(4.99, 48_000, 1_024, 1, 5)).toEqual({ from: 0, to: 480 });
    expect(sliceFrames(2, 48_000, 1_024, 1, 5)).toEqual({ from: 0, to: 1_024 });
  });

  it('keeps nothing outside the range', () => {
    expect(sliceFrames(5, 48_000, 1_024, 1, 5)).toEqual({ from: 0, to: 0 });
    expect(sliceFrames(0, 48_000, 1_024, 1, 5)).toEqual({ from: 0, to: 0 });
  });
});

describe('toStereo', () => {
  it('keeps stereo', () => {
    const left = Float32Array.of(0.1, 0.2);
    const right = Float32Array.of(-0.1, -0.2);
    const [l, r] = toStereo([left, right]);
    expect(Array.from(l)).toEqual(Array.from(left));
    expect(Array.from(r)).toEqual(Array.from(right));
  });

  it('duplicates mono', () => {
    const [l, r] = toStereo([Float32Array.of(0.5, -0.25)]);
    expect(Array.from(l)).toEqual([0.5, -0.25]);
    expect(Array.from(r)).toEqual([0.5, -0.25]);
  });

  it('mixes 5.1 down to two channels without the low-frequency channel', () => {
    // Order L, R, C, LFE, SL, SR, as WebCodecs decodes it.
    const planes = [1, 0, 1, 1, 1, 0].map((v) => Float32Array.of(v));
    const [l, r] = toStereo(planes);
    const k = Math.SQRT1_2;
    expect(l[0]).toBeCloseTo((1 + k + k) / (1 + 2 * k), 6);
    expect(r[0]).toBeCloseTo(k / (1 + 2 * k), 6);
  });

  it('mixes other channel counts down, staying within full scale', () => {
    const planes = [1, 1, 1, 1].map((v) => Float32Array.of(v));
    const [l, r] = toStereo(planes);
    expect(l[0]).toBeCloseTo(1, 6);
    expect(r[0]).toBeCloseTo(1, 6);
  });
});

describe('createResampler', () => {
  /**
   * Runs a signal through a resampler in pieces.
   *
   * @param rate - The input rate.
   * @param signal - The input, one channel (copied to both).
   * @param pieceSize - How many frames each push carries.
   * @returns The output's left channel.
   */
  function run(rate: number, signal: Float32Array, pieceSize: number): number[] {
    const resampler = createResampler(rate, 48_000);
    const out: number[] = [];
    for (let i = 0; i < signal.length; i += pieceSize) {
      const piece = signal.subarray(i, i + pieceSize);
      out.push(...resampler.push(piece, piece)[0]);
    }
    out.push(...resampler.flush()[0]);
    return out;
  }

  it('passes 48 kHz through unchanged', () => {
    const signal = Float32Array.from({ length: 100 }, (_, i) => i / 100);
    expect(run(48_000, signal, 7)).toEqual(Array.from(signal));
  });

  it('makes 48 000 frames of each second of 44.1 kHz, whatever the piece size', () => {
    const signal = new Float32Array(44_100).fill(0.5);
    for (const piece of [1_024, 1_000, 441, 1]) {
      const out = run(44_100, signal, piece);
      expect(Math.abs(out.length - 48_000)).toBeLessThanOrEqual(1);
    }
  });

  it('interpolates across pieces as if the input were one', () => {
    // A ramp stays a ramp: each output frame is the input value at its position.
    const signal = Float32Array.from({ length: 2_205 }, (_, i) => i);
    const whole = run(22_050, signal, signal.length);
    const pieces = run(22_050, signal, 333);
    expect(pieces).toEqual(whole);
    for (const [j, value] of whole.entries()) {
      expect(value).toBeCloseTo(Math.min((j * 22_050) / 48_000, 2_204), 3);
    }
  });

  it('keeps the pitch of a tone', () => {
    // 440 Hz at 44.1 kHz resampled to 48 kHz: still 440 zero-crossing pairs a second.
    const signal = Float32Array.from({ length: 44_100 }, (_, i) =>
      Math.sin((2 * Math.PI * 440 * i) / 44_100),
    );
    const out = run(44_100, signal, 1_024);
    let rising = 0;
    for (let i = 1; i < out.length; i++) {
      if ((out[i - 1] ?? 0) < 0 && (out[i] ?? 0) >= 0) {
        rising++;
      }
    }
    expect(Math.abs(rising - 440)).toBeLessThanOrEqual(1);
  });
});
