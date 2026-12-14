import { ALL_FORMATS, BlobSource, Input, type InputAudioTrack } from 'mediabunny';
import { afterEach, describe, expect, it } from 'vitest';
import { simAccess } from '../../tests/support/simAccess';
import type { MixGroup, MixPart } from '../project/mix';
import type { MixSettings } from '../project/schema';
import { defined } from '../project/testHelpers';
import { openMediaInput } from './mediaSource';
import { createMixer, MIX_BLOCK_FRAMES, type Mixer } from './mixer';
import { START_TIMEOUT_SECONDS } from './previewAudio';
import { probeAudio } from './probe';

/** The mix's sample rate. */
const RATE = 48_000;

/** Every group at full volume, no ducking. */
const FLAT: MixSettings = { voice: 1, overlays: 1, music: 1, duck: false };

/** The inputs a test opened, disposed after it. */
const inputs: Input[] = [];

afterEach(() => {
  for (const input of inputs.splice(0)) {
    input.dispose();
  }
});

/**
 * Opens a fixture's sound track through the asset simulator.
 *
 * @param fixture - The fixture's file name.
 * @returns Its primary sound track.
 */
async function fixtureTrack(fixture: string): Promise<InputAudioTrack> {
  const input = openMediaInput(await simAccess(fixture));
  inputs.push(input);
  return defined(await input.getPrimaryAudioTrack());
}

/**
 * Makes a 48 kHz mono 16-bit WAV of a full-scale 440 Hz sine, held in memory.
 *
 * @param seconds - Its length.
 * @returns Its sound track.
 */
async function fullScaleTrack(seconds: number): Promise<InputAudioTrack> {
  const frames = Math.round(seconds * RATE);
  const bytes = new DataView(new ArrayBuffer(44 + frames * 2));
  const text = (offset: number, value: string): void => {
    for (let i = 0; i < value.length; i++) {
      bytes.setUint8(offset + i, value.charCodeAt(i));
    }
  };
  text(0, 'RIFF');
  bytes.setUint32(4, 36 + frames * 2, true);
  text(8, 'WAVEfmt ');
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, 1, true);
  bytes.setUint32(24, RATE, true);
  bytes.setUint32(28, RATE * 2, true);
  bytes.setUint16(32, 2, true);
  bytes.setUint16(34, 16, true);
  text(36, 'data');
  bytes.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i++) {
    bytes.setInt16(44 + i * 2, Math.round(32767 * Math.sin((2 * Math.PI * 440 * i) / RATE)), true);
  }
  const input = new Input({
    source: new BlobSource(new Blob([bytes.buffer], { type: 'audio/wav' })),
    formats: ALL_FORMATS,
  });
  inputs.push(input);
  return defined(await input.getPrimaryAudioTrack());
}

/**
 * Makes a mix part.
 *
 * @param group - Its group.
 * @param mediaId - Its media.
 * @param start - Its start on the timeline, in seconds.
 * @param end - Its end, in seconds.
 * @param fields - Fields that differ from the defaults (from 0 s in the media, no fades).
 * @returns The part.
 */
function part(
  group: MixGroup,
  mediaId: string,
  start: number,
  end: number,
  fields: Partial<MixPart> = {},
): MixPart {
  return { group, mediaId, start, end, sourceStart: 0, fadeIn: 0, fadeOut: 0, ...fields };
}

/**
 * Reads a mixer to its end and closes it.
 *
 * @param mixer - The mixer.
 * @returns The left and right channels, joined.
 */
async function drain(mixer: Mixer): Promise<[Float32Array, Float32Array]> {
  const blocks: [Float32Array, Float32Array][] = [];
  try {
    for (let block = await mixer.next(); block; block = await mixer.next()) {
      blocks.push(block);
    }
  } finally {
    await mixer.close();
  }
  const length = blocks.reduce((sum, [left]) => sum + left.length, 0);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  let at = 0;
  for (const [l, r] of blocks) {
    left.set(l, at);
    right.set(r, at);
    at += l.length;
  }
  return [left, right];
}

/**
 * Finds the loudest sample of a stretch.
 *
 * @param data - The samples.
 * @returns The peak absolute value.
 */
function peak(data: Float32Array): number {
  return data.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
}

/**
 * Measures the RMS of a stretch.
 *
 * @param data - The samples.
 * @returns The root mean square.
 */
function rms(data: Float32Array): number {
  return Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
}

/**
 * Counts the times a signal changes sign.
 *
 * @param data - The samples.
 * @returns The number of zero crossings, rising and falling.
 */
function zeroCrossings(data: Float32Array): number {
  let count = 0;
  for (let i = 1; i < data.length; i++) {
    if ((data[i - 1] ?? 0) < 0 !== (data[i] ?? 0) < 0) {
      count++;
    }
  }
  return count;
}

