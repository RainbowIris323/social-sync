import { invoke } from '@tauri-apps/api/core';
import type { ImageSearchPage, MediaSources } from './sources';
import { toStorageError } from './tauriStorage';

/**
 * Tells an image's type from its first bytes: PNG, JPEG or WebP.
 *
 * @param bytes - The image file.
 * @returns The MIME type; `image/jpeg` when the bytes are none of the three.
 */
function sniffImageType(bytes: Uint8Array): string {
  const starts = (offset: number, ...expected: number[]): boolean =>
    expected.every((value, index) => bytes[offset + index] === value);
  if (starts(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return 'image/png';
  }
  // "RIFF", four bytes of length, then "WEBP".
  if (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50)) {
    return 'image/webp';
  }
  return 'image/jpeg';
}

/**
 * Calls a Rust command, rejecting with a `StorageError`.
 *
 * @param command - The command name.
 * @param args - Its arguments.
 * @returns The command's result.
 */
async function call<T>(command: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw toStorageError(error);
  }
}

/**
 * Creates the image sources the app uses: the Rust core's `image_search` and `image_thumbnail`
 * commands, which make every request to the image services, and `automation_origin`.
 *
 * @returns The sources.
 */
export function createTauriSources(): MediaSources {
  return {
    searchImages(query: string, page: number): Promise<ImageSearchPage> {
      return call<ImageSearchPage>('image_search', { query, page });
    },

    async thumbnail(url: string): Promise<Blob> {
      // A raw body: an ArrayBuffer, or an array of numbers where the IPC sends JSON (Android).
      const bytes = new Uint8Array(await call<ArrayBuffer>('image_thumbnail', { url }));
      return new Blob([bytes], { type: sniffImageType(bytes) });
    },

    automationOrigin(): Promise<string | null> {
      return call<string | null>('automation_origin', {});
    },
  };
}
