import {
  clampItems,
  fitTextPatch,
  rippleInsert,
  rippleRemove,
  shiftOverlayLayer,
  type TimedItems,
} from './items';
import {
  EPSILON,
  MIN_CLIP_SECONDS,
  deleteSegment,
  insertSegment,
  moveSegment,
  segmentStart,
  splitAt,
  timelineToSource,
  totalDuration,
  trimSegment,
} from './timeline';
import { clampMusic, musicNeighbours, musicRoom } from './music';
import {
  MAX_GAIN,
  MAX_OVERLAY_LAYERS,
  type MediaEntry,
  type MixSettings,
  type MusicItem,
  type OverlayItem,
  type Project,
  type Reframe,
  type Segment,
  type TextItem,
} from './schema';

/** A clip on any row: a Video-row clip by index, or an overlay, text or music item by id. */
export type ClipRef =
  | { track: 'video'; index: number }
  | { track: 'overlay'; id: string }
  | { track: 'text'; id: string }
  | { track: 'music'; id: string };

/** A clip on an item row (overlay, text or music). */
export type ItemRef = Exclude<ClipRef, { track: 'video' }>;

/** A change to a project. */
export type EditAction =
  | { type: 'rename'; name: string }
  | { type: 'split'; target: ClipRef; time: number; newId: string }
  | { type: 'delete'; target: ClipRef }
  | { type: 'trim'; index: number; edge: 'start' | 'end'; sourceTime: number }
  | { type: 'trimItem'; target: ItemRef; edge: 'start' | 'end'; time: number }
  | { type: 'moveItem'; target: ItemRef; start: number }
  | { type: 'addClip'; segment: Segment; media: MediaEntry; index: number }
  | { type: 'moveClip'; index: number; direction: -1 | 1 }
  | { type: 'setReframe'; index: number; reframe: Reframe }
  | { type: 'removeMedia'; mediaId: string }
  | { type: 'setOverlayLayer'; id: string; direction: -1 | 1 }
  | { type: 'addOverlay'; overlay: OverlayItem; media: MediaEntry }
  | {
      type: 'updateOverlay';
      id: string;
      patch: Partial<
        Pick<OverlayItem, 'sourceStart' | 'end' | 'crop' | 'frame' | 'credit' | 'muted'>
      >;
    }
  | { type: 'addMusic'; music: MusicItem; media: MediaEntry }
  | {
      type: 'updateMusic';
      id: string;
      patch: Partial<Pick<MusicItem, 'credit' | 'fadeIn' | 'fadeOut'>>;
    }
  | { type: 'setMix'; patch: Partial<MixSettings> }
  | { type: 'addText'; text: TextItem }
  | { type: 'updateText'; id: string; patch: Partial<Omit<TextItem, 'id'>> };

/**
 * Tells whether two segment lists hold the very same segments.
 *
 * @param a - The first list.
 * @param b - The second list.
 * @returns `true` when they have the same length and identical entries.
 */
function sameSegments(a: readonly Segment[], b: readonly Segment[]): boolean {
  return a.length === b.length && a.every((segment, i) => segment === b[i]);
}

/**
 * Builds the project with new clips and items, fitting the items to the new timeline length. Music
 * does not ripple with the Video row: it only loses what now lies past the end.
 *
 * @param project - The project to change.
 * @param segments - The new Video row.
 * @param items - The new overlays and texts.
 * @returns The changed project.
 */
function withTimeline(project: Project, segments: Segment[], items: TimedItems): Project {
  const duration = totalDuration(segments);
  const fitted = clampItems(items, duration);
  return {
    ...project,
    segments,
    overlays: fitted.overlays,
    texts: fitted.texts,
    music: clampMusic(project.music, duration),
  };
}

/**
 * Collects a project's overlays and texts.
 *
 * @param project - The project.
 * @returns The two lists.
 */
function itemsOf(project: Project): TimedItems {
  return { overlays: project.overlays, texts: project.texts };
}

