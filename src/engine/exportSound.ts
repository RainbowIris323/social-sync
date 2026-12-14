import { AudioSample, type AudioSampleSource } from 'mediabunny';
import { EXPORT_CHANNELS, EXPORT_SAMPLE_RATE } from './capabilities';
import type { Mixer } from './mixer';

/** What {@link writeSound} mixes and writes to. */
export interface SoundJob {
  /** The mixer of the export's sound, from `createMixer`; {@link writeSound} closes it. */
  mixer: Mixer;
  /** The sound's length in frames: the Video row's length at 48 kHz. */
  totalFrames: number;
  /** The audio source feeding the encoder; it takes 48 kHz stereo only. */
  source: AudioSampleSource;
  /**
   * Called before each block: waits while paused, throws when cancelled.
   *
   * @returns `false` when the export has failed elsewhere and this should stop.
   */
  checkpoint: () => Promise<boolean>;
  /** Called with the fraction of the sound done. */
  onFraction: (fraction: number) => void;
}

/**
 * Writes the export's sound: each of the mixer's blocks, re-timestamped on the running frame
 * count, until the mixer ends, so sound and picture end together. However it ends (finished,
 * stopped, cancelled or failed), the mixer is closed, which ends every decoding.
 *
 * @param job - The mixer and where to write its blocks.
 */
export async function writeSound(job: SoundJob): Promise<void> {
  const { mixer, totalFrames, source, checkpoint, onFraction } = job;
  let written = 0;
  try {
    for (;;) {
      if (!(await checkpoint())) {
        return;
      }
      const block = await mixer.next();
      if (block === null) {
        return;
      }
      const [left, right] = block;
      const data = new Float32Array(left.length * EXPORT_CHANNELS);
      data.set(left);
      data.set(right, left.length);
      const sample = new AudioSample({
        data,
        format: 'f32-planar',
        numberOfChannels: EXPORT_CHANNELS,
        sampleRate: EXPORT_SAMPLE_RATE,
        timestamp: written / EXPORT_SAMPLE_RATE,
      });
      try {
        await source.add(sample);
      } finally {
        sample.close();
      }
      written += left.length;
      onFraction(totalFrames > 0 ? written / totalFrames : 1);
    }
  } finally {
    await mixer.close();
  }
}
