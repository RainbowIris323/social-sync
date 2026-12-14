import {
  type BufferTarget,
  type Input,
  type InputAudioTrack,
  type InputVideoTrack,
  type Mp4OutputFormat,
  type Output,
  UnsupportedInputFormatError,
} from 'mediabunny';
import type { MediaAccess } from '../platform/storage';
import type { MediaEntry, Project } from '../project/schema';
import { cancelOutput, failure } from './exportCore';
import { openMediaInput, readMediaBlob } from './mediaSource';
import { loadImageLayer } from './probe';

/** What an export holds open and must release, whatever happens. */
export interface HeldResources {
  /** The inputs opened, each added as soon as it exists. */
  inputs: Input[];
  /** The images decoded, each added as soon as it exists. */
  bitmaps: ImageBitmap[];
  /** The output, once started. */
  output: Output<Mp4OutputFormat, BufferTarget> | null;
}

/**
 * Releases what an export holds: disposes every input (which also ends any decoding still waiting
 * on it), closes every image and cancels the output unless it was finalised. It can be called
 * more than once, also while the export is still running or stalled, and never throws.
 *
 * @param held - What the export holds; emptied.
 */
export async function releaseHeld(held: HeldResources): Promise<void> {
  for (const input of held.inputs.splice(0)) {
    input.dispose();
  }
  for (const bitmap of held.bitmaps.splice(0)) {
    bitmap.close();
  }
  try {
    await cancelOutput(held.output);
  } catch {
    // Releasing must not hide the error that caused it.
  }
}

/** The media a project uses, opened. */
export interface OpenedMedia {
  /** The video track of each video, by media id. */
  videos: Map<string, InputVideoTrack>;
  /**
   * The decodable sound track of every media a mix part can name (a clip's, an unmuted video
   * overlay's or a music item's), by media id. A media without one is absent, and silent.
   */
  sounds: Map<string, InputAudioTrack>;
  /** Each image, decoded, by media id. */
  images: Map<string, ImageBitmap>;
}

/**
 * Opens one video: checks that it has a video track this device can decode, and finds its sound
 * track when this device can decode that too.
 *
 * @param media - The media entry.
 * @param input - The opened input.
 * @returns The video track and the sound track, `null` when there is no usable sound.
 * @throws Error naming the file when it cannot be read or decoded.
 */
async function openVideo(
  media: MediaEntry,
  input: Input,
): Promise<{ video: InputVideoTrack; sound: InputAudioTrack | null }> {
  let video: InputVideoTrack | null;
  let sound: InputAudioTrack | null;
  try {
    [video, sound] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);
  } catch (error) {
    if (error instanceof UnsupportedInputFormatError) {
      throw new Error(
        `"${media.name}" is not in a format Social Sync can read. Use an MP4, MOV or WebM file.`,
        { cause: error },
      );
    }
    throw failure(`Reading "${media.name}"`, error);
  }
  if (!video) {
    throw new Error(`"${media.name}" has no video in it. Choose a file that contains video.`);
  }
  if (!(await video.canDecode())) {
    const codec = (await video.getCodec()) ?? 'unknown';
    throw new Error(
      `This device cannot decode the ${codec} codec of "${media.name}". Convert it to H.264 (MP4) and try again.`,
    );
  }
  // Sound this device cannot decode is left out: the clip is silent, as the import warned.
  return { video, sound: sound && (await sound.canDecode()) ? sound : null };
}

/**
 * Opens the sound of one media: finds its primary sound track, when this device can decode it.
 * No video track is looked for, so a cover picture in a sound file is never mistaken for a video.
 *
 * @param media - The media entry.
 * @param input - The opened input.
 * @returns The sound track, or `null` when there is none this device can decode.
 * @throws Error naming the file when it cannot be read.
 */
