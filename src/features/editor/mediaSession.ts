import { readMediaBlob } from '../../engine/mediaSource';
import type { PreviewSource } from '../../engine/previewPlayer';
import { loadImageLayer } from '../../engine/probe';
import { recordError } from '../../platform/errorLog';
import type { MediaAccess, Storage } from '../../platform/storage';
import type { MediaEntry, Project } from '../../project/schema';
import { messageOf } from '../common/useDiagnostics';

/**
 * Whether a project's media can be read now: how to read it and show it (a sound file has no
 * preview source: `null`); `missing` when the file
 * is gone; or `unreadable` with the reason when it is there but cannot be opened or decoded.
 */
export type MediaStatus =
  | { state: 'ready'; access: MediaAccess; source: PreviewSource | null }
  | { state: 'missing' }
  | { state: 'unreadable'; reason: string };

/**
 * Finds one media file and prepares its preview source.
 *
 * @param storage - The storage.
 * @param projectId - The project.
 * @param media - The media entry.
 * @returns Its status.
 */
async function resolveOne(
  storage: Storage,
  projectId: string,
  media: MediaEntry,
): Promise<MediaStatus> {
  try {
    const access = await storage.accessMedia(projectId, media.storage);
    if (!access) {
      return { state: 'missing' };
    }
    if (media.kind === 'video') {
      return { state: 'ready', access, source: { kind: 'video', url: access.url } };
    }
    if (media.kind === 'audio') {
      return { state: 'ready', access, source: null };
    }
    const image = await loadImageLayer(await readMediaBlob(access));
    return { state: 'ready', access, source: { kind: 'image', image } };
  } catch (error) {
    const reason = messageOf(error);
    recordError(`Opening ${media.name} failed: ${reason}`);
    return { state: 'unreadable', reason };
  }
}

/**
 * Finds each media file of a project: a video gets its URL for the preview, an image is decoded
 * once. A file that is gone is `missing`; one that is there but cannot be read is `unreadable`
 * with the reason. Either way the project still opens.
 *
 * @param storage - The storage.
 * @param projectId - The project.
 * @param media - The media entries to find.
 * @returns Each entry's status, by media id. An image's picture is an `ImageBitmap` that the
 *   caller closes when it is done with it.
 */
export async function resolveMedia(
  storage: Storage,
  projectId: string,
  media: readonly MediaEntry[],
): Promise<Map<string, MediaStatus>> {
  const statuses = await Promise.all(media.map((m) => resolveOne(storage, projectId, m)));
  return new Map(media.map((m, i) => [m.id, statuses[i] ?? { state: 'missing' }]));
}

/**
 * Drops the media entries that no clip, overlay or music item uses.
 *
 * @param project - The project as loaded.
 * @returns The project without them, or the same project when all are used.
 */
export function withoutUnusedMedia(project: Project): Project {
  const used = new Set([
    ...project.segments.map((s) => s.mediaId),
    ...project.overlays.map((o) => o.mediaId),
    ...project.music.map((m) => m.mediaId),
  ]);
  const media = project.media.filter((m) => used.has(m.id));
  return media.length === project.media.length ? project : { ...project, media };
}

/**
 * Releases a decoded image of a media status.
 *
 * @param status - The status, or `undefined`.
 */
export function closeImage(status: MediaStatus | undefined): void {
  if (status?.state === 'ready' && status.source?.kind === 'image') {
    const { image } = status.source;
    if ('close' in image && typeof image.close === 'function') {
      image.close();
    }
  }
}

/**
 * Collects the readable media's ways in.
 *
 * @param media - The media statuses.
 * @returns Each ready media's access, by media id.
 */
export function accessOf(media: ReadonlyMap<string, MediaStatus>): Map<string, MediaAccess> {
  const access = new Map<string, MediaAccess>();
  for (const [id, status] of media) {
    if (status.state === 'ready') {
      access.set(id, status.access);
    }
  }
  return access;
}
