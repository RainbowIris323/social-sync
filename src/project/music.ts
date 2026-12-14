import { MUSIC_FADE_SECONDS, type MediaEntry, type MusicItem } from './schema';
import { EPSILON, MIN_CLIP_SECONDS } from './timeline';

/**
 * Finds the nearest edges of the music items beside one.
 *
 * @param music - The Music row.
 * @param item - The item.
 * @returns The end of the previous neighbour (or 0) and the start of the next (or infinity).
 */
export function musicNeighbours(
  music: readonly MusicItem[],
  item: MusicItem,
): { before: number; after: number } {
  const others = music.filter((m) => m.id !== item.id);
  return {
    before: Math.max(0, ...others.filter((m) => m.end <= item.start + EPSILON).map((m) => m.end)),
    after: Math.min(
      Infinity,
      ...others.filter((m) => m.start >= item.end - EPSILON).map((m) => m.start),
    ),
  };
}

/**
 * Finds how far the edges of a music item may be trimmed: the start back to the previous item, to
 * 0 or to the start of the audio file, and the end on to the next item, the video's end or the
 * audio file's end.
 *
 * @param music - The Music row.
 * @param id - The id of the item.
 * @param media - The item's audio entry.
 * @param duration - The video's length, in seconds.
 * @returns The earliest the item may start and the latest it may end, in video seconds; both 0
 * when there is no such item.
 */
export function musicRoom(
  music: readonly MusicItem[],
  id: string,
  media: MediaEntry,
  duration: number,
): { earliest: number; latest: number } {
  const item = music.find((m) => m.id === id);
  if (!item) {
    return { earliest: 0, latest: 0 };
  }
  const { before, after } = musicNeighbours(music, item);
  return {
    earliest: Math.max(before, item.start - item.sourceStart),
    latest: Math.min(duration, after, item.start + (media.durationSeconds - item.sourceStart)),
  };
}

/**
 * Finds where music of a given length would go on the Music row. The places tried, in order, are
 * 0, the playhead and the end of the last item; the first where the row is free and at least
 * `MIN_CLIP_SECONDS` of room is left is taken. The music runs to the video's end, the end of the
 * audio or the next item, whichever comes first.
 *
 * @param args - The existing items, the video's length, the playhead and the audio's length.
 * @returns The start and end, or `null` when no place has `MIN_CLIP_SECONDS` of room.
 */
function placeMusic(args: {
  music: readonly MusicItem[];
  duration: number;
  playhead: number;
  seconds: number;
}): { start: number; end: number } | null {
  const { music, duration, playhead, seconds } = args;
  const free = (time: number): boolean =>
    !music.some((m) => m.start <= time + EPSILON && time < m.end - EPSILON);
  for (const start of [0, playhead, Math.max(0, ...music.map((m) => m.end))]) {
    if (!free(start)) {
      continue;
    }
    const next = Math.min(Infinity, ...music.filter((m) => m.start > start).map((m) => m.start));
    const end = Math.min(duration, start + seconds, next);
    if (end - start >= MIN_CLIP_SECONDS - EPSILON) {
      return { start, end };
    }
  }
  return null;
}

/**
 * Tells whether the Music row has room for another item at all, whatever its audio: that is,
 * whether an audio file as long as the video would fit. Ask it before importing a file, so that a
 * file that has nowhere to go is not copied.
 *
 * @param args - The existing items, the video's length and the playhead.
 * @returns `true` when at least `MIN_CLIP_SECONDS` of room is left.
 */
export function hasMusicRoom(args: {
  music: readonly MusicItem[];
  duration: number;
  playhead: number;
}): boolean {
  return placeMusic({ ...args, seconds: args.duration }) !== null;
}

/**
 * Makes a music item of an audio file for the Music row: it starts at the first of 0, the
 * playhead and the end of the last item where the row is free with at least `MIN_CLIP_SECONDS` of
 * room; it runs to the video's end, the end of the audio file or the next item, whichever comes
 * first, and fades out at its end.
 *
 * @param args - The new id, the audio entry, the existing items, the video's length and the playhead.
 * @returns The item, or `null` when no such place has `MIN_CLIP_SECONDS` of room.
 */
export function defaultMusic(args: {
  id: string;
  media: MediaEntry;
  music: readonly MusicItem[];
  duration: number;
  playhead: number;
}): MusicItem | null {
  const { id, media, music, duration, playhead } = args;
  const place = placeMusic({ music, duration, playhead, seconds: media.durationSeconds });
  if (!place) {
    return null;
  }
  const { start, end } = place;
  return {
    id,
    mediaId: media.id,
    start,
    end,
    sourceStart: 0,
    credit: media.name.replace(/\.[^./\\]*$/, ''),
    fadeIn: 0,
    fadeOut: Math.min(MUSIC_FADE_SECONDS, end - start),
  };
}

/**
 * Keeps music inside the video after its length changed. Music does not ripple with the Video row.
 *
 * @param music - The Music row.
 * @param duration - The video's new length, in seconds.
 * @returns The items, without those starting at or after `duration`, or with less than
 * `MIN_CLIP_SECONDS` left before it (a music item may not be shorter), and with later ends cut to
 * it; the items that fit are the very same objects.
 */
export function clampMusic(music: readonly MusicItem[], duration: number): MusicItem[] {
  const fit = (item: MusicItem): MusicItem[] => {
    if (item.end <= duration + EPSILON) {
      return [item];
    }
    return duration - item.start >= MIN_CLIP_SECONDS - EPSILON ? [{ ...item, end: duration }] : [];
  };
  return music.flatMap(fit);
}
