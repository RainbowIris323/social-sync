import { describe, expect, it } from 'vitest';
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
});
