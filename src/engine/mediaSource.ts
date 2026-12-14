import { ALL_FORMATS, BlobSource, CustomSource, Input, UrlSource } from 'mediabunny';
import type { MediaAccess } from '../platform/storage';

/** The largest piece read in one go: the most `media_read` returns per call. */
const MAX_PIECE_BYTES = 4_194_304;

/**
 * Opens a stored or linked media file for Mediabunny without reading it whole. With the `url`
 * transport Mediabunny fetches byte ranges from the media URL; with `ipc` it reads through
 * `access.read`.
 *
 * @param access - The file, from `Storage.accessMedia`.
 * @returns The input; the caller disposes it.
 */
export function openMediaInput(access: MediaAccess): Input {
  const source =
    access.transport === 'url'
      ? new UrlSource(access.url, {
          // A file on the device either reads or it does not: retry twice, then fail, rather
          // than retrying forever as for a network.
          getRetryDelay: (previousAttempts) => (previousAttempts <= 2 ? previousAttempts : null),
        })
      : new CustomSource({
          getSize: () => access.sizeBytes,
          read: (start, end) => access.read(start, end - start),
          // Each read is a round trip to the Rust core, so fewer, larger reads are better.
          prefetchProfile: 'network',
        });
  return new Input({ source, formats: ALL_FORMATS });
}

/**
 * Opens a file the person chose in the page (a `File` or other `Blob`) for Mediabunny, reading it
 * in pieces.
 *
 * @param blob - The file.
 * @returns The input; the caller disposes it.
 */
export function openBlobInput(blob: Blob): Input {
  return new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
}

/**
 * Reads a whole media file into a Blob, in pieces of at most 4 194 304 bytes. For images only:
 * videos are read by range through {@link openMediaInput}.
 *
 * @param access - The file, from `Storage.accessMedia`.
 * @returns The file's contents.
 * @throws Error when the file ends before its reported size.
 */
export async function readMediaBlob(access: MediaAccess): Promise<Blob> {
  const pieces: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  while (offset < access.sizeBytes) {
    const piece = await access.read(offset, Math.min(MAX_PIECE_BYTES, access.sizeBytes - offset));
    if (piece.byteLength === 0) {
      throw new Error('Reading the file failed: it ended before its reported size.');
    }
    pieces.push(new Uint8Array(piece));
    offset += piece.byteLength;
  }
  return new Blob(pieces);
}
