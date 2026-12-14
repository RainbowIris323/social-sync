// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageResult, MediaSources } from '../../../platform/sources';
import { THUMBNAILS_AT_ONCE, useThumbnails } from './useThumbnails';

/** A result whose id and thumbnail link end in `n`. */
function result(n: number): ImageResult {
  return {
    source: 'openverse',
    id: `r${String(n)}`,
    title: `Picture ${String(n)}`,
    creator: 'Ann Lee',
    licence: 'CC BY 2.0',
    credit: 'Ann Lee · CC BY 2.0',
    attribution: `"Picture ${String(n)}" by Ann Lee, CC BY 2.0, via Openverse`,
    landingUrl: `https://example.org/${String(n)}`,
    thumbnailUrl: `https://example.org/${String(n)}/thumb.jpg`,
    width: 640,
    height: 480,
    pick: { kind: 'openverse', url: `https://example.org/${String(n)}.jpg` },
  };
}

/**
 * Sources whose thumbnails wait until the test answers them.
 *
 * @returns The sources, the `thumbnail` spy, and `answer`, which settles the call for a link.
 */
function heldSources() {
  const waiting = new Map<string, { resolve: (blob: Blob) => void; reject: () => void }>();
  const thumbnail = vi.fn(
    (url: string) =>
      new Promise<Blob>((resolve, reject) => {
        waiting.set(url, {
          resolve,
          reject: () => {
            reject(new Error('Not found'));
          },
        });
      }),
  );
  const sources: MediaSources = {
    searchImages: () => Promise.reject(new Error('Not used')),
    thumbnail,
    automationOrigin: () => Promise.resolve(null),
  };
  return {
    sources,
    thumbnail,
    answer: async (n: number, ok = true) => {
      const call = waiting.get(result(n).thumbnailUrl);
      await act(async () => {
        if (ok) {
          call?.resolve(new Blob([String(n)], { type: 'image/jpeg' }));
        } else {
          call?.reject();
        }
        await Promise.resolve();
      });
    },
  };
}

let made = 0;
const createUrl = vi.fn(() => `blob:thumb-${String((made += 1))}`);
const revokeUrl = vi.fn<(url: string) => void>();

beforeEach(() => {
  made = 0;
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeUrl });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
});

describe('useThumbnails', () => {
  it('asks for at most three thumbnails at a time, in order', async () => {
    const { sources, thumbnail, answer } = heldSources();
    const results = [1, 2, 3, 4, 5, 6, 7].map(result);
    const { result: hook } = renderHook(() => useThumbnails(sources, results));
    expect(THUMBNAILS_AT_ONCE).toBe(3);
    expect(thumbnail.mock.calls.map(([url]) => url)).toEqual(
      [1, 2, 3].map((n) => result(n).thumbnailUrl),
    );
    expect(hook.current.size).toBe(0);
    await answer(2);
    expect(thumbnail).toHaveBeenCalledTimes(4);
    expect(thumbnail).toHaveBeenLastCalledWith(result(4).thumbnailUrl);
    expect(hook.current).toEqual(new Map([['r2', 'blob:thumb-1']]));
    await answer(1);
    await answer(3);
    expect(thumbnail.mock.calls.map(([url]) => url)).toEqual(
      [1, 2, 3, 4, 5, 6].map((n) => result(n).thumbnailUrl),
    );
  });

  it('marks a failed thumbnail and does not ask again', async () => {
    const { sources, thumbnail, answer } = heldSources();
    const first = [1, 2].map(result);
    const { result: hook, rerender } = renderHook(
      ({ results }) => useThumbnails(sources, results),
      { initialProps: { results: first } },
    );
    await answer(1, false);
    await answer(2);
    expect(hook.current).toEqual(
      new Map([
        ['r1', null],
        ['r2', 'blob:thumb-1'],
      ]),
    );
    // A next page appended: only the new result is asked for.
    rerender({ results: [...first, result(3)] });
    expect(thumbnail.mock.calls.map(([url]) => url)).toEqual(
      [1, 2, 3].map((n) => result(n).thumbnailUrl),
    );
    expect(hook.current.get('r1')).toBeNull();
    expect(revokeUrl).not.toHaveBeenCalled();
  });

  it('revokes its object URLs when the results change and on unmount', async () => {
    const { sources, answer } = heldSources();
    const {
      result: hook,
      rerender,
      unmount,
    } = renderHook(({ results }) => useThumbnails(sources, results), {
      initialProps: { results: [1, 2].map(result) },
    });
    await answer(1);
    await answer(2);
    expect(hook.current).toEqual(
      new Map([
        ['r1', 'blob:thumb-1'],
        ['r2', 'blob:thumb-2'],
      ]),
    );
    // A new search: what is no longer shown is given back, and is not in the map.
    rerender({ results: [2, 5].map(result) });
    expect(revokeUrl.mock.calls).toEqual([['blob:thumb-1']]);
    expect(hook.current).toEqual(new Map([['r2', 'blob:thumb-2']]));
    await answer(5);
    expect(hook.current.get('r5')).toBe('blob:thumb-3');
    unmount();
    expect(revokeUrl.mock.calls.map(([url]) => url)).toEqual([
      'blob:thumb-1',
      'blob:thumb-2',
      'blob:thumb-3',
    ]);
  });

  it('makes no object URL for an answer that comes after the results changed or it went away', async () => {
    const { sources, answer } = heldSources();
    const {
      result: hook,
      rerender,
      unmount,
    } = renderHook(({ results }) => useThumbnails(sources, results), {
      initialProps: { results: [1, 2].map(result) },
    });
    rerender({ results: [3].map(result) });
    await answer(1);
    expect(hook.current.size).toBe(0);
    unmount();
    await answer(2);
    await answer(3);
    expect(createUrl).not.toHaveBeenCalled();
  });
});