/**
 * Looks up a media entry.
 *
 * @param project - The project.
 * @param id - The media id.
 * @returns The entry, if the table has it.
 */
function mediaOf(project: Project, id: string): MediaEntry | undefined {
  return project.media.find((m) => m.id === id);
}

/**
 * Removes a clip from the Video row, closing the gap in the items.
 *
 * @param project - The project.
 * @param index - The index of the clip.
 * @returns The changed project, or the same one when it is the last clip or does not exist.
 */
function deleteClip(project: Project, index: number): Project {
  const segment = project.segments[index];
  if (!segment || project.segments.length <= 1) {
    return project;
  }
  const from = segmentStart(project.segments, index);
  const to = from + (segment.sourceEnd - segment.sourceStart);
  return withTimeline(
    project,
    deleteSegment(project.segments, index),
    rippleRemove(itemsOf(project), from, to),
  );
}

/**
 * Trims a Video-row clip, closing or opening the gap in the items.
 *
 * @param project - The project.
 * @param index - The index of the clip.
 * @param edge - The edge to move.
 * @param sourceTime - The wanted source time of the edge.
 * @returns The changed project, or the same one when nothing changes.
 */
function trimClip(
  project: Project,
  index: number,
  edge: 'start' | 'end',
  sourceTime: number,
): Project {
  const old = project.segments[index];
  const media = old && mediaOf(project, old.mediaId);
  if (!old || !media) {
    return project;
  }
  const segments = trimSegment(project.segments, index, edge, sourceTime, media.durationSeconds);
  const next = segments[index];
  if (!next || (next.sourceStart === old.sourceStart && next.sourceEnd === old.sourceEnd)) {
    return project;
  }
  const clipStart = segmentStart(project.segments, index);
  // Positive when the clip got shorter.
  const removed =
    edge === 'start' ? next.sourceStart - old.sourceStart : old.sourceEnd - next.sourceEnd;
  const items = itemsOf(project);
  if (removed > 0) {
    const oldEnd = clipStart + (old.sourceEnd - old.sourceStart);
    const from = edge === 'start' ? clipStart : oldEnd - removed;
    return withTimeline(project, segments, rippleRemove(items, from, from + removed));
  }
  const at = edge === 'start' ? clipStart : clipStart + (old.sourceEnd - old.sourceStart);
  return withTimeline(project, segments, rippleInsert(items, at, -removed));
}

/**
 * Splits a Video-row clip at a timeline time.
 *
 * @param project - The project.
 * @param index - The index of the clip that must contain `time`.
 * @param time - The timeline time.
 * @param newId - The id of the later half.
 * @returns The changed project, or the same one when the split is not allowed.
 */
function splitClip(project: Project, index: number, time: number, newId: string): Project {
  if (timelineToSource(project.segments, time)?.index !== index) {
    return project;
  }
  const segments = splitAt(project.segments, time, newId);
  return sameSegments(segments, project.segments) ? project : { ...project, segments };
}

/**
 * Finds the overlay with an id.
 *
 * @param project - The project.
 * @param id - The overlay id.
 * @returns The overlay, if there is one.
 */
function overlayOf(project: Project, id: string): OverlayItem | undefined {
  return project.overlays.find((o) => o.id === id);
}

/**
 * Finds the music item with an id.
 *
 * @param project - The project.
 * @param id - The music item id.
 * @returns The item, if there is one.
 */
function musicOf(project: Project, id: string): MusicItem | undefined {
  return project.music.find((m) => m.id === id);
}

/**
 * Finds the nearest edges of the overlays beside one on its layer.
 *
 * @param project - The project.
 * @param overlay - The overlay.
 * @returns The end of the previous neighbour (or 0) and the start of the next (or infinity).
 */
