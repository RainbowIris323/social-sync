import { type AudioSample, AudioSampleSink, type InputAudioTrack } from 'mediabunny';
import { EXPORT_SAMPLE_RATE } from './capabilities';
import { createResampler, sliceFrames, type StereoResampler, toStereo } from './exportAudio';

/** Decodes one stretch of one sound track as 48 kHz stereo, a piece at a time. */
export interface PartReader {
  /** The next `frames` frames as 48 kHz stereo; silence once the decoder has no more. */
  read(frames: number): Promise<[Float32Array, Float32Array]>;
  /** Ends the decoding. Safe to call twice. */
  close(): Promise<void>;
}

/**
 * Reads the channels of part of a decoded sample.
 *
 * @param sample - The sample.
 * @param from - The first frame.
 * @param to - The frame after the last.
 * @returns One array per channel.
 */
function channelsOf(sample: AudioSample, from: number, to: number): Float32Array[] {
  return Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
    const plane = new Float32Array(to - from);
    sample.copyTo(plane, {
      planeIndex,
      format: 'f32-planar',
      frameOffset: from,
      frameCount: to - from,
    });
    return plane;
  });
}

/**
 * Opens a reader of a sound track from one media time to another. Its first frame is the sound at
 * `sourceStart` (one time origin with the picture: media time t is presentation timestamp t), and
 * each later frame follows at 48 kHz, converted from the track's own rate and channels. Decoding
 * starts when the reader opens, not at the first read, and goes on as reads need more; a decoding
 * error rejects the read.
 *
 * @param track - The sound track.
 * @param sourceStart - Where to start, in media seconds.
 * @param sourceEnd - Where to stop, in media seconds.
 * @returns The reader; the caller closes it.
 */
export function openPartReader(
  track: InputAudioTrack,
  sourceStart: number,
  sourceEnd: number,
): PartReader {
  const samples = new AudioSampleSink(track).samples(sourceStart, sourceEnd);
  /** Converted frames not yet read, in order. */
  const pending: [Float32Array, Float32Array][] = [];
  let buffered = 0;
  // Made at the first sample, and again if the rate changes, ending the previous one.
  let converter: StereoResampler | null = null;
  let converterRate = 0;
  let ended = false;
  let closing: Promise<void> | null = null;

  const keep = ([left, right]: [Float32Array, Float32Array]): void => {
    if (left.length > 0) {
      pending.push([left, right]);
      buffered += left.length;
    }
  };

  /** Decodes the next sample into `pending`, or ends the input when there is none. */
  const pull = async (): Promise<void> => {
    const result = await samples.next();
    if (result.done) {
      if (converter !== null) {
        keep(converter.flush());
      }
      ended = true;
      return;
    }
    const sample = result.value;
    let planes: Float32Array[];
    let rate: number;
    try {
      rate = sample.sampleRate;
      const { from, to } = sliceFrames(
        sample.timestamp,
        rate,
        sample.numberOfFrames,
        sourceStart,
        sourceEnd,
      );
      planes = to > from ? channelsOf(sample, from, to) : [];
    } finally {
      sample.close();
    }
    if (planes.length === 0) {
      return;
    }
    if (converter === null || converterRate !== rate) {
      if (converter !== null) {
        keep(converter.flush());
      }
      converter = createResampler(rate, EXPORT_SAMPLE_RATE);
      converterRate = rate;
    }
    keep(converter.push(...toStereo(planes)));
  };

  /**
   * Takes frames from the front of `pending`.
   *
   * @param frames - How many; the rest is silence when fewer are buffered.
   * @returns The frames, left and right.
   */
  const take = (frames: number): [Float32Array, Float32Array] => {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    let at = 0;
    while (at < frames && pending.length > 0) {
      const [l, r] = pending[0] ?? [new Float32Array(0), new Float32Array(0)];
      const count = Math.min(frames - at, l.length);
      left.set(l.subarray(0, count), at);
      right.set(r.subarray(0, count), at);
      at += count;
      buffered -= count;
      if (count === l.length) {
        pending.shift();
      } else {
        pending[0] = [l.subarray(count), r.subarray(count)];
      }
    }
    return [left, right];
  };

  return {
    async read(frames) {
      while (buffered < frames && !ended && closing === null) {
        await pull();
      }
      return take(frames);
    },
    close() {
      // Ending the generator ends the decoding; a decode already failed or ended needs nothing.
      closing ??= samples.return(undefined).then(
        () => undefined,
        () => undefined,
      );
      return closing;
    },
  };
}
