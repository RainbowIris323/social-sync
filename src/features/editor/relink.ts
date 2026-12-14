import { type MediaEntry, mediaDisplaySize, type Project } from '../../project/schema';
import { EPSILON } from '../../project/timeline';
import { importMedia } from './importFlow';
import type { EditorHandle } from './useEditor';

/** How far, as a fraction, a replacement's display aspect may be from the old file's. */
const ASPECT_TOLERANCE = 0.01;

/**
 * The latest source time a project reads from a media: the end of its last-ending Video clip, or
 * of the part an overlay plays.
 *
 * @param project - The project.
 * @param mediaId - The media.
 * @returns The time in seconds, or 0 when nothing uses the media.
 */
export function usedSourceEnd(project: Project, mediaId: string): number {
  let end = 0;
  for (const segment of project.segments) {
    if (segment.mediaId === mediaId) {
      end = Math.max(end, segment.sourceEnd);
    }
  }
  for (const overlay of project.overlays) {
    if (overlay.mediaId === mediaId) {
      end = Math.max(end, overlay.sourceStart + (overlay.end - overlay.start));
    }
  }
  for (const item of project.music) {
    if (item.mediaId === mediaId) {
      end = Math.max(end, item.sourceStart + (item.end - item.start));
    }
  }
  return end;
}

/**
 * Tells whether a file can take the place of a project's media: it must be the same kind with the
 * same display aspect within 1 % (the stored crops would otherwise be drawn stretched, for an
 * image as for a video), and a video must be at least as long as the part of the old one the
 * project uses.
 *
 * @param project - The project.
 * @param mediaId - The media to replace.
 * @param replacement - The file found in its place.
 * @returns The refusal as a sentence, or `null` when it fits (or the project has no such media).
 */
export function relinkProblem(
  project: Project,
  mediaId: string,
  replacement: MediaEntry,
): string | null {
  const old = project.media.find((m) => m.id === mediaId);
  if (!old) {
    return null;
  }
  if (replacement.kind !== old.kind) {
    if (old.kind === 'audio') {
      return 'Choose a music file to replace this one.';
    }
    const kind = old.kind === 'video' ? 'a video file' : 'an image file';
    return `Choose ${kind} to replace "${old.name}".`;
  }
  const before = mediaDisplaySize(old);
  const after = mediaDisplaySize(replacement);
  const ratio = after.width / after.height / (before.width / before.height);
  if (Math.abs(ratio - 1) > ASPECT_TOLERANCE) {
    return `That file has a different shape from "${old.name}".`;
  }
  if (old.kind === 'image') {
    return null;
  }
  if (replacement.durationSeconds + EPSILON < usedSourceEnd(project, mediaId)) {
    return `That file is shorter than the part of "${old.name}" this project uses.`;
  }
  return null;
}

/** Progress, cancellation and timing of {@link relinkMedia}. */
export interface RelinkOptions {
  /** Called with the fraction copied, in copy mode. */
  onProgress?: (fraction: number) => void;
  /** Cancels the copy; an answer after it changes nothing. */
  signal?: AbortSignal;
  /**
   * Called once the replacement has been imported; resolves, with the editor as it is then, when
   * the relink may be applied (when no gesture is open). The replacement is checked against that
   * editor's project and applied through it. By default the handle given, at once.
   */
  whenIdle?: () => Promise<EditorHandle>;
}

/**
 * Finds a replacement for a project's media, missing or unreadable: imports a file (the one given,
 * in copy mode, or one picked through storage in link mode) with the shared import flow, checks it
 * with {@link relinkProblem}, then points the media at it with the `relink` action (which is not an
 * undo step and keeps the history) and looks for the project's media again. The entry keeps its
 * id and takes the replacement's file name. A refusal or a failed copy leaves the project unchanged.
 *
 * @param handle - The editor.
 * @param mediaId - The media to relink.
 * @param file - The chosen file, in copy mode.
 * @param options - Copy progress, cancellation, and when to apply the relink.
 * @returns `ok` once relinked; the refusal or failure as a sentence; or `cancelled` when nothing
 *   was chosen, the copy was cancelled, or the media left the project meanwhile.
 */
export async function relinkMedia(
  handle: EditorHandle,
  mediaId: string,
  file?: File,
  options: RelinkOptions = {},
): Promise<{ ok: true } | { ok: false; message: string } | { ok: 'cancelled' }> {
  const { project } = handle;
  const old = project.media.find((m) => m.id === mediaId);
  if (!old) {
    return { ok: 'cancelled' };
  }
  const outcome = await importMedia({
    storage: handle.storage,
    projectId: project.id,
    role:
      old.kind === 'audio'
        ? 'music'
        : project.segments.some((s) => s.mediaId === mediaId)
          ? 'base'
          : 'overlay',
    // Either kind of picture, so that a file of the wrong kind is refused by name, below; a
    // music file's replacement must be a sound file.
    accept: old.kind === 'audio' ? 'audio' : 'visual',
    ...(file && { file }),
    ...(options.onProgress && { onProgress: options.onProgress }),
    ...(options.signal && { signal: options.signal }),
  });
  if (outcome.ok !== true) {
    return outcome;
  }
  const editor = options.whenIdle ? await options.whenIdle() : handle;
  if (options.signal?.aborted || !editor.project.media.some((m) => m.id === mediaId)) {
    return { ok: 'cancelled' };
  }
  const problem = relinkProblem(editor.project, mediaId, outcome.media);
  if (problem !== null) {
    return { ok: false, message: problem };
  }
  editor.dispatch({ type: 'relink', mediaId, replacement: outcome.media });
  await editor.refreshMedia();
  return { ok: true };
}