function neighbourLimits(
  project: Project,
  overlay: OverlayItem,
): { before: number; after: number } {
  const others = project.overlays.filter((o) => o.layer === overlay.layer && o.id !== overlay.id);
  return {
    before: Math.max(
      0,
      ...others.filter((o) => o.end <= overlay.start + EPSILON).map((o) => o.end),
    ),
    after: Math.min(
      Infinity,
      ...others.filter((o) => o.start >= overlay.end - EPSILON).map((o) => o.start),
    ),
  };
}

/**
 * Finds the longest an overlay may run from its start: up to the timeline's end or the start of
 * the next overlay on its layer, by the same rule that limits its end when it is edited.
 *
 * @param project - The project.
 * @param id - The overlay id.
 * @returns The longest length, in seconds; 0 when there is no such overlay.
 */
export function overlayRoom(project: Project, id: string): number {
  const overlay = overlayOf(project, id);
  if (!overlay) {
    return 0;
  }
  const limit = Math.min(totalDuration(project.segments), neighbourLimits(project, overlay).after);
  return Math.max(0, limit - overlay.start);
}

/**
 * Splits an overlay, text or music item at a time.
 *
 * @param project - The project.
 * @param target - The item.
 * @param time - The timeline time.
 * @param newId - The id of the copy covering `[time, end)`.
 * @returns The changed project, or the same one when `time` is too near either end.
 */
function splitItem(project: Project, target: ItemRef, time: number, newId: string): Project {
  if (target.track === 'music') {
    const item = musicOf(project, target.id);
    if (!item || !canSplit(item, time)) {
      return project;
    }
    // The later half plays on from where the first stops, and fades in from nothing; the first
    // half no longer fades out.
    const later = { ...item, sourceStart: item.sourceStart + (time - item.start), fadeIn: 0 };
    const music = project.music.flatMap((m) =>
      m.id === item.id
        ? [
            { ...m, end: time, fadeOut: 0 },
            { ...later, id: newId, start: time },
          ]
        : [m],
    );
    return { ...project, music };
  }
  if (target.track === 'text') {
    const text = project.texts.find((t) => t.id === target.id);
    return text && canSplit(text, time)
      ? { ...project, texts: splitList(project.texts, text, text, time, newId) }
      : project;
  }
  const overlay = overlayOf(project, target.id);
  if (!overlay || !canSplit(overlay, time)) {
    return project;
  }
  const isVideo = mediaOf(project, overlay.mediaId)?.kind === 'video';
  const copy = isVideo
    ? { ...overlay, sourceStart: overlay.sourceStart + (time - overlay.start) }
    : overlay;
  return { ...project, overlays: splitList(project.overlays, overlay, copy, time, newId) };
}

/**
 * Tells whether a time is far enough from both ends of an item to split it.
 *
 * @param item - The item.
 * @param time - The timeline time.
 * @returns `true` when both halves would be at least `MIN_CLIP_SECONDS` long.
 */
function canSplit(item: { start: number; end: number }, time: number): boolean {
  return (
    time - item.start >= MIN_CLIP_SECONDS - EPSILON && item.end - time >= MIN_CLIP_SECONDS - EPSILON
  );
}

/**
 * Replaces an item in a list with its first half and the copy covering the rest.
 *
 * @param list - The items.
 * @param item - The item to split.
 * @param copy - The item the later half is made from.
 * @param time - The timeline time of the split.
 * @param newId - The id of the later half.
 * @returns The new list.
 */
function splitList<T extends { id: string; start: number; end: number }>(
  list: T[],
  item: T,
  copy: T,
  time: number,
  newId: string,
): T[] {
  return list.flatMap((entry) =>
    entry.id === item.id
      ? [
          { ...entry, end: time },
          { ...copy, id: newId, start: time },
        ]
      : [entry],
  );
}

/**
 * Trims one edge of a music item. The start moves the item's source start with it, so the sound
 * stays in step with the video; the end may be extended up to the end of the audio file.
 *
 * @param project - The project.
 * @param id - The music item id.
 * @param edge - The edge to move.
 * @param time - The wanted timeline time of the edge.
 * @returns The changed project, or the same one when nothing changes.
 */
