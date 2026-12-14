import type { MediaStorage } from '../project/schema';
import {
  abortError,
  type CopyOptions,
  ID_PATTERN,
  type ImportedFile,
  type MediaAccess,
  type ProjectSummary,
  type Storage,
  StorageError,
  storedExtension,
} from './storage';

/** Options for {@link createMemoryStorage}. */
export interface MemoryStorageOptions {
  /** `copy` (the default) behaves like a phone, `link` like desktop. */
  mode?: 'link' | 'copy';
  /** Makes a media URL for a file; object URLs by default. Called once per file. */
  urlFor?: (file: File) => string;
  /** What {@link Storage.pickMedia} returns, in order; `null` once they are used up. */
  picks?: File[];
}

/**
 * Checks an id as the Rust core does.
 *
 * @param id - The id.
 * @throws {@link StorageError} with code `invalid-id` when it is not 1 to 64 letters, digits or
 *   hyphens.
 */
function checkId(id: string): void {
  if (!ID_PATTERN.test(id)) {
    throw new StorageError('invalid-id', 'The id must be 1 to 64 letters, digits or hyphens.');
  }
}

/**
 * Reads a number field of a parsed project.
 *
 * @param value - The field.
 * @returns The number, or 0 when it is not one.
 */
function numberOr0(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}

/**
 * The sum of `sourceEnd - sourceStart` over a project's top-level `segments`.
 *
 * @param project - The parsed project.
 * @returns The duration in seconds.
 */
function durationOf(project: Record<string, unknown>): number {
  const segments = project.segments;
  if (!Array.isArray(segments)) {
    return 0;
  }
  let total = 0;
  for (const segment of segments as unknown[]) {
    if (typeof segment === 'object' && segment !== null) {
      const { sourceStart, sourceEnd } = segment as Record<string, unknown>;
      total += Math.max(0, numberOr0(sourceEnd) - numberOr0(sourceStart));
    }
  }
  return total;
}

/**
 * Creates storage held in memory, for tests. Projects are kept as JSON text, so a loaded project
 * never shares objects with the saved one.
 *
 * @param options - The mode, how media URLs are made, and what picking returns.
 * @returns The storage, and `files`: the media, keyed by stored file name or linked path. Deleting
 *   an entry makes that media missing.
 */
export function createMemoryStorage(
  options: MemoryStorageOptions = {},
): Storage & { files: Map<string, File> } {
  const mode = options.mode ?? 'copy';
  const urlFor = options.urlFor ?? ((file: File) => URL.createObjectURL(file));
  const picks = [...(options.picks ?? [])];
  const files = new Map<string, File>();
  const projects = new Map<string, string>();
  const posters = new Map<string, File>();
  /** The stored file names copied into each project, so deleting a project removes them. */
  const storedBy = new Map<string, Set<string>>();
  const urls = new WeakMap<File, string>();
  let pickCount = 0;

  const urlOf = (file: File): string => {
    let url = urls.get(file);
    if (url === undefined) {
      url = urlFor(file);
      urls.set(file, url);
    }
    return url;
  };

  const loadText = (id: string): string => {
    checkId(id);
    const text = projects.get(id);
    if (text === undefined) {
      throw new StorageError('not-found', 'Opening the project failed: the file is missing.');
    }
    return text;
  };

  return {
    mode,
    files,

    listProjects(): Promise<ProjectSummary[]> {
      const list = [...projects].map(([id, text]): ProjectSummary => {
        const project = JSON.parse(text) as Record<string, unknown>;
        const poster = posters.get(id);
        return {
          id,
          name: typeof project.name === 'string' ? project.name : id,
          updatedAt: numberOr0(project.updatedAt),
          durationSeconds: durationOf(project),
          posterUrl: poster ? urlOf(poster) : null,
          readable: true,
        };
      });
      list.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
      return Promise.resolve(list);
    },

    loadProject(id: string): Promise<unknown> {
      return Promise.resolve().then(() => JSON.parse(loadText(id)) as unknown);
    },

    saveProject(id: string, project: unknown): Promise<void> {
      return Promise.resolve().then(() => {
        checkId(id);
        const isObject = typeof project === 'object' && project !== null && !Array.isArray(project);
        if (!isObject || (project as Record<string, unknown>).id !== id) {
          throw new StorageError(
            'invalid-json',
            'The project could not be saved: it is not a project with this id.',
          );
        }
        projects.set(id, JSON.stringify(project));
      });
    },

    renameProject(id: string, name: string): Promise<void> {
      return Promise.resolve().then(() => {
        const project = JSON.parse(loadText(id)) as Record<string, unknown>;
        projects.set(id, JSON.stringify({ ...project, name }));
      });
    },

    deleteProject(id: string): Promise<void> {
      return Promise.resolve().then(() => {
        checkId(id);
        projects.delete(id);
        posters.delete(id);
        for (const name of storedBy.get(id) ?? []) {
          files.delete(name);
        }
        storedBy.delete(id);
      });
    },

    savePoster(id: string, jpeg: Blob): Promise<void> {
      return Promise.resolve().then(() => {
        checkId(id);
        posters.set(id, new File([jpeg], `${id}.jpg`, { type: 'image/jpeg' }));
      });
    },

    pickMedia(): Promise<ImportedFile | null> {
      return Promise.resolve().then(() => {
        if (mode !== 'link') {
          throw new StorageError('io', 'Picking a file in place is only available on desktop.');
        }
        const file = picks.shift();
        if (!file) {
          return null;
        }
        pickCount += 1;
        const path = `/picked/${String(pickCount)}/${file.name}`;
        files.set(path, file);
        return { storage: { kind: 'linked', path }, name: file.name };
      });
    },

    copyMedia(
      projectId: string,
      mediaId: string,
      file: File,
      copyOptions: CopyOptions = {},
    ): Promise<ImportedFile> {
      return Promise.resolve().then(() => {
        checkId(projectId);
        checkId(mediaId);
        if (copyOptions.signal?.aborted) {
          throw abortError();
        }
        const name = `${mediaId}.${storedExtension(file.name)}`;
        files.set(name, file);
        const stored = storedBy.get(projectId) ?? new Set<string>();
        stored.add(name);
        storedBy.set(projectId, stored);
        copyOptions.onProgress?.(1);
        return { storage: { kind: 'stored', file: name }, name: file.name };
      });
    },

    accessMedia(projectId: string, storage: MediaStorage): Promise<MediaAccess | null> {
      return Promise.resolve().then(() => {
        checkId(projectId);
        const file = files.get(storage.kind === 'stored' ? storage.file : storage.path);
        if (!file) {
          return null;
        }
        return {
          url: urlOf(file),
          sizeBytes: file.size,
          transport: 'url',
          async read(offset: number, length: number): Promise<Uint8Array> {
            return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
          },
        };
      });
    },

    sweepMedia(projectId: string, keep: readonly string[]): Promise<void> {
      return Promise.resolve().then(() => {
        checkId(projectId);
        const stored = storedBy.get(projectId);
        for (const name of stored ?? []) {
          if (!keep.includes(name)) {
            files.delete(name);
            stored?.delete(name);
          }
        }
      });
    },
  };
}