/**
 * Takes a stretch of samples between two times.
 *
 * @param data - The samples, at 48 kHz.
 * @param from - The start, in seconds.
 * @param to - The end, in seconds.
 * @returns The stretch.
 */
function between(data: Float32Array, from: number, to: number): Float32Array {
  return data.subarray(Math.round(from * RATE), Math.round(to * RATE));
}

describe('createMixer', () => {
  it('converts a 44.1 kHz mono MP3 to 48 kHz stereo at its own pitch and level', async () => {
    const tracks = new Map([['music', await fixtureTrack('music.mp3')]]);
    const [left, right] = await drain(
      createMixer({
        parts: [part('music', 'music', 0, 2)],
        tracks,
        settings: FLAT,
        totalFrames: 2 * RATE,
      }),
    );
    expect(left.length).toBe(2 * RATE);
    expect(right).toEqual(left);
    const second = between(left, 1, 2);
    expect(Math.abs(zeroCrossings(second) - 880)).toBeLessThanOrEqual(4);
    expect(Math.abs(peak(second) - 0.25)).toBeLessThanOrEqual(0.03);
  });

  it('starts inside a part with the samples a mix from 0 has there', async () => {
    const tracks = new Map([['music', await fixtureTrack('music.mp3')]]);
    const parts = [part('music', 'music', 0, 5)];
    const [whole] = await drain(
      createMixer({ parts, tracks, settings: FLAT, totalFrames: 5 * RATE }),
    );
    const late = createMixer({
      parts,
      tracks,
      settings: FLAT,
      totalFrames: 5 * RATE,
      fromFrame: RATE,
    });
    expect(late.position).toBe(RATE);
    const [rest] = await drain(late);
    expect(rest.length).toBe(4 * RATE);
    let worst = 0;
    for (let i = 1024; i < rest.length; i++) {
      worst = Math.max(worst, Math.abs((rest[i] ?? 0) - (whole[RATE + i] ?? 0)));
    }
    expect(worst).toBeLessThanOrEqual(1e-4);
  });

  it('keeps two full-scale parts at 150 % inside -1 to 1', async () => {
    const tracks = new Map([['loud', await fullScaleTrack(1)]]);
    const [left, right] = await drain(
      createMixer({
        parts: [part('voice', 'loud', 0, 1), part('music', 'loud', 0, 1)],
        tracks,
        settings: { voice: 1.5, overlays: 1, music: 1.5, duck: false },
        totalFrames: RATE,
      }),
    );
    expect(peak(left)).toBeGreaterThan(0.9);
    expect(peak(left)).toBeLessThanOrEqual(1);
    expect(peak(right)).toBeLessThanOrEqual(1);
  });

  it('ducks the music under the voice', async () => {
    const tracks = new Map([
      ['voice', await fixtureTrack('tone.wav')],
      ['music', await fixtureTrack('music.mp3')],
    ]);
    const parts = [part('voice', 'voice', 0, 2), part('music', 'music', 0, 4)];
    const settings: MixSettings = { voice: 1, overlays: 1, music: 1, duck: true };
    const [mixed] = await drain(createMixer({ parts, tracks, settings, totalFrames: 4 * RATE }));
    const [voice] = await drain(
      createMixer({ parts, tracks, settings: { ...settings, music: 0 }, totalFrames: 4 * RATE }),
    );
    const music = mixed.map((value, i) => value - (voice[i] ?? 0));
    const under = rms(between(music, 0.5, 1.5));
    const after = rms(between(music, 2.8, 3.8));
    expect(after).toBeGreaterThan(0.1);
    expect(under / after).toBeLessThan(0.65);
  });

  it('gives blocks that add up to the length, then null', async () => {
    const tracks = new Map([['music', await fixtureTrack('music.mp3')]]);
    const mixer = createMixer({
      parts: [part('music', 'music', 0, 1)],
      tracks,
      settings: FLAT,
      totalFrames: 50_000,
    });
    const lengths: number[] = [];
    try {
      for (let block = await mixer.next(); block; block = await mixer.next(1000)) {
        lengths.push(block[0].length);
        expect(block[1].length).toBe(block[0].length);
      }
      expect(await mixer.next()).toBeNull();
    } finally {
      await mixer.close();
    }
    expect(lengths[0]).toBe(MIX_BLOCK_FRAMES);
    expect(lengths.slice(1).every((length) => length <= 1000)).toBe(true);
    expect(lengths.reduce((sum, length) => sum + length, 0)).toBe(50_000);
    expect(mixer.position).toBe(50_000);
  });

  it('fades a part out to silence', async () => {
    const tracks = new Map([['music', await fixtureTrack('music.mp3')]]);
    const [left] = await drain(
      createMixer({
        parts: [part('music', 'music', 0, 3, { fadeIn: 0.01, fadeOut: 1.5 })],
        tracks,
        settings: FLAT,
        totalFrames: 3 * RATE,
      }),
    );
    expect(peak(between(left, 1, 1.4))).toBeGreaterThan(0.2);
    expect(peak(between(left, 2.25, 2.35))).toBeLessThan(0.15);
    expect(peak(between(left, 2.99, 3))).toBeLessThan(0.01);
  });

  it('gives the same samples from two mixers over the same parts', async () => {
    const tracks = new Map([
      ['voice', await fixtureTrack('tone.wav')],
      ['music', await fixtureTrack('music.mp3')],
    ]);
    const parts = [
      part('voice', 'voice', 0, 1.5),
      part('music', 'music', 0.25, 3, { sourceStart: 1, fadeIn: 0.5, fadeOut: 1 }),
    ];
    const settings: MixSettings = { voice: 1.2, overlays: 0.4, music: 0.8, duck: true };
    const [first] = await drain(createMixer({ parts, tracks, settings, totalFrames: 3 * RATE }));
    const [second] = await drain(createMixer({ parts, tracks, settings, totalFrames: 3 * RATE }));
    expect(second.length).toBe(first.length);
    expect(first.findIndex((value, i) => value !== second[i])).toBe(-1);
  });

  it('starts 150 s into a 200 s MP3 in time, with the samples a mix from 0 has there', async () => {
    // music-long.mp3: 200 s, its pitch 100 Hz higher every 10 s, with an ID3 tag and cover art.
    const parts = [part('music', 'music', 0, 200)];
    const from = 150 * RATE;
    const opened = performance.now();
    const late = createMixer({
      parts,
      tracks: new Map([['music', await fixtureTrack('music-long.mp3')]]),
      settings: FLAT,
      totalFrames: 200 * RATE,
      fromFrame: from,
    });
    const first = defined(await late.next());
    const firstBlockMs = performance.now() - opened;
    // As the preview's start must schedule its first block within START_TIMEOUT_SECONDS.
    expect(firstBlockMs).toBeLessThan(START_TIMEOUT_SECONDS * 1000);
    const lateLeft: number[] = [...first[0]];
    while (lateLeft.length < RATE / 2) {
      lateLeft.push(...defined(await late.next())[0]);
    }
    await late.close();

    const whole = createMixer({
      parts,
      tracks: new Map([['music', await fixtureTrack('music-long.mp3')]]),
      settings: FLAT,
      totalFrames: 200 * RATE,
    });
    const wholeLeft: number[] = [];
    try {
      while (whole.position < from + lateLeft.length) {
        const at = whole.position;
        const [left] = defined(await whole.next());
        left.forEach((value, i) => {
          if (at + i >= from) {
            wholeLeft.push(value);
          }
        });
      }
    } finally {
      await whole.close();
    }
    let worst = 0;
    for (let i = 1024; i < lateLeft.length; i++) {
      worst = Math.max(worst, Math.abs((lateLeft[i] ?? 0) - (wholeLeft[i] ?? 0)));
    }
    expect(worst).toBeLessThanOrEqual(1e-4);
    // 1700 Hz from 150 s: 1700 rising and 1700 falling crossings a second.
    const half = Float32Array.from(lateLeft.slice(0, RATE / 2));
    expect(Math.abs(zeroCrossings(half) - 1700)).toBeLessThanOrEqual(6);
  });

  it('mixes a media without a track as silence', async () => {
    const [left] = await drain(
      createMixer({
        parts: [part('music', 'gone', 0, 1)],
        tracks: new Map(),
        settings: FLAT,
        totalFrames: RATE,
      }),
    );
    expect(left.length).toBe(RATE);
    expect(peak(left)).toBe(0);
  });
});

