import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { MediaStorage } from '../project/schema';
import { DESKTOP_PLATFORMS } from './appInfo';
import {
  abortError,
  type CopyOptions,
  type ImportedFile,
  type MediaAccess,
  type MediaTransport,
  type ProjectSummary,
  type Storage,
  StorageError,
} from './storage';

/** The most bytes `media_read` returns in one call. */
const MAX_READ_BYTES = 4_194_304;

/** A project as `project_list` reports it. */
interface RawSummary {
  id: string;
  name: string;
  updatedAt: number;
  durationSeconds: number;
  posterPath: string | null;
  /** When the poster was last written, in milliseconds since 1970; `null` with no poster. */
  posterModified: number | null;
  readable: boolean;
}

/** What `media_locate` reports. */
interface Location {
  exists: boolean;
  path: string | null;
  sizeBytes: number;
}

/**
 * How many bytes each `media_import_append` call carries. Android's IPC sends bodies as JSON
 * arrays, so its chunks are smaller.
 *
 * @param platform - The platform from `getAppInfo`.
 * @returns 1 048 576 on Android, 4 194 304 elsewhere.
 */
export function chunkBytesFor(platform: string): number {
  return platform === 'android' ? 1_048_576 : 4_194_304;
}

/**
 * How Mediabunny reads media on a platform. Android's web view is reported to fail later range
 * requests to the asset protocol, so it reads through IPC.
 *
 * @param platform - The platform from `getAppInfo`.
 * @returns `ipc` on Android, `url` elsewhere.
 */
export function transportFor(platform: string): MediaTransport {
  return platform === 'android' ? 'ipc' : 'url';
}

/**
 * Turns a command's rejection into a {@link StorageError}: the Rust core rejects with
 * `{ code, message }`; anything else becomes code `io`.
 *
 * @param error - The rejection.
 * @returns The error.
 */
function toStorageError(error: unknown): StorageError {
  if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
    const { code, message } = error;
    if (typeof code === 'string' && typeof message === 'string') {
      return new StorageError(code, message);
    }
  }
  return new StorageError('io', error instanceof Error ? error.message : String(error));
}

/**
 * Calls a Rust command, rejecting with a {@link StorageError}.
 *
 * @param command - The command name.
 * @param args - Its arguments, or a raw body.
 * @param headers - Headers sent with a raw body.
 * @returns The command's result.
 */
async function call<T>(
  command: string,
  args?: Record<string, unknown> | Uint8Array,
  headers?: Record<string, string>,
): Promise<T> {
  try {
    return await (headers ? invoke<T>(command, args, { headers }) : invoke<T>(command, args));
  } catch (error) {
    throw toStorageError(error);
  }
}

/**
 * Copies a file into the app through the `media_import_*` commands, one slice at a time.
 *
 * @param chunkBytes - The slice size.
 * @param projectId - The project.
 * @param mediaId - The media id, which names the stored file.
 * @param file - The file; only its slices are read.
 * @param options - Progress and cancellation.
 * @returns The stored file.
 */
async function copyInChunks(
  chunkBytes: number,
  projectId: string,
  mediaId: string,
  file: File,
  options: CopyOptions,
): Promise<ImportedFile> {
  const { signal, onProgress } = options;
  if (signal?.aborted) {
    throw abortError();
  }
  await call('media_import_begin', { projectId, mediaId, fileName: file.name });
  try {
    for (let offset = 0; offset < file.size; offset += chunkBytes) {
      if (signal?.aborted) {
        throw abortError();
      }
      const chunk = new Uint8Array(await file.slice(offset, offset + chunkBytes).arrayBuffer());
      await call('media_import_append', chunk, {
        'x-project-id': projectId,
        'x-media-id': mediaId,
        'x-offset': String(offset),
      });
      onProgress?.(Math.min(1, (offset + chunk.byteLength) / file.size));
    }
    if (signal?.aborted) {
      throw abortError();
    }
    const finished = await call<{ file: string; sizeBytes: number }>('media_import_finish', {
      projectId,
      mediaId,
    });
    onProgress?.(1);
    return { storage: { kind: 'stored', file: finished.file }, name: file.name };
  } catch (error) {
    // Remove the partial file; a failure here must not hide the error that caused it.
    await call('media_import_cancel', { projectId, mediaId }).catch(() => undefined);
    throw error;
  }
}

