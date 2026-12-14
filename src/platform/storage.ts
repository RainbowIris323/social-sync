import type { MediaStorage } from '../project/schema';
import type { FetchFrom } from './sources';

/**
 * How media bytes reach Mediabunny: `url` fetches byte ranges from the media URL (the asset
 * protocol in the app), `ipc` reads them through the `media_read` command.
 */
export type MediaTransport = 'url' | 'ipc';

/** A way to read one media file, which {@link Storage.accessMedia} returns while the file exists. */
export interface MediaAccess {
  /** A URL a `<video>` or `<img>` element can load. In the app, an asset-protocol URL. */
  url: string;
  /** The file size in bytes. */
  sizeBytes: number;
  /** How Mediabunny should read the file. */
  transport: MediaTransport;
  /**
   * Reads bytes from the file.
   *
   * @param offset - The first byte.
   * @param length - How many bytes to read.
   * @returns `length` bytes, or fewer at the end of the file.
   */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** Which files a picker offers: videos, images, both (`visual`), or music (`audio`). */
export type PickAccept = 'video' | 'image' | 'visual' | 'audio';

/** One project as the projects home lists it. */
export interface ProjectSummary {
  /** The project id. */
  id: string;
  /** The project name; the id when the file cannot be read. */
  name: string;
  /** When the project was last changed, in milliseconds since 1970. */
  updatedAt: number;
  /** The total length of the project's clips, in seconds. */
  durationSeconds: number;
  /**
   * A URL of the project's poster image, or `null` when it has none. The URL changes when the
   * poster is written again, so a list made after a new poster never shows a cached old one.
   */
  posterUrl: string | null;
  /** Whether the project file can be read; an unreadable one is still listed. */
  readable: boolean;
}

/** A media file brought into a project, by picking it in place or by copying it. */
export interface ImportedFile {
  /** Where the file's bytes live. */
  storage: MediaStorage;
  /** The file's name, for showing. */
  name: string;
}

/** Options for {@link Storage.copyMedia}. */
export interface CopyOptions {
  /** Called as the copy advances, with the fraction copied from 0 to 1; the last call is 1. */
  onProgress?: (fraction: number) => void;
  /** Cancels the copy; the promise then rejects with a `DOMException` named `AbortError`. */
  signal?: AbortSignal;
}

/** A file fetched from a link into a project; its kind was decided from its first bytes. */
export interface FetchedFile extends ImportedFile {
  /** Whether the file is an image or a video. */
  kind: 'image' | 'video';
}

/** Options for {@link Storage.fetchMedia}. */
export interface FetchOptions {
  /**
   * Called as the fetch advances, with the fraction received from 0 to 1, or `null` when the site
   * did not say how large the file is.
   */
  onProgress?: (fraction: number | null) => void;
  /** Cancels the fetch; the promise then rejects with a `DOMException` named `AbortError`. */
  signal?: AbortSignal;
}

/** Where projects and their media are kept. The app uses Rust commands; tests use memory. */
export interface Storage {
  /** `link`: files stay where they are (desktop). `copy`: files are copied into the app (phones). */
  readonly mode: 'link' | 'copy';
  /**
   * Lists every project.
   *
   * @returns The projects, newest first.
   */
  listProjects(): Promise<ProjectSummary[]>;
  /**
   * Loads a project document. The caller validates it.
   *
   * @param id - The project id.
   * @returns The parsed JSON.
   */
  loadProject(id: string): Promise<unknown>;
  /**
   * Saves a project document, replacing the old one atomically.
   *
   * @param id - The project id, which must equal the document's `id`.
   * @param project - The document, saved as JSON.
   */
  saveProject(id: string, project: unknown): Promise<void>;
  /**
   * Changes only a project's name.
   *
   * @param id - The project id.
   * @param name - The new name.
   */
  renameProject(id: string, name: string): Promise<void>;
  /**
   * Deletes a project, its poster and the media copied into it.
   *
   * @param id - The project id.
   */
  deleteProject(id: string): Promise<void>;
  /**
   * Saves a project's poster.
   *
   * @param id - The project id.
   * @param jpeg - The poster as a JPEG.
   */
  savePoster(id: string, jpeg: Blob): Promise<void>;
  /**
   * Lets the person pick a file to use where it is. Only in mode `link`.
   *
   * @param accept - Which files to offer.
   * @returns The picked file, or `null` when the person cancelled.
   */
  pickMedia(accept: PickAccept): Promise<ImportedFile | null>;
  /**
   * Copies a file into the app in chunks, never reading it whole. In mode `copy`, and in mode
   * `link` for a file that has no path to link to (one pasted or dropped).
   *
   * @param projectId - The project the file belongs to.
   * @param mediaId - The media entry's id, which names the stored file.
   * @param file - The file to copy.
   * @param options - Progress and cancellation.
   * @returns The stored file.
   */
  copyMedia(
    projectId: string,
    mediaId: string,
    file: File,
    options?: CopyOptions,
  ): Promise<ImportedFile>;
  /**
   * Fetches a file from another site into the project's media folder, through the Rust core. A
   * refused or failed fetch leaves nothing behind.
   *
   * @param projectId - The project the file belongs to.
   * @param mediaId - The media entry's id, which names the stored file.
   * @param from - Where to fetch it from.
   * @param options - Progress and cancellation.
   * @returns The stored file, with its name and kind.
   */
  fetchMedia(
    projectId: string,
    mediaId: string,
    from: FetchFrom,
    options?: FetchOptions,
  ): Promise<FetchedFile>;
  /**
   * Removes a file stored in a project, such as a fetched file that was then refused. Does
   * nothing for a linked file.
   *
   * @param projectId - The project the file belongs to.
   * @param storage - Where the file's bytes live.
   */
  discardMedia(projectId: string, storage: MediaStorage): Promise<void>;
  /**
   * Finds a media file.
   *
   * @param projectId - The project the file belongs to.
   * @param storage - Where the file's bytes live.
   * @returns A way to read it, or `null` when the file is gone.
   */
  accessMedia(projectId: string, storage: MediaStorage): Promise<MediaAccess | null>;
  /**
   * Removes the files copied into a project that it no longer uses, and unfinished copies.
   *
   * @param projectId - The project.
   * @param keep - The stored file names still in use.
   */
  sweepMedia(projectId: string, keep: readonly string[]): Promise<void>;
}

/**
 * A storage failure with a stable code: `not-found`, `invalid-id`, `invalid-json`, `bad-offset`,
 * `not-granted`, `no-space` or `io`; a fetch may also fail with `refused`, `network` or `busy`.
 */
export class StorageError extends Error {
  /** What went wrong, as a stable code. */
  readonly code: string;

  /**
   * Creates the error.
   *
   * @param code - The failure's code.
   * @param message - A sentence a person can read.
   */
  constructor(code: string, message: string) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}

/** The pattern of project and media ids: 1 to 64 letters, digits or hyphens. */
export const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The extension a copied file is stored under: the lower-cased letters and digits of the name's
 * extension when there are 1 to 8 of them, `bin` otherwise. Mirrors the Rust core.
 *
 * @param fileName - The original file name.
 * @returns The extension, without a dot.
 */
export function storedExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const extension = dot < 0 ? '' : fileName.slice(dot + 1).replace(/[^A-Za-z0-9]/g, '');
  return extension.length >= 1 && extension.length <= 8 ? extension.toLowerCase() : 'bin';
}

/**
 * Returns the rejection to throw when a copy of a picked file, or a fetch from a link or an image
 * service, is cancelled.
 *
 * @returns A `DOMException` named `AbortError`.
 */
export function abortError(): DOMException {
  return new DOMException('The copy or fetch was cancelled.', 'AbortError');
}
