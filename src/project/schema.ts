import { z } from 'zod';
import { displaySize, type Size } from './geometry';
import { defaultReframe } from './reframe';
import { EPSILON, MIN_CLIP_SECONDS } from './timeline';

/** The version of the project format that this build reads and writes. */
export const PROJECT_VERSION = 2;

/** The largest gain a mix setting may have: 1.5 is half as loud again as the source. */
export const MAX_GAIN = 1.5;

/** How long a new music item fades out, in seconds. */
export const MUSIC_FADE_SECONDS = 1.5;

/** The most overlays that show at once: phones can run only a few video decoders together. */
export const MAX_OVERLAY_LAYERS = 4;

const nonNegative = z.number().min(0);
const positive = z.number().positive();

const rectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: positive,
  height: positive,
});

const normRectSchema = z
  .object({
    x: z.number().min(0),
    y: z.number().min(0),
    width: positive,
    height: positive,
  })
  .refine((r) => r.x + r.width <= 1 + EPSILON && r.y + r.height <= 1 + EPSILON, {
    error: 'must lie inside the source frame',
  });

const storageSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('linked'), path: z.string() }),
  z.object({ kind: z.literal('stored'), file: z.string() }),
]);

const mediaSchema = z.object({
  id: z.string(),
  kind: z.enum(['video', 'image', 'audio']),
  name: z.string(),
  durationSeconds: nonNegative,
  codedSize: z.object({ width: positive, height: positive }),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  hasAudio: z.boolean(),
  storage: storageSchema,
  sourceUrl: z.string().optional(),
  // The full credit line for the description, for an image from an image search.
  attribution: z.string().optional(),
});

const reframeSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('fill'), crop: normRectSchema }),
  z.object({ mode: z.literal('fit'), background: z.enum(['blur', 'dark']) }),
  z.object({
    mode: z.literal('stacked'),
    top: normRectSchema,
    bottom: normRectSchema.nullable(),
  }),
]);

const segmentSchema = z
  .object({
    id: z.string(),
    mediaId: z.string(),
    sourceStart: nonNegative,
    sourceEnd: positive,
    reframe: reframeSchema,
  })
  .refine((s) => s.sourceEnd - s.sourceStart >= MIN_CLIP_SECONDS - EPSILON, {
    error: `must be at least ${String(MIN_CLIP_SECONDS)} seconds long`,
    path: ['sourceEnd'],
  });

const overlaySchema = z
  .object({
    id: z.string(),
    mediaId: z.string(),
    layer: z
      .number()
      .int()
      .min(0)
      .max(MAX_OVERLAY_LAYERS - 1),
    start: nonNegative,
    end: positive,
    sourceStart: nonNegative,
    crop: normRectSchema,
    frame: rectSchema,
    credit: z.string(),
    muted: z.boolean(),
  })
  .refine((o) => o.end > o.start, { error: 'must end after it starts', path: ['end'] });

const musicSchema = z
  .object({
    id: z.string(),
    mediaId: z.string(),
    start: nonNegative,
    end: positive,
    sourceStart: nonNegative,
    credit: z.string(),
    fadeIn: nonNegative,
    fadeOut: nonNegative,
  })
  .refine((m) => m.end > m.start, { error: 'must end after it starts', path: ['end'] })
  .refine((m) => m.end - m.start >= MIN_CLIP_SECONDS - EPSILON, {
    error: `must be at least ${String(MIN_CLIP_SECONDS)} seconds long`,
    path: ['end'],
  });

const gain = z.number().min(0).max(MAX_GAIN);

const mixSchema = z.object({
  voice: gain,
  overlays: gain,
  music: gain,
  duck: z.boolean(),
});

const textSchema = z
  .object({
    id: z.string(),
    role: z.enum(['title', 'text']),
    text: z.string(),
    start: nonNegative,
    end: positive,
    center: z.object({ x: z.number(), y: z.number() }),
    scale: positive,
    styleId: z.enum(['banner', 'tape', 'outline', 'shadow']),
  })
  .refine((t) => t.end > t.start, { error: 'must end after it starts', path: ['end'] });

