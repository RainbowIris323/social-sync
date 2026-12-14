import type { InputAudioTrack } from 'mediabunny';
import { fadeGain, type MixGroup, type MixPart } from '../project/mix';
import type { MixSettings } from '../project/schema';
import { EXPORT_SAMPLE_RATE } from './capabilities';
import { createDucker, softClip } from './mixMath';
import { openPartReader, type PartReader } from './partReader';

/** The frames in a block when {@link Mixer.next} is not given a size: a tenth of a second. */
export const MIX_BLOCK_FRAMES = 4800;

/** Mixes a project's sound, block by block, as 48 kHz stereo. */
export interface Mixer {
  /** The frame the next block starts at. */
  readonly position: number;
  /**
   * Mixes the next block. Calls must not overlap. After a call rejects, the mixer is left
   * inconsistent and only {@link Mixer.close} may be called.
   *
   * @param maxFrames - The longest block wanted; {@link MIX_BLOCK_FRAMES} unless given.
   * @returns The block's left and right channels, at most `maxFrames` long, or `null` at the end
   *   (and after {@link Mixer.close}).
   */
  next(maxFrames?: number): Promise<[Float32Array, Float32Array] | null>;
  /**
   * Changes the volumes and the ducking.
   *
   * @param settings - The new settings; they take effect from the next block.
   */
  setSettings(settings: MixSettings): void;
  /** Ends every decoding still open. Safe to call more than once, also during `next`. */
  close(): Promise<void>;
}

/** A part as the mixer plays it: where it lies in frames, and its reader once opened. */
interface Placed {
  /** The part, as planned. */
  part: MixPart;
  /** The part's first frame: `round(start × 48000)`. */
  first: number;
  /** The frame after its last: `round(end × 48000)`, and never past the mix's end. */
  end: number;
  /** The part's track; `null` when its media has none, which leaves the part silent. */
  track: InputAudioTrack | null;
  /** The part's decoding, from the first block that reaches it until the part ends. */
  reader: PartReader | null;
  /** Whether the part is behind the mix, its reader (if any) closed. */
  done: boolean;
}

/** One group's sound in a block. */
type Bus = Record<MixGroup, [Float32Array, Float32Array]>;

/**
 * Makes the mixer that both the export and the preview play: each part decoded from its media,
 * shaped by its own fades, each group (voice, overlays, music) scaled by its volume, the music
 * ducked under the voice when ducking is on, and every sample soft-clipped into -1 to 1. A part
 * covers frames `round(start × 48000)` up to `round(end × 48000)`; frames no part covers are
 * silence. A part's decoding starts when the first block reaches it and ends with the part.
 *
 * @param args - The parts, from `mixParts`; the sound track of each media they name (a media
 *   without one is silent); the settings; the mix's length in frames; and the frame to start at
 *   (0 unless given), from which a part already playing is decoded from the matching media time.
 *   Near its start, a mixer started at a later frame is not sample-identical to one started at 0:
 *   the ducker starts with no knowledge of the voice before that frame, and a part's media time is
 *   rounded to a source frame. That is fine for the preview, which starts anywhere; the export
 *   starts at 0.
 * @returns The mixer; the caller closes it.
 */