function trimMusic(project: Project, id: string, edge: 'start' | 'end', time: number): Project {
  const item = musicOf(project, id);
  const media = item && mediaOf(project, item.mediaId);
  if (!item || !media) {
    return project;
  }
  const room = musicRoom(project.music, id, media, totalDuration(project.segments));
  let start = item.start;
  let end = item.end;
  // As for an overlay: the minimum length gives way to the neighbours, the video's end and the
  // audio file's ends.
  if (edge === 'end') {
    end = Math.min(Math.max(time, item.start + MIN_CLIP_SECONDS), room.latest);
  } else {
    start = Math.max(Math.min(time, item.end - MIN_CLIP_SECONDS), room.earliest, 0);
  }
  if (start === item.start && end === item.end) {
    return project;
  }
  const sourceStart = Math.max(0, item.sourceStart + (start - item.start));
  return {
    ...project,
    music: project.music.map((m) => (m.id === id ? { ...m, start, end, sourceStart } : m)),
  };
}

/**
 * Trims one edge of an overlay or text.
 *
 * @param project - The project.
 * @param target - The item.
 * @param edge - The edge to move.
 * @param time - The wanted timeline time of the edge.
 * @returns The changed project, or the same one when nothing changes.
 */
function trimItem(project: Project, target: ItemRef, edge: 'start' | 'end', time: number): Project {
  if (target.track === 'music') {
    return trimMusic(project, target.id, edge, time);
  }
  const duration = totalDuration(project.segments);
  const overlay = target.track === 'overlay' ? overlayOf(project, target.id) : undefined;
  const item = overlay ?? project.texts.find((t) => t.id === target.id);
  if (!item) {
    return project;
  }
  const video = overlay && mediaOf(project, overlay.mediaId);
  const isVideo = video?.kind === 'video';
  const limits = overlay ? neighbourLimits(project, overlay) : { before: 0, after: Infinity };
  let start = item.start;
  let end = item.end;
  // The minimum length gives way to the neighbours, the timeline's ends and the source's start,
  // which a valid project must keep; an item already shorter than the minimum can stay so.
  if (edge === 'end') {
    let longest = Infinity;
    if (overlay && isVideo) {
      longest = item.start + (video.durationSeconds - overlay.sourceStart);
    }
    const lowest = item.start + MIN_CLIP_SECONDS;
    end = Math.min(Math.max(Math.min(time, longest), lowest), Math.min(duration, limits.after));
  } else {
    let lowest = limits.before;
    if (overlay && isVideo) {
      lowest = Math.max(lowest, item.start - overlay.sourceStart);
    }
    start = Math.max(Math.min(time, item.end - MIN_CLIP_SECONDS), lowest, 0);
  }
  if (start === item.start && end === item.end) {
    return project;
  }
  if (!overlay) {
    return {
      ...project,
      texts: project.texts.map((t) => (t.id === target.id ? { ...t, start, end } : t)),
    };
  }
  // Never a rounding error below 0, when the start goes back as far as the source allows.
  const sourceStart = isVideo
    ? Math.max(0, overlay.sourceStart + (start - overlay.start))
    : overlay.sourceStart;
  return {
    ...project,
    overlays: project.overlays.map((o) =>
      o.id === target.id ? { ...o, start, end, sourceStart } : o,
    ),
  };
}

/**
 * Moves an overlay, text or music item along the timeline, keeping its length.
 *
 * @param project - The project.
 * @param target - The item.
 * @param start - The wanted start time.
 * @returns The changed project, or the same one when nothing changes.
 */