const projectSchema = z
  .object({
    version: z.literal(PROJECT_VERSION),
    id: z.string(),
    name: z.string(),
    createdAt: z.number(),
    updatedAt: z.number(),
    canvas: z.object({ width: z.literal(1080), height: z.literal(1920), fps: z.literal(30) }),
    media: z.array(mediaSchema),
    segments: z.array(segmentSchema).min(1),
    overlays: z.array(overlaySchema),
    texts: z.array(textSchema),
    captions: z.array(z.unknown()).optional(),
    music: z.array(musicSchema),
    mix: mixSchema,
  })
  .check((ctx) => {
    const project = ctx.value;
    const fail = (path: (string | number)[], message: string): void => {
      ctx.issues.push({ code: 'custom', message, input: project, path });
    };
    const kindOf = new Map(project.media.map((m) => [m.id, m.kind]));
    const seen = new Set<string>();
    project.segments.forEach((segment, i) => {
      if (kindOf.get(segment.mediaId) !== 'video') {
        fail(['segments', i, 'mediaId'], 'must be a video in the media table');
      }
      if (seen.has(segment.id)) {
        fail(['segments', i, 'id'], 'must be unique');
      }
      seen.add(segment.id);
    });
    project.overlays.forEach((overlay, i) => {
      const kind = kindOf.get(overlay.mediaId);
      if (kind !== 'video' && kind !== 'image') {
        fail(['overlays', i, 'mediaId'], 'must be a video or an image in the media table');
      }
      const clash = project.overlays.some(
        (other, j) =>
          j < i &&
          other.layer === overlay.layer &&
          other.start < overlay.end &&
          overlay.start < other.end,
      );
      if (clash) {
        fail(['overlays', i, 'layer'], 'overlaps another overlay on the same layer');
      }
    });
    project.music.forEach((item, i) => {
      if (kindOf.get(item.mediaId) !== 'audio') {
        fail(['music', i, 'mediaId'], 'must be audio in the media table');
      }
      const clash = project.music.some(
        (other, j) => j < i && other.start < item.end && item.start < other.end,
      );
      if (clash) {
        fail(['music', i, 'start'], 'overlaps another music item');
      }
    });
  });

/** A rectangle as fractions (0 to 1) of the upright source frame. */
export type NormRect = z.infer<typeof normRectSchema>;
/** Where a media file's bytes live: linked in place by path, or stored in the app's media folder. */
export type MediaStorage = z.infer<typeof storageSchema>;
/**
 * A video, image or audio file the project uses. `durationSeconds` is 0 for images; `sourceUrl` is
 * the link a fetched file came from, and `attribution` the full credit line of an image from an
 * image search, which the description uses. An audio entry has `codedSize` 1 by 1, `rotation` 0 and `hasAudio` true.
 */
export type MediaEntry = z.infer<typeof mediaSchema>;
/** How a clip is fitted to the canvas. */
export type Reframe = z.infer<typeof reframeSchema>;
/** One clip on the Video row, from any video in the media table. */
export type Segment = z.infer<typeof segmentSchema>;
/** An overlay clip or image on a layer above the Video row. */
export type OverlayItem = z.infer<typeof overlaySchema>;
/** The look of a text item: one of the four presets. */
export type TextStyleId = z.infer<typeof textSchema>['styleId'];
/** A title or free text on the canvas. */
export type TextItem = z.infer<typeof textSchema>;
/** A stretch of an audio file that plays under the video, on the Music row. */
export type MusicItem = z.infer<typeof musicSchema>;
/** The loudness of each sound, as gains from 0 to `MAX_GAIN`, and whether music ducks under speech. */
export type MixSettings = z.infer<typeof mixSchema>;
/** A whole project. `captions` is reserved: opaque and preserved on save. */
export type Project = z.infer<typeof projectSchema>;

/**
 * How far past a bound a number in a project file may be and still be read, by snapping it onto
 * the bound: the size of a floating-point rounding error, not of a real mistake. It is the one
 * tolerance of the loader's repairs (see {@link parseProject}): a value that must not be negative
 * (a time, a source start, a crop position, a duration) and is at least `-LOAD_TOLERANCE` reads
 * as 0, and two overlays on one layer that overlap by at most `LOAD_TOLERANCE` are trimmed to
 * touch. A file wrong by more than this is refused. Clip lengths and crop extents are compared
 * with the same `EPSILON` by the schema itself, so they need no repair.
 */