/**
 * Creates the storage the app uses, backed by the Rust core's commands. Media URLs come from the
 * asset protocol (`convertFileSrc`).
 *
 * @param platform - The platform from `getAppInfo`.
 * @returns The storage: mode `link` on desktop platforms, `copy` on phones.
 */
export function createTauriStorage(platform: string): Storage {
  const mode = DESKTOP_PLATFORMS.includes(platform) ? 'link' : 'copy';
  const transport = transportFor(platform);
  const chunkBytes = chunkBytesFor(platform);

  return {
    mode,

    async listProjects(): Promise<ProjectSummary[]> {
      const list = await call<RawSummary[]>('project_list');
      return list.map(({ posterPath, posterModified, ...summary }) => ({
        ...summary,
        // Versioned by the poster's modification time, so a new poster is not served from a cache.
        posterUrl:
          posterPath === null
            ? null
            : `${convertFileSrc(posterPath)}?v=${String(Math.round(posterModified ?? 0))}`,
      }));
    },

    async loadProject(id: string): Promise<unknown> {
      const text = await call<string>('project_load', { id });
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new StorageError('invalid-json', 'The project file cannot be read.');
      }
    },

    async saveProject(id: string, project: unknown): Promise<void> {
      await call('project_save', { id, json: JSON.stringify(project) });
    },

    async renameProject(id: string, name: string): Promise<void> {
      await call('project_rename', { id, name });
    },

    async deleteProject(id: string): Promise<void> {
      await call('project_delete', { id });
    },

    async savePoster(id: string, jpeg: Blob): Promise<void> {
      // A poster is a small image, so reading it whole is fine.
      const bytes = new Uint8Array(await jpeg.arrayBuffer());
      await call('project_save_poster', bytes, { 'x-project-id': id });
    },

    async pickMedia(accept): Promise<ImportedFile | null> {
      const picked = await call<{ path: string; name: string } | null>('media_pick', { accept });
      return picked && { storage: { kind: 'linked', path: picked.path }, name: picked.name };
    },

    copyMedia(projectId, mediaId, file, options = {}): Promise<ImportedFile> {
      return copyInChunks(chunkBytes, projectId, mediaId, file, options);
    },

    async accessMedia(projectId: string, storage: MediaStorage): Promise<MediaAccess | null> {
      const location = await call<Location>('media_locate', { projectId, storage });
      if (!location.exists || location.path === null) {
        return null;
      }
      const sizeBytes = location.sizeBytes;
      return {
        url: convertFileSrc(location.path),
        sizeBytes,
        transport,
        async read(offset: number, length: number): Promise<Uint8Array> {
          const end = Math.min(offset + length, sizeBytes);
          const pieces: Uint8Array[] = [];
          let position = offset;
          while (position < end) {
            const piece = new Uint8Array(
              await call<ArrayBuffer>('media_read', {
                projectId,
                storage,
                offset: position,
                length: Math.min(MAX_READ_BYTES, end - position),
              }),
            );
            if (piece.byteLength === 0) {
              break;
            }
            pieces.push(piece);
            position += piece.byteLength;
          }
          if (pieces.length === 1 && pieces[0]) {
            return pieces[0];
          }
          const bytes = new Uint8Array(position - offset);
          let at = 0;
          for (const piece of pieces) {
            bytes.set(piece, at);
            at += piece.byteLength;
          }
          return bytes;
        },
      };
    },

    async sweepMedia(projectId: string, keep: readonly string[]): Promise<void> {
      await call('media_sweep', { projectId, keep: [...keep] });
    },
  };
}
