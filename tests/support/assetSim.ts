import { open, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import type { Plugin } from 'vite';

/** Where the served files come from. */
const FIXTURES = join(import.meta.dirname, '..', 'fixtures');

/** The URL prefix the plugin answers. */
const PREFIX = '/asset-sim/';

/**
 * The most bytes one range response carries. Tauri's asset protocol caps responses at 1 024 000
 * bytes; this is smaller so that the small fixtures also need several requests.
 */
export const ASSET_SIM_MAX_BYTES = 4096;

/** One request the plugin served, as `/asset-sim/__log` reports it. */
export interface AssetSimLogEntry {
  /** The requested path, for example `/asset-sim/landscape.mp4`. */
  path: string;
  /** The `Range` header, or `null` when the request had none. */
  range: string | null;
}

/** Content types by extension, as the asset protocol would guess them. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.wav': 'audio/wav',
};

/**
 * Parses a single-part `Range` header against a file size.
 *
 * @param header - The header, for example `bytes=0-15`, `bytes=100-` or `bytes=-16`.
 * @param size - The file size.
 * @returns The first and last byte, or `null` when the range cannot be satisfied.
 */
function parseRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) {
    return null;
  }
  const [, first = '', last = ''] = match;
  let start: number;
  let end: number;
  if (first === '') {
    if (last === '') {
      return null;
    }
    start = Math.max(0, size - Number(last));
    end = size - 1;
  } else {
    start = Number(first);
    end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  }
  if (start >= size || end < start) {
    return null;
  }
  return { start, end };
}

/**
 * Sends a response with a body.
 *
 * @param res - The response.
 * @param status - The status code.
 * @param headers - The headers.
 * @param body - The body.
 */
function send(
  res: ServerResponse,
  status: number,
  headers: Record<string, string>,
  body: Uint8Array | string = '',
): void {
  res.writeHead(status, headers);
  res.end(body);
}

/**
 * A Vite plugin that serves `tests/fixtures` at `/asset-sim/<fixture>` the way Tauri 2.13's asset
 * protocol serves media: a request with `Range` gets `206` with `Content-Range` and at most
 * {@link ASSET_SIM_MAX_BYTES} bytes, an unsatisfiable range gets `416` with
 * `Content-Range: bytes *\/<size>`, a request without `Range` gets `200` and the whole file, and a
 * missing fixture gets `404`. `/asset-sim/__log` returns, and clears, a JSON list of
 * {@link AssetSimLogEntry} for every request served.
 *
 * @returns The plugin.
 */
export function assetSim(): Plugin {
  let log: AssetSimLogEntry[] = [];
  return {
    name: 'asset-sim',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        if (!path.startsWith(PREFIX)) {
          next();
          return;
        }
        const name = decodeURIComponent(path.slice(PREFIX.length));
        if (name === '__log') {
          const entries = log;
          log = [];
          send(res, 200, { 'Content-Type': 'application/json' }, JSON.stringify(entries));
          return;
        }
        const range = req.headers.range ?? null;
        log.push({ path, range });
        void serveFixture(name, range, res).catch((error: unknown) => {
          send(res, 500, { 'Content-Type': 'text/plain' }, String(error));
        });
      });
    },
  };
}

/**
 * Answers one fixture request.
 *
 * @param name - The fixture's file name.
 * @param range - The `Range` header, if any.
 * @param res - The response.
 */
async function serveFixture(
  name: string,
  range: string | null,
  res: ServerResponse,
): Promise<void> {
  // Only plain file names: nothing outside the fixtures folder can be served.
  const file = /^[\w.-]+$/.test(name) && !name.startsWith('.') ? join(FIXTURES, name) : null;
  const info = file ? await stat(file).catch(() => null) : null;
  if (!file || !info?.isFile()) {
    send(res, 404, {});
    return;
  }
  const size = info.size;
  const headers: Record<string, string> = {
    'Content-Type': CONTENT_TYPES[extname(name)] ?? 'application/octet-stream',
  };
  if (range === null) {
    send(res, 200, { ...headers, 'Content-Length': String(size) }, await readBytes(file, 0, size));
    return;
  }
  const wanted = parseRange(range, size);
  if (!wanted) {
    send(res, 416, { 'Content-Range': `bytes */${String(size)}` });
    return;
  }
  const end = Math.min(wanted.end, wanted.start + ASSET_SIM_MAX_BYTES - 1);
  const length = end - wanted.start + 1;
  send(
    res,
    206,
    {
      ...headers,
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${String(wanted.start)}-${String(end)}/${String(size)}`,
      'Content-Length': String(length),
    },
    await readBytes(file, wanted.start, length),
  );
}

/**
 * Reads part of a file.
 *
 * @param file - The path.
 * @param start - The first byte.
 * @param length - How many bytes.
 * @returns The bytes.
 */
async function readBytes(file: string, start: number, length: number): Promise<Uint8Array> {
  const handle = await open(file, 'r');
  try {
    const bytes = new Uint8Array(length);
    const { bytesRead } = await handle.read(bytes, 0, length, start);
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