export async function openSound(media: MediaEntry, input: Input): Promise<InputAudioTrack | null> {
  let sound: InputAudioTrack | null;
  try {
    sound = await input.getPrimaryAudioTrack();
  } catch (error) {
    if (error instanceof UnsupportedInputFormatError) {
      const formats = media.kind === 'audio' ? 'an MP3 or M4A' : 'an MP4, MOV or WebM';
      throw new Error(
        `"${media.name}" is not in a format Social Sync can read. Use ${formats} file.`,
        { cause: error },
      );
    }
    throw failure(`Reading "${media.name}"`, error);
  }
  // Sound this device cannot decode is left out: the media is silent rather than the mix failing.
  return sound && (await sound.canDecode()) ? sound : null;
}

/**
 * Lists the media a mix part can name: each clip's, each unmuted overlay's and each music item's.
 *
 * @param project - The project.
 * @returns Their media ids.
 */
export function soundingMedia(project: Project): Set<string> {
  return new Set([
    ...project.segments.map((segment) => segment.mediaId),
    ...project.overlays.filter((overlay) => !overlay.muted).map((overlay) => overlay.mediaId),
    ...project.music.map((item) => item.mediaId),
  ]);
}

/**
 * Opens every media a clip, an overlay or a music item uses. Each input is added to `inputs`, and
 * each image to `bitmaps`, as soon as it exists, so the caller can release them whatever happens.
 *
 * @param project - The project.
 * @param access - A way to read each media file.
 * @param inputs - Receives each opened input.
 * @param bitmaps - Receives each decoded image.
 * @returns The opened media; `sounds` holds the decodable sound track of every media a mix part
 *   can name: each clip's, each unmuted video overlay's and each music item's.
 */
export async function openMedia(
  project: Project,
  access: ReadonlyMap<string, MediaAccess>,
  inputs: Input[],
  bitmaps: ImageBitmap[],
): Promise<OpenedMedia> {
  const used = new Set(
    [...project.segments, ...project.overlays, ...project.music].map((item) => item.mediaId),
  );
  const sounding = soundingMedia(project);
  const opened: OpenedMedia = { videos: new Map(), sounds: new Map(), images: new Map() };
  for (const media of project.media.filter((m) => used.has(m.id))) {
    const file = access.get(media.id);
    if (!file) {
      // The exporter checks for missing media before opening any; this only narrows the type.
      throw new Error(`Can't export: "${media.name}" is missing.`);
    }
    if (media.kind === 'image') {
      const bitmap = await loadImageLayer(await readMediaBlob(file));
      bitmaps.push(bitmap);
      opened.images.set(media.id, bitmap);
      continue;
    }
    const input = openMediaInput(file);
    inputs.push(input);
    if (media.kind === 'audio') {
      const sound = await openSound(media, input);
      if (sound) {
        opened.sounds.set(media.id, sound);
      }
      continue;
    }
    const { video, sound } = await openVideo(media, input);
    opened.videos.set(media.id, video);
    // A muted overlay's sound is never mixed, so only media that can sound need theirs.
    if (sound && sounding.has(media.id)) {
      opened.sounds.set(media.id, sound);
    }
  }
  return opened;
}

/**
 * Finds the range of a sound track: from its first timestamp to its end.
 *
 * @param track - The sound track.
 * @returns The range, in seconds.
 */
export async function soundRange(track: InputAudioTrack): Promise<{ start: number; end: number }> {
  return { start: await track.getFirstTimestamp(), end: await track.computeDuration() };
}

/**
 * Finds the range of each sound track: from its first timestamp to its end.
 *
 * @param sounds - The sound tracks, by media id.
 * @returns The ranges in seconds, by media id.
 */
export async function soundRanges(
  sounds: ReadonlyMap<string, InputAudioTrack>,
): Promise<Map<string, { start: number; end: number }>> {
  const ranges = new Map<string, { start: number; end: number }>();
  for (const [mediaId, track] of sounds) {
    ranges.set(mediaId, await soundRange(track));
  }
  return ranges;
}