export function createMixer(args: {
  parts: readonly MixPart[];
  tracks: ReadonlyMap<string, InputAudioTrack>;
  settings: MixSettings;
  totalFrames: number;
  fromFrame?: number;
}): Mixer {
  const { totalFrames } = args;
  let settings = args.settings;
  let position = Math.max(0, Math.min(totalFrames, args.fromFrame ?? 0));
  let closed = false;
  // Read through a function: `close` may run while `next` awaits its reads.
  const isClosed = (): boolean => closed;
  const ducker = createDucker(EXPORT_SAMPLE_RATE);
  const placed: Placed[] = args.parts.map((part) => {
    const first = Math.round(part.start * EXPORT_SAMPLE_RATE);
    const end = Math.min(totalFrames, Math.round(part.end * EXPORT_SAMPLE_RATE));
    return {
      part,
      first,
      end,
      track: args.tracks.get(part.mediaId) ?? null,
      reader: null,
      done: end <= Math.max(first, position),
    };
  });

  /**
   * Ends a part's decoding.
   *
   * @param entry - The part.
   */
  const finish = async (entry: Placed): Promise<void> => {
    entry.done = true;
    const reader = entry.reader;
    entry.reader = null;
    await reader?.close();
  };

  /**
   * Adds a part's sound to its group for one block.
   *
   * @param entry - The part.
   * @param bus - The block's groups.
   * @param blockEnd - The frame after the block's last.
   */
  const play = async (entry: Placed, bus: Bus, blockEnd: number): Promise<void> => {
    const from = Math.max(position, entry.first);
    const to = Math.min(blockEnd, entry.end);
    if (entry.track && to > from) {
      if (entry.reader === null) {
        const { part } = entry;
        const sourceStart = part.sourceStart + (from - entry.first) / EXPORT_SAMPLE_RATE;
        const sourceEnd = part.sourceStart + (entry.end - entry.first) / EXPORT_SAMPLE_RATE;
        entry.reader = openPartReader(entry.track, sourceStart, sourceEnd);
      }
      const [left, right] = await entry.reader.read(to - from);
      const [busLeft, busRight] = bus[entry.part.group];
      for (let i = 0; i < left.length; i++) {
        const gain = fadeGain(entry.part, (from + i) / EXPORT_SAMPLE_RATE);
        const at = from - position + i;
        busLeft[at] = (busLeft[at] ?? 0) + (left[i] ?? 0) * gain;
        busRight[at] = (busRight[at] ?? 0) + (right[i] ?? 0) * gain;
      }
    }
    if (entry.end <= blockEnd) {
      await finish(entry);
    }
  };

  return {
    get position() {
      return position;
    },

    async next(maxFrames = MIX_BLOCK_FRAMES) {
      if (closed || position >= totalFrames) {
        return null;
      }
      const frames = Math.max(1, Math.min(Math.floor(maxFrames), totalFrames - position));
      const blockEnd = position + frames;
      const stereo = (): [Float32Array, Float32Array] => [
        new Float32Array(frames),
        new Float32Array(frames),
      ];
      const bus: Bus = { voice: stereo(), overlay: stereo(), music: stereo() };
      const active = placed.filter((entry) => !entry.done && entry.first < blockEnd);
      await Promise.all(active.map((entry) => play(entry, bus, blockEnd)));
      if (isClosed()) {
        // Closed while decoding: end what this block opened, and give nothing.
        await Promise.all(placed.map(finish));
        return null;
      }
      const { voice, overlays, music, duck } = settings;
      const [voiceLeft, voiceRight] = bus.voice;
      const [overlayLeft, overlayRight] = bus.overlay;
      const [musicLeft, musicRight] = bus.music;
      for (let i = 0; i < frames; i++) {
        voiceLeft[i] = (voiceLeft[i] ?? 0) * voice;
        voiceRight[i] = (voiceRight[i] ?? 0) * voice;
      }
      // The ducker follows the voice in every block, so switching ducking on finds it in step.
      const duckGains = ducker.gains(voiceLeft, voiceRight);
      const [left, right] = stereo();
      for (let i = 0; i < frames; i++) {
        const musicGain = music * (duck ? (duckGains[i] ?? 1) : 1);
        left[i] = softClip(
          (voiceLeft[i] ?? 0) + (overlayLeft[i] ?? 0) * overlays + (musicLeft[i] ?? 0) * musicGain,
        );
        right[i] = softClip(
          (voiceRight[i] ?? 0) +
            (overlayRight[i] ?? 0) * overlays +
            (musicRight[i] ?? 0) * musicGain,
        );
      }
      position = blockEnd;
      return [left, right];
    },

    setSettings(next) {
      settings = next;
    },

    async close() {
      closed = true;
      await Promise.all(placed.map(finish));
    },
  };
}