function moveItem(project: Project, target: ItemRef, start: number): Project {
  const duration = totalDuration(project.segments);
  const overlay = target.track === 'overlay' ? overlayOf(project, target.id) : undefined;
  const music = target.track === 'music' ? musicOf(project, target.id) : undefined;
  const text = target.track === 'text' ? project.texts.find((t) => t.id === target.id) : undefined;
  const item = overlay ?? music ?? text;
  if (!item) {
    return project;
  }
  const length = item.end - item.start;
  let limits = { before: 0, after: Infinity };
  if (overlay) {
    limits = neighbourLimits(project, overlay);
  } else if (music) {
    limits = musicNeighbours(project.music, music);
  }
  const lowest = limits.before;
  const limit = Math.min(duration, limits.after);
  const moved = Math.max(lowest, Math.min(start, limit - length));
  if (moved === item.start) {
    return project;
  }
  // Against the neighbour, `moved + length` can land a rounding error past it.
  const end = Math.min(moved + length, limit);
  const shift = <T extends { id: string; start: number; end: number }>(entry: T): T =>
    entry.id === target.id ? { ...entry, start: moved, end } : entry;
  if (overlay) {
    return { ...project, overlays: project.overlays.map(shift) };
  }
  return music
    ? { ...project, music: project.music.map(shift) }
    : { ...project, texts: project.texts.map(shift) };
}

/**
 * Applies a patch to the one entry with an id.
 *
 * @param list - The entries.
 * @param id - The id of the entry to change.
 * @param patch - The new values.
 * @returns The new list, or `null` when the entry is missing or the patch changes nothing.
 */
function patchEntry<T extends { id: string }>(
  list: T[],
  id: string,
  patch: Partial<T>,
): T[] | null {
  const entry = list.find((e) => e.id === id);
  if (!entry || JSON.stringify({ ...entry, ...patch }) === JSON.stringify(entry)) {
    return null;
  }
  return list.map((e) => (e.id === id ? { ...e, ...patch } : e));
}

/**
 * Removes media from the project: every clip, overlay and music item that uses it, and its table entry.
 *
 * @param project - The project.
 * @param mediaId - The media id.
 * @returns The changed project, or the same one when no clip would be left or the media is unknown.
 */
function removeMedia(project: Project, mediaId: string): Project {
  if (!mediaOf(project, mediaId)) {
    return project;
  }
  const remaining = project.segments.filter((s) => s.mediaId !== mediaId);
  if (remaining.length === 0) {
    return project;
  }
  let result: Project = {
    ...project,
    media: project.media.filter((m) => m.id !== mediaId),
    overlays: project.overlays.filter((o) => o.mediaId !== mediaId),
    music: project.music.filter((m) => m.mediaId !== mediaId),
  };
  // From the last clip backwards, so the positions of the earlier ones hold.
  for (let index = project.segments.length - 1; index >= 0; index -= 1) {
    if (project.segments[index]?.mediaId === mediaId) {
      result = deleteClip(result, index);
    }
  }
  return result;
}

/**
 * Limits an overlay patch so the overlay stays valid: its end inside the timeline, before the next
 * overlay on its layer, within the media's remaining length and at least `MIN_CLIP_SECONDS` after its
 * start; its source start inside the media for a video.
 *
 * @param project - The project.
 * @param id - The overlay id.
 * @param patch - The wanted changes.
 * @returns The limited patch, or `null` when there is no such overlay.
 */
function fitOverlayPatch(
  project: Project,
  id: string,
  patch: Extract<EditAction, { type: 'updateOverlay' }>['patch'],
): Extract<EditAction, { type: 'updateOverlay' }>['patch'] | null {
  const overlay = overlayOf(project, id);
  if (!overlay) {
    return null;
  }
  const media = mediaOf(project, overlay.mediaId);
  const isVideo = media?.kind === 'video';
  const result = { ...patch };
  let sourceStart = patch.sourceStart ?? overlay.sourceStart;
  if (isVideo) {
    sourceStart = Math.max(0, sourceStart);
  }
  if (patch.end !== undefined) {
    // As for a trim: the minimum length gives way to the neighbour and the timeline's end.
    let longest = Infinity;
    if (isVideo) {
      longest = overlay.start + (media.durationSeconds - sourceStart);
    }
    const lowest = overlay.start + MIN_CLIP_SECONDS;
    result.end = Math.min(
      Math.max(Math.min(patch.end, longest), lowest),
      Math.min(totalDuration(project.segments), neighbourLimits(project, overlay).after),
    );
  }
  if (patch.sourceStart !== undefined && isVideo) {
    const length = (result.end ?? overlay.end) - overlay.start;
    result.sourceStart = Math.max(0, Math.min(sourceStart, media.durationSeconds - length));
  }
  return result;
}

