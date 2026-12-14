import { describe, expect, it } from 'vitest';
import {
  createDucker,
  DUCK_FLOOR,
  DUCK_RELEASE_SECONDS,
  softClip,
  SOFT_CLIP_KNEE,
} from './mixMath';

const RATE = 48_000;

/** A sine of the given amplitude for `seconds`, then silence up to `total` seconds. */
function tone(amplitude: number, seconds: number, total: number): Float32Array {
  const out = new Float32Array(Math.round(total * RATE));
  for (let i = 0; i < Math.round(seconds * RATE); i += 1) {
    out[i] = amplitude * Math.sin((2 * Math.PI * 440 * i) / RATE);
  }
  return out;
}

describe('softClip', () => {
  it('leaves samples up to the knee unchanged', () => {
    expect(softClip(0.5)).toBe(0.5);
    expect(softClip(SOFT_CLIP_KNEE)).toBe(SOFT_CLIP_KNEE);
    expect(softClip(-0.5)).toBe(-0.5);
  });

  it('keeps loud samples inside -1 to 1', () => {
    expect(softClip(3)).toBeLessThan(1);
    expect(softClip(-3)).toBeGreaterThan(-1);
    expect(softClip(3)).toBeGreaterThan(SOFT_CLIP_KNEE);
  });

  it('is continuous at the knee and monotonic', () => {
    expect(softClip(SOFT_CLIP_KNEE + 1e-9)).toBeCloseTo(SOFT_CLIP_KNEE, 8);
    let previous = softClip(-3);
    for (let x = -3; x <= 3; x += 0.001) {
      const y = softClip(x);
      expect(y).toBeGreaterThanOrEqual(previous);
      previous = y;
    }
  });
});

describe('createDucker', () => {
  it('stays at 1 for silence', () => {
    const silence = new Float32Array(RATE);
    const gains = createDucker(RATE).gains(silence, silence);
    expect(gains.every((g) => g === 1)).toBe(true);
  });

  it('reaches the floor 0.2 s into speech and returns to 1 0.7 s after it stops', () => {
    const voice = tone(0.25, 2, 3);
    const gains = createDucker(RATE).gains(voice, voice);
    expect(gains).toHaveLength(voice.length);
    expect(Math.abs((gains[Math.round(0.2 * RATE)] ?? 0) - DUCK_FLOOR)).toBeLessThan(0.01);
    expect(Math.abs((gains[Math.round(2 * RATE)] ?? 0) - DUCK_FLOOR)).toBeLessThan(0.01);
    expect(DUCK_RELEASE_SECONDS).toBeLessThan(0.7);
    expect(Math.abs((gains[Math.round(2.7 * RATE)] ?? 0) - 1)).toBeLessThan(0.01);
  });

  it('gives the same gains whatever the piece sizes', () => {
    const voice = tone(0.25, 0.5, 1.5);
    const right = voice.map((v) => v * 0.5);
    const whole = createDucker(RATE).gains(voice, right);
    const ducker = createDucker(RATE);
    const pieces: Float32Array[] = [];
    let from = 0;
    for (const to of [7, 4801, 9000, voice.length]) {
      pieces.push(ducker.gains(voice.slice(from, to), right.slice(from, to)));
      from = to;
    }
    const joined = new Float32Array(pieces.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const piece of pieces) {
      joined.set(piece, at);
      at += piece.length;
    }
    expect(joined).toEqual(whole);
  });
});
