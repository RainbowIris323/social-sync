import { z } from 'zod';
import { displaySize, type Size } from './geometry';
import { defaultReframe } from './reframe';
import { EPSILON, MIN_CLIP_SECONDS } from './timeline';

/** The version of the project format that this build reads and writes. */
export const PROJECT_VERSION = 1;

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
  kind: z.enum(['video', 'image']),
  name: z.string(),
  durationSeconds: nonNegative,
  codedSize: z.object({ width: positive, height: positive }),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  hasAudio: z.boolean(),
  storage: storageSchema,
  sourceUrl: z.string().optional(),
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
    music: z.array(z.unknown()).optional(),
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
      if (!kindOf.has(overlay.mediaId)) {
        fail(['overlays', i, 'mediaId'], 'must be in the media table');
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
  });

/** A rectangle as fractions (0 to 1) of the upright source frame. */
export type NormRect = z.infer<typeof normRectSchema>;
/** Where a media file's bytes live: linked in place by path, or stored in the app's media folder. */
export type MediaStorage = z.infer<typeof storageSchema>;
/** A video or image the project uses. `durationSeconds` is 0 for images; `sourceUrl` is reserved for link-sourced media. */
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
/** A whole project. `captions` and `music` are reserved: opaque in version 1 and preserved on save. */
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

/** The outcome of reading a project: the project, or why it could not be read. */
export type ParseResult =
  | {
      ok: true;
      /** The project, repaired where it was off by rounding. */
      project: Project;
      /** The paths of the values repaired, such as `overlays.0.sourceStart`; empty for most files. */
      repairs: string[];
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
  // Two overlays on one layer that overlap by a rounding error: the earlier one ends where the
  // later one starts. One that starts at the same time, or lies inside the other, is a real clash.
  for (const [i, a] of overlays) {
    for (const [j, b] of overlays) {
      const { start: aStart, end: aEnd } = a;
      const { start: bStart, end: bEnd } = b;
      if (
        i === j ||
        a.layer !== b.layer ||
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
        repairs.push(`overlays.${String(i)}.end`);
      }
    }
  }
  return repairs;
}

/**
 * Reads and validates a project from untrusted data, such as a parsed project file. Data that
 * fails the schema only by rounding errors no larger than `LOAD_TOLERANCE` is repaired (see
 * {@link LOAD_TOLERANCE}) and read; the data given is not changed.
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
  const result = projectSchema.safeParse(data);
  if (result.success) {
    return { ok: true, project: result.data, repairs: [] };
  }
  if (isRecord(data)) {
    const copy = structuredClone(data);
    const repairs = repairRounding(copy);
    const repaired = repairs.length > 0 ? projectSchema.safeParse(copy) : null;
    if (repaired?.success) {
      return { ok: true, project: repaired.data, repairs };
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