/**
 * Adds a music item, and its audio entry if the table lacks it.
 *
 * @param project - The project.
 * @param music - The item.
 * @param media - The audio entry that the item plays.
 * @returns The changed project, or the same one when the item is not valid: not audio, outside the
 * video or the audio file, too short, or overlapping another item.
 */
function addMusic(project: Project, music: MusicItem, media: MediaEntry): Project {
  const known = mediaOf(project, media.id);
  const audio = known ?? media;
  if (
    audio.kind !== 'audio' ||
    music.mediaId !== audio.id ||
    music.start < 0 ||
    music.end - music.start < MIN_CLIP_SECONDS - EPSILON ||
    music.end > totalDuration(project.segments) + EPSILON ||
    music.sourceStart < 0 ||
    music.sourceStart + (music.end - music.start) > audio.durationSeconds + EPSILON ||
    music.fadeIn < 0 ||
    music.fadeOut < 0 ||
    project.music.some((m) => m.start < music.end && music.start < m.end)
  ) {
    return project;
  }
  return {
    ...project,
    media: known ? project.media : [...project.media, media],
    music: [...project.music, music],
  };
}

/**
 * Limits a music patch so the item stays valid: each fade between 0 and the item's length.
 *
 * @param project - The project.
 * @param id - The music item id.
 * @param patch - The wanted changes.
 * @returns The limited patch, or `null` when there is no such item.
 */
function fitMusicPatch(
  project: Project,
  id: string,
  patch: Extract<EditAction, { type: 'updateMusic' }>['patch'],
): Extract<EditAction, { type: 'updateMusic' }>['patch'] | null {
  const item = musicOf(project, id);
  if (!item) {
    return null;
  }
  const length = item.end - item.start;
  const result = { ...patch };
  for (const key of ['fadeIn', 'fadeOut'] as const) {
    const wanted = patch[key];
    if (wanted !== undefined) {
      result[key] = Number.isFinite(wanted) ? Math.min(Math.max(wanted, 0), length) : item[key];
    }
  }
  return result;
}

/**
 * Changes some of the mix settings, keeping each gain between 0 and `MAX_GAIN`.
 *
 * @param project - The project.
 * @param patch - The wanted changes.
 * @returns The changed project, or the same one when nothing changes.
 */
function setMix(project: Project, patch: Partial<MixSettings>): Project {
  const mix = { ...project.mix };
  for (const key of ['voice', 'overlays', 'music'] as const) {
    const wanted = patch[key];
    if (wanted !== undefined && Number.isFinite(wanted)) {
      mix[key] = Math.min(Math.max(wanted, 0), MAX_GAIN);
    }
  }
  if (patch.duck !== undefined) {
    mix.duck = patch.duck;
  }
  const same = (Object.keys(mix) as (keyof MixSettings)[]).every((k) => mix[k] === project.mix[k]);
  return same ? project : { ...project, mix };
}

/**
 * Applies one edit to a project.
 *
 * @param project - The project.
 * @param action - The edit.
 * @returns The edited project, or the very same object when the edit changes nothing.
 */
