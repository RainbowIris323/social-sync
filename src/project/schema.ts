import { z } from 'zod';
import { displaySize, type Size } from './geometry';
import { defaultReframe } from './reframe';
import { MIN_CLIP_SECONDS } from './timeline';

/** The version of the project format that this build reads and writes. */
export const PROJECT_VERSION = 1;

/** The most overlays that show at once: phones can run only a few video decoders together. */
export const MAX_OVERLAY_LAYERS = 4;

/** Tolerance for comparing numbers that went through floating-point arithmetic. */
const EPSILON = 1e-9;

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

/** The outcome of reading a project: the project, or why it could not be read. */
export type ParseResult =
  | { ok: true; project: Project }
  | { ok: false; reason: 'newer-version' | 'invalid'; message: string };

/**
 * Reads and validates a project from untrusted data, such as a parsed project file.
 *
 * @param data - The data to read.
 * @returns The project, or the reason it was refused: a newer format version, or invalid data
 * with a message that names the offending paths.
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
    return { ok: true, project: result.data };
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
