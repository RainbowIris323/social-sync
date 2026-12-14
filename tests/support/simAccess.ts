import type { MediaAccess, MediaTransport } from '../../src/platform/storage';

/**
 * The asset simulator's JSON log of served requests.
 *
 * @returns Each request's path and `Range` header since the last call, which clears the log.
 */
export async function takeAssetSimLog(): Promise<{ path: string; range: string | null }[]> {
  const response = await fetch('/asset-sim/__log');
  return (await response.json()) as { path: string; range: string | null }[];
}

/**
 * Reads bytes from a URL by range, repeating while the server sends less than asked, as an IPC
 * read would return them.
 *
 * @param url - The URL.
 * @param offset - The first byte.
 * @param length - How many bytes.
 * @returns The bytes; fewer at the end of the file.
 * @throws Error when the server answers with anything but `206`.
 */
async function readRange(url: string, offset: number, length: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(length);
  let filled = 0;
  while (filled < length) {
    const first = offset + filled;
    const response = await fetch(url, {
      headers: { Range: `bytes=${String(first)}-${String(offset + length - 1)}` },
    });
    if (response.status !== 206) {
      throw new Error(`Range read failed: HTTP ${String(response.status)}`);
    }
    const piece = new Uint8Array(await response.arrayBuffer());
    if (piece.byteLength === 0) {
      break;
    }
    bytes.set(piece, filled);
    filled += piece.byteLength;
  }
  return bytes.subarray(0, filled);
}

/**
 * Builds a {@link MediaAccess} for a fixture served by the asset simulator, as `accessMedia`
 * would return it in the app. Its `read` fetches byte ranges, standing in for `media_read`.
 *
 * @param fixture - The fixture's file name in `tests/fixtures`.
 * @param transport - The transport to report; `url` by default.
 * @returns The access.
 * @throws Error when the fixture is not served.
 */
export async function simAccess(
  fixture: string,
  transport: MediaTransport = 'url',
): Promise<MediaAccess> {
  const url = `/asset-sim/${fixture}`;
  const response = await fetch(url, { headers: { Range: 'bytes=0-0' } });
  const total = /\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '')?.[1];
  if (response.status !== 206 || total === undefined) {
    throw new Error(`Fixture ${fixture} is not served: HTTP ${String(response.status)}`);
  }
  return {
    url,
    sizeBytes: Number(total),
    transport,
    read: (offset, length) => readRange(url, offset, length),
  };
}
