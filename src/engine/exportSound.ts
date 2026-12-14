import {
  AudioSample,
  AudioSampleSink,
  type AudioSampleSource,
  type InputAudioTrack,
} from 'mediabunny';
import { EXPORT_CHANNELS, EXPORT_SAMPLE_RATE } from './capabilities';
import {
  type AudioStep,
  createResampler,
  sliceFrames,
  type StereoResampler,
  toStereo,
} from './exportAudio';
import { silence } from './exportCore';

/** What {@link writeSound} decodes and writes to. */
export interface SoundJob {
  /** The plan, from `audioSteps`. */
  steps: readonly AudioStep[];
  /** Where each step ends, in output frames, from `stepEndFrames`. */
  endFrames: readonly number[];
  /** The sound track of each media a `copy` step names, by media id. */
  tracks: ReadonlyMap<string, InputAudioTrack>;
  /** The audio source feeding the encoder; it takes 48 kHz stereo only. */
  source: AudioSampleSource;
  /**
   * Called before each decoded sample: waits while paused, throws when cancelled.
   *
   * @returns `false` when the export has failed elsewhere and this should stop.
   */
  checkpoint: () => Promise<boolean>;
  /** Called with the fraction of the sound done. */
  onFraction: (fraction: number) => void;
}

/**
 * Writes 48 kHz stereo sound to the source, re-timestamped on a running frame count and cut at a
 * step's end. Each sample carries at most a second, so long gaps need no large allocations.
 */
class SoundWriter {
  /** Output frames written so far. */
  written = 0;

  /**
   * Creates the writer.
   *
   * @param source - The audio source.
   * @param total - The output's length in frames.
   * @param onFraction - Called with the fraction written.
   */
  constructor(
    private readonly source: AudioSampleSource,
    private readonly total: number,
    private readonly onFraction: (fraction: number) => void,
  ) {}

  /**
   * Writes as much of some sound as fits before a frame count.
   *
   * @param left - The left channel.
   * @param right - The right channel.
   * @param until - The frame count not to pass.
   */
  async write(left: Float32Array, right: Float32Array, until: number): Promise<void> {
    const count = Math.min(left.length, until - this.written);
    if (count <= 0) {
      return;
    }
    const data = new Float32Array(count * EXPORT_CHANNELS);
    data.set(left.subarray(0, count));
    data.set(right.subarray(0, count), count);
    const sample = new AudioSample({
      data,
      format: 'f32-planar',
      numberOfChannels: EXPORT_CHANNELS,
      sampleRate: EXPORT_SAMPLE_RATE,
      timestamp: this.written / EXPORT_SAMPLE_RATE,
    });
    try {
      await this.source.add(sample);
    } finally {
      sample.close();
    }
    this.advance(count);
  }

  /**
   * Writes silence up to a frame count.
   *
   * @param until - The frame count to reach.
   * @param checkpoint - Called before each block.
   * @returns `false` when the export has failed elsewhere.
   */
  async pad(until: number, checkpoint: () => Promise<boolean>): Promise<boolean> {
    while (this.written < until) {
      if (!(await checkpoint())) {
        return false;
      }
      const count = Math.min(EXPORT_SAMPLE_RATE, until - this.written);
      const block = silence(count, EXPORT_SAMPLE_RATE, EXPORT_CHANNELS, this.written);
      try {
        await this.source.add(block);
      } finally {
        block.close();
      }
      this.advance(count);
    }
    return true;
  }

  /**
   * Counts frames written and reports progress.
   *
   * @param count - How many.
   */
  private advance(count: number): void {
    this.written += count;
    this.onFraction(this.total > 0 ? this.written / this.total : 1);
  }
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
 * Decodes one `copy` step and writes it, converted to 48 kHz stereo, up to the step's end.
 *
 * @param step - The step.
 * @param until - Where the step ends, in output frames.
 * @param job - The export's sound job.
 * @param writer - The writer.
 * @returns `false` when the export has failed elsewhere.
 */
async function copyStep(
  step: Extract<AudioStep, { kind: 'copy' }>,
  until: number,
  job: SoundJob,
  writer: SoundWriter,
): Promise<boolean> {
  const track = job.tracks.get(step.mediaId);
  if (!track) {
    return true;
  }
  // Made at the first sample, and again if the rate changes, ending the previous one.
  let converter: StereoResampler | null = null;
  let converterRate = 0;
  // Leaving the loop early (break, return or a throw) ends the decoding with return().
  for await (const sample of new AudioSampleSink(track).samples(step.sourceStart, step.sourceEnd)) {
    let planes: Float32Array[];
    let rate: number;
    try {
      if (!(await job.checkpoint())) {
        return false;
      }
      rate = sample.sampleRate;
      const { from, to } = sliceFrames(
        sample.timestamp,
        rate,
        sample.numberOfFrames,
        step.sourceStart,
        step.sourceEnd,
      );
      planes = to > from ? channelsOf(sample, from, to) : [];
    } finally {
      sample.close();
    }
    if (planes.length === 0) {
      continue;
    }
    if (converter === null || converterRate !== rate) {
      if (converter !== null) {
        await writer.write(...converter.flush(), until);
      }
      converter = createResampler(rate, EXPORT_SAMPLE_RATE);
      converterRate = rate;
    }
    const [left, right] = converter.push(...toStereo(planes));
    await writer.write(left, right, until);
    if (writer.written >= until) {
      break;
    }
  }
  if (converter !== null) {
    await writer.write(...converter.flush(), until);
  }
  return true;
}

/**
 * Writes the export's sound, step by step: each `copy` step decoded from its media and converted
 * to 48 kHz stereo, each step trimmed or padded with silence to end at its frame count, so sound
 * and picture end together whatever mix of files is used.
 *
 * @param job - What to decode and where to write it.
 */
export async function writeSound(job: SoundJob): Promise<void> {
  const total = job.endFrames.at(-1) ?? 0;
  const writer = new SoundWriter(job.source, total, job.onFraction);
  for (const [index, step] of job.steps.entries()) {
    const until = job.endFrames[index] ?? total;
    if (step.kind === 'copy' && !(await copyStep(step, until, job, writer))) {
      return;
    }
    if (!(await writer.pad(until, job.checkpoint))) {
      return;
    }
  }
}