export function applyEdit(project: Project, action: EditAction): Project {
  switch (action.type) {
    case 'rename':
      return action.name === project.name ? project : { ...project, name: action.name };
    case 'split':
      return action.target.track === 'video'
        ? splitClip(project, action.target.index, action.time, action.newId)
        : splitItem(project, action.target, action.time, action.newId);
    case 'delete': {
      const { target } = action;
      if (target.track === 'video') {
        return deleteClip(project, target.index);
      }
      if (target.track === 'overlay') {
        const overlays = project.overlays.filter((o) => o.id !== target.id);
        return overlays.length === project.overlays.length ? project : { ...project, overlays };
      }
      if (target.track === 'music') {
        const music = project.music.filter((m) => m.id !== target.id);
        return music.length === project.music.length ? project : { ...project, music };
      }
      const texts = project.texts.filter((t) => t.id !== target.id);
      return texts.length === project.texts.length ? project : { ...project, texts };
    }
    case 'trim':
      return trimClip(project, action.index, action.edge, action.sourceTime);
    case 'trimItem':
      return trimItem(project, action.target, action.edge, action.time);
    case 'moveItem':
      return moveItem(project, action.target, action.start);
    case 'addClip': {
      if (
        action.index < 0 ||
        action.index > project.segments.length ||
        action.media.kind !== 'video' ||
        action.segment.sourceStart < 0 ||
        action.segment.sourceEnd - action.segment.sourceStart < MIN_CLIP_SECONDS - EPSILON
      ) {
        return project;
      }
      const segments = insertSegment(project.segments, action.index, action.segment);
      const length = action.segment.sourceEnd - action.segment.sourceStart;
      const media = mediaOf(project, action.media.id)
        ? project.media
        : [...project.media, action.media];
      const items = rippleInsert(itemsOf(project), segmentStart(segments, action.index), length);
      return withTimeline({ ...project, media }, segments, items);
    }
    case 'moveClip': {
      const segments = moveSegment(project.segments, action.index, action.direction);
      return sameSegments(segments, project.segments) ? project : { ...project, segments };
    }
    case 'setReframe':
      return project.segments[action.index] &&
        JSON.stringify(project.segments[action.index]?.reframe) !== JSON.stringify(action.reframe)
        ? {
            ...project,
            segments: project.segments.map((s, i) =>
              i === action.index ? { ...s, reframe: action.reframe } : s,
            ),
          }
        : project;
    case 'removeMedia':
      return removeMedia(project, action.mediaId);
    case 'setOverlayLayer': {
      const overlays = shiftOverlayLayer(project.overlays, action.id, action.direction);
      return overlays ? { ...project, overlays } : project;
    }
    case 'addOverlay': {
      const { overlay } = action;
      const duration = totalDuration(project.segments);
      if (
        !Number.isInteger(overlay.layer) ||
        overlay.layer < 0 ||
        overlay.layer >= MAX_OVERLAY_LAYERS ||
        overlay.start < 0 ||
        overlay.end <= overlay.start ||
        overlay.end > duration + EPSILON ||
        overlay.sourceStart < 0 ||
        action.media.kind === 'audio' ||
        (action.media.kind === 'video' && action.media.durationSeconds < MIN_CLIP_SECONDS - EPSILON)
      ) {
        return project;
      }
      const clash = project.overlays.some(
        (o) => o.layer === overlay.layer && o.start < overlay.end && overlay.start < o.end,
      );
      if (clash) {
        return project;
      }
      const media = mediaOf(project, action.media.id)
        ? project.media
        : [...project.media, action.media];
      return { ...project, media, overlays: [...project.overlays, overlay] };
    }
    case 'updateOverlay': {
      const patch = fitOverlayPatch(project, action.id, action.patch);
      const overlays = patch && patchEntry<OverlayItem>(project.overlays, action.id, patch);
      return overlays ? { ...project, overlays } : project;
    }
    case 'addMusic':
      return addMusic(project, action.music, action.media);
    case 'updateMusic': {
      const patch = fitMusicPatch(project, action.id, action.patch);
      const music = patch && patchEntry<MusicItem>(project.music, action.id, patch);
      return music ? { ...project, music } : project;
    }
    case 'setMix':
      return setMix(project, action.patch);
    case 'addText':
      return { ...project, texts: [...project.texts, action.text] };
    case 'updateText': {
      const texts = patchEntry<TextItem>(project.texts, action.id, fitTextPatch(action.patch));
      return texts ? { ...project, texts } : project;
    }
  }
}