export const LOAD_TOLERANCE = EPSILON;

/** The mix of a new project, and of one migrated from version 1. */
export const MIX_DEFAULTS: MixSettings = { voice: 1, overlays: 0.4, music: 0.18, duck: true };

/** The outcome of reading a project: the project, or why it could not be read. */
export type ParseResult =
  | {
      ok: true;
      /** The project, repaired where it was off by rounding. */
      project: Project;
      /** The paths of the values repaired, such as `overlays.0.sourceStart`; empty for most files. */
      repairs: string[];
      /** Whether the data was a version 1 file, read as version 2; `repairs` is for rounding alone. */
      migrated: boolean;
    }
  | { ok: false; reason: 'newer-version' | 'invalid'; message: string };

/**
 * Tells whether a value is a plain object, so its fields can be read and set.
 *
 * @param value - The value.
 * @returns Whether it is a non-null, non-array object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Lists the entries of a field that holds an array of objects.
 *
 * @param data - The object.
 * @param key - The field.
 * @returns The entries that are objects, each with its index; none when the field is no array.
 */
function entriesOf(
  data: Record<string, unknown>,
  key: string,
): [number, Record<string, unknown>][] {
  const list = data[key];
  const entries: [number, Record<string, unknown>][] = [];
  if (Array.isArray(list)) {
    list.forEach((entry: unknown, i) => {
      if (isRecord(entry)) {
        entries.push([i, entry]);
      }
    });
  }
  return entries;
}

/**
 * Repairs, in place, the values of untrusted project data that are past a bound by no more than
 * `LOAD_TOLERANCE`: rounding errors that an earlier build could write. Other values are left for
 * the schema to judge.
 *
 * @param data - The data, which this changes.
 * @returns The paths of the values repaired.
 */
function repairRounding(data: Record<string, unknown>): string[] {
  const repairs: string[] = [];
  const atLeastZero = (record: unknown, key: string, path: string): void => {
    if (!isRecord(record)) {
      return;
    }
    const value = record[key];
    if (typeof value === 'number' && value < 0 && value >= -LOAD_TOLERANCE) {
      record[key] = 0;
      repairs.push(`${path}.${key}`);
    }
  };
  const corner = (rect: unknown, path: string): void => {
    atLeastZero(rect, 'x', path);
    atLeastZero(rect, 'y', path);
  };
  for (const [i, media] of entriesOf(data, 'media')) {
    atLeastZero(media, 'durationSeconds', `media.${String(i)}`);
  }
  for (const [i, segment] of entriesOf(data, 'segments')) {
    const path = `segments.${String(i)}`;
    atLeastZero(segment, 'sourceStart', path);
    const reframe = segment.reframe;
    if (isRecord(reframe)) {
      corner(reframe.crop, `${path}.reframe.crop`);
      corner(reframe.top, `${path}.reframe.top`);
      corner(reframe.bottom, `${path}.reframe.bottom`);
    }
  }
  const overlays = entriesOf(data, 'overlays');
  for (const [i, overlay] of overlays) {
    const path = `overlays.${String(i)}`;
    atLeastZero(overlay, 'start', path);
    atLeastZero(overlay, 'sourceStart', path);
    corner(overlay.crop, `${path}.crop`);
  }
  for (const [i, text] of entriesOf(data, 'texts')) {
    atLeastZero(text, 'start', `texts.${String(i)}`);
  }
  const music = entriesOf(data, 'music');
  for (const [i, item] of music) {
    atLeastZero(item, 'start', `music.${String(i)}`);
    atLeastZero(item, 'sourceStart', `music.${String(i)}`);
  }
  // Two items of one row (an overlay layer, or the Music row) that overlap by a rounding error:
  // the earlier one ends where the later one starts. One that starts at the same time, or lies
  // inside the other, is a real clash.
  const trimOverlaps = (
    items: [number, Record<string, unknown>][],
    sameRow: (a: Record<string, unknown>, b: Record<string, unknown>) => boolean,
    name: string,
  ): void => {
    for (const [i, a] of items) {
      for (const [j, b] of items) {
        const { start: aStart, end: aEnd } = a;
        const { start: bStart, end: bEnd } = b;
        if (
          i === j ||
          !sameRow(a, b) ||
          typeof aStart !== 'number' ||
          typeof aEnd !== 'number' ||
          typeof bStart !== 'number' ||
          typeof bEnd !== 'number'
        ) {
          continue;
        }
        const overlap = aEnd - bStart;
        if (aStart < bStart && aEnd <= bEnd && overlap > 0 && overlap <= LOAD_TOLERANCE) {
          a.end = bStart;
          repairs.push(`${name}.${String(i)}.end`);
        }
      }
    }
  };
  trimOverlaps(overlays, (a, b) => a.layer === b.layer, 'overlays');
  trimOverlaps(music, () => true, 'music');
  return repairs;
}