describe('probeAudio', () => {
  it('reads an MP3 with cover art as sound, not video', async () => {
    const input = openMediaInput(await simAccess('music-art.mp3'));
    inputs.push(input);
    const probe = await probeAudio(input);
    expect(probe).toMatchObject({
      kind: 'audio',
      codedSize: { width: 1, height: 1 },
      rotation: 0,
      hasAudio: true,
      audioCodec: 'mp3',
      audioDecodable: true,
    });
    expect(Math.abs(probe.durationSeconds - 2)).toBeLessThanOrEqual(0.1);
  });

  it('reads the length of a 200 s MP3 with an ID3 tag and cover art', async () => {
    const input = openMediaInput(await simAccess('music-long.mp3'));
    inputs.push(input);
    const probe = await probeAudio(input);
    expect(probe).toMatchObject({ kind: 'audio', hasAudio: true, audioCodec: 'mp3' });
    expect(Math.abs(probe.durationSeconds - 200)).toBeLessThanOrEqual(0.1);
  });

  it('says a file without a sound track has no sound', async () => {
    const input = openMediaInput(await simAccess('bands.mp4'));
    inputs.push(input);
    expect(await probeAudio(input)).toMatchObject({
      kind: 'audio',
      hasAudio: false,
      audioCodec: null,
      audioDecodable: false,
    });
  });
});
