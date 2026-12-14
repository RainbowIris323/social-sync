import { afterEach, describe, expect, it, vi } from 'vitest';
import { simAccess } from '../../../tests/support/simAccess';
import type { MediaAccess } from '../../platform/storage';
import { type CheckResult, runStorageChecks } from './storageChecks';

/**
 * Runs every check and collects the results.
 *
 * @param access - The file to check.
 * @returns The results, in the order yielded.
 */
async function collect(access: MediaAccess): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for await (const result of runStorageChecks(access)) {
    results.push(result);
  }
  return results;
}

/** What a stubbed body stream saw of its reader. */
interface BodyUse {
  /** How many chunks were pulled from it. */
  pulls: number;
  /** Whether it was cancelled. */
  cancelled: boolean;
}

/**
 * Makes a 4 MiB response body, as a web view that drops `Range` would send the whole file, that
 * records whether anything read or cancelled it. Nothing is pulled until someone reads.
 *
 * @param use - Updated as the body is read or cancelled.
 * @returns The body.
 */
function wholeFileBody(use: BodyUse): ReadableStream<Uint8Array> {
  const chunks = 64;
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        use.pulls += 1;
        controller.enqueue(new Uint8Array(64 * 1024));
        if (use.pulls === chunks) {
          controller.close();
        }
      },
      cancel() {
        use.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

const IDS = ['range-head', 'range-tail', 'video-element', 'mediabunny-url', 'mediabunny-ipc'];

describe('runStorageChecks', () => {
  it('passes all five checks on a file served like the asset protocol', async () => {
    const results = await collect(await simAccess('landscape.mp4'));
    expect(results.map((result) => result.id)).toEqual(IDS);
    for (const result of results) {
      expect(result, result.detail).toMatchObject({ ok: true });
    }
  });

  it('reports a missing file and still runs every check', async () => {
    const working = await simAccess('landscape.mp4');
    const missing: MediaAccess = {
      ...working,
      url: '/asset-sim/missing.mp4',
      read: () => Promise.reject(new Error('Reading the file failed: the file is missing.')),
    };
    const results = await collect(missing);
    expect(results.map((result) => result.id)).toEqual(IDS);
    expect(results[0]?.ok).toBe(false);
    expect(results[0]?.detail).toContain('404');
  });

  it('fails range-head without reading the body when the range is ignored', async () => {
    const use: BodyUse = { pulls: 0, cancelled: false };
    // Kept out of the shared asset simulator, whose log another test file checks for ranges.
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(new Response(wholeFileBody(use), { status: 200 })),
    );
    const access: MediaAccess = {
      url: '/no-range/landscape.mp4',
      sizeBytes: 4 * 1024 * 1024,
      transport: 'url',
      read: () => Promise.reject(new Error('not used')),
    };

    const checks = runStorageChecks(access);
    const first = await checks.next();
    await checks.return(undefined);

    expect(first.value).toMatchObject({ id: 'range-head', ok: false });
    expect((first.value as CheckResult).detail).toContain('200');
    expect(use).toEqual({ pulls: 0, cancelled: true });
  });
});