/**
 * Reads and validates a project from untrusted data, such as a parsed project file. Data that
 * fails the schema only by rounding errors no larger than `LOAD_TOLERANCE` is repaired (see
 * {@link LOAD_TOLERANCE}) and read; the data given is not changed.
 *
 * A version 1 file is migrated: read as version 2 with no music and the default mix, which
 * `migrated` reports apart from `repairs`.
 *
 * @param data - The data to read.
 * @returns The project with the paths of any values repaired, or the reason it was refused: a
 * newer format version, or invalid data with a message that names the offending paths.
 */
export function parseProject(data: unknown): ParseResult {
  if (
    typeof data === 'object' &&
    data !== null &&
    'version' in data &&
    typeof data.version === 'number' &&
    data.version > PROJECT_VERSION
  ) {
    return {
      ok: false,
      reason: 'newer-version',
      message: 'This project was made by a newer version of Social Sync.',
    };
  }
  // A version 1 file becomes version 2 with no music (what version 1 reserved there is dropped) and
  // the default mix; then it is read like any other.
  const migrated = isRecord(data) && data.version === 1;
  const source = migrated
    ? { ...data, version: PROJECT_VERSION, music: [], mix: MIX_DEFAULTS }
    : data;
  const result = projectSchema.safeParse(source);
  if (result.success) {
    return { ok: true, project: result.data, repairs: [], migrated };
  }
  if (isRecord(source)) {
    const copy = structuredClone(source);
    const repairs = repairRounding(copy);
    const repaired = repairs.length > 0 ? projectSchema.safeParse(copy) : null;
    if (repaired?.success) {
      return { ok: true, project: repaired.data, repairs, migrated };
    }
  }
  const message = result.error.issues
    .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`)
    .join('; ');
  return { ok: false, reason: 'invalid', message };
}

/**
 * Makes a project with one clip: the whole of a video, with the default reframe.
 *
 * @param args - The new project's id, name, base video, the id of its first clip and the current time.
 * @returns The new project.
 */
export function newProject(args: {
  id: string;
  name: string;
  base: MediaEntry;
  clipId: string;
  now: number;
}): Project {
  const { id, name, base, clipId, now } = args;
  return {
    version: PROJECT_VERSION,
    id,
    name,
    createdAt: now,
    updatedAt: now,
    canvas: { width: 1080, height: 1920, fps: 30 },
    media: [base],
    segments: [
      {
        id: clipId,
        mediaId: base.id,
        sourceStart: 0,
        sourceEnd: base.durationSeconds,
        reframe: defaultReframe(mediaDisplaySize(base)),
      },
    ],
    overlays: [],
    texts: [],
    music: [],
    mix: { ...MIX_DEFAULTS },
  };
}

/**
 * Makes a new unique id.
 *
 * @returns A random UUID.
 */
export function newId(): string {
  return crypto.randomUUID();
}

/**
 * Returns the upright size of a media file, with its rotation applied.
 *
 * @param media - The media entry.
 * @returns Its displayed size.
 */
export function mediaDisplaySize(media: MediaEntry): Size {
  return displaySize(media.codedSize, media.rotation);
}
