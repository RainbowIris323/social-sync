// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { type MediaProbe, probeImage } from '../../engine/probe';
import { createMemorySources } from '../../platform/memorySources';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { type FetchOptions, StorageError } from '../../platform/storage';
import { sampleProject } from '../../project/sampleProject';
import { EditorContext } from './EditorContext';
import type { EditorHandle } from './useEditor';
import { useMediaFetch } from './useMediaFetch';

vi.mock('../../engine/probe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/probe')>()),
  probeImage: vi.fn(),
}));

const IMAGE: MediaProbe = {
  kind: 'image',
  durationSeconds: 0,
  codedSize: { width: 320, height: 180 },
  rotation: 0,
  hasAudio: false,
  videoCodec: null,
  audioCodec: null,
  videoDecodable: true,
  audioDecodable: false,
  hdr: false,
};

const URL_A = 'https://example.com/a.png';
const from = { kind: 'link', url: URL_A } as const;

/**
 * A memory storage whose fetches wait until the test lets them go.
 *
 * @returns The storage, its `fetchMedia` spy, and `release`, which lets the waiting fetches run.
 */
function gatedStorage(): {
  storage: ReturnType<typeof createMemoryStorage>;
  fetchSpy: MockInstance<ReturnType<typeof createMemoryStorage>['fetchMedia']>;
  release: () => void;
} {
  const storage = createMemoryStorage({
    urlFor: (file) => `blob:${file.name}`,
    fetches: { [URL_A]: new File(['png'], 'a.png', { type: 'image/png' }) },
  });
  const fetchMedia = storage.fetchMedia.bind(storage);
  const waiting: (() => void)[] = [];
  const fetchSpy = vi.spyOn(storage, 'fetchMedia').mockImplementation(
    (projectId: string, mediaId: string, source, options?: FetchOptions) =>
      new Promise((resolve, reject) => {
        options?.onProgress?.(0.5);
        waiting.push(() => {
          fetchMedia(projectId, mediaId, source, options).then(resolve, reject);
        });
      }),
  );
  return {
    storage,
    fetchSpy,
    release: () => {
      for (const go of waiting.splice(0)) {
        go();
      }
    },
  };
}

/**
 * Renders the hook inside a stand-in editor that holds the storage.
 *
 * @param storage - The storage.
 * @param onImported - What the hook hands finished media to.
 * @returns The rendered hook.
 */
function renderFetch(
  storage: ReturnType<typeof createMemoryStorage>,
  onImported: Parameters<typeof useMediaFetch>[0]['onImported'],
): ReturnType<typeof renderHook<ReturnType<typeof useMediaFetch>, unknown>> {
  const editor = {
    project: sampleProject(),
    storage,
    sources: createMemorySources(),
  } as unknown as EditorHandle;
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <EditorContext.Provider value={editor}>{children}</EditorContext.Provider>
  );
  return renderHook(() => useMediaFetch({ onImported }), { wrapper });
}

beforeEach(() => {
  vi.mocked(probeImage).mockResolvedValue(IMAGE);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useMediaFetch', () => {
  it('hands the fetched media over once, and not after cancel or unmount', async () => {
    const onImported = vi.fn();
    const { storage, fetchSpy, release } = gatedStorage();
    const { result, unmount } = renderFetch(storage, onImported);

    // A finished fetch is handed over once, with its progress shown meanwhile.
    act(() => {
      result.current.start(from, { sourceUrl: URL_A });
    });
    expect(result.current.fetching).toEqual({ fraction: 0.5 });
    act(() => {
      // A second press while fetching is ignored.
      result.current.start(from);
    });
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.fetching).toBeNull();
    });
    expect(onImported).toHaveBeenCalledTimes(1);
    expect(onImported).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'image', name: 'a.png', sourceUrl: URL_A }),
      [],
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // After Cancel, nothing is handed over and nothing is kept.
    act(() => {
      result.current.start(from);
    });
    act(() => {
      result.current.cancel();
    });
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.fetching).toBeNull();
    });
    expect(result.current.problem).toBeNull();
    expect(onImported).toHaveBeenCalledTimes(1);

    // After the component goes, the fetch is aborted and nothing is handed over.
    act(() => {
      result.current.start(from);
    });
    const signal = fetchSpy.mock.calls.at(-1)?.[3]?.signal;
    const lastFetch = fetchSpy.mock.results.at(-1)?.value as Promise<unknown>;
    unmount();
    expect(signal?.aborted).toBe(true);
    release();
    await expect(lastFetch).rejects.toSatisfy(
      (error) => (error as { name?: unknown }).name === 'AbortError',
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onImported).toHaveBeenCalledTimes(1);
    // Only the first fetch's file is kept.
    expect(storage.files.size).toBe(1);
  });

  it('discards a file whose fetch finishes after the component has gone', async () => {
    const storage = createMemoryStorage({
      urlFor: (file) => `blob:${file.name}`,
      fetches: { [URL_A]: new File(['png'], 'a.png', { type: 'image/png' }) },
    });
    const fetchMedia = storage.fetchMedia.bind(storage);
    let finish: () => void = () => undefined;
    // The core finishes the file even though the page stopped waiting for it.
    const fetchSpy = vi.spyOn(storage, 'fetchMedia').mockImplementation(
      (projectId: string, mediaId: string, source) =>
        new Promise((resolve, reject) => {
          finish = () => {
            fetchMedia(projectId, mediaId, source).then(resolve, reject);
          };
        }),
    );
    const discardSpy = vi.spyOn(storage, 'discardMedia');
    const onImported = vi.fn();
    const { result, unmount } = renderFetch(storage, onImported);
    act(() => {
      result.current.start(from);
    });
    const fetched = fetchSpy.mock.results.at(-1)?.value as Promise<{ storage: unknown }>;
    unmount();
    finish();
    const { storage: file } = await fetched;
    await waitFor(() => {
      expect(discardSpy).toHaveBeenCalledExactlyOnceWith(sampleProject().id, file);
    });
    expect(file).toMatchObject({ kind: 'stored' });
    expect(storage.files.size).toBe(0);
    expect(onImported).not.toHaveBeenCalled();
  });

  it('gives the media to `then` instead of onImported when it is given', async () => {
    const onImported = vi.fn();
    const then = vi.fn();
    const { storage, release } = gatedStorage();
    const { result } = renderFetch(storage, onImported);
    act(() => {
      result.current.start(from, { attribution: 'A credit' }, then);
    });
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(then).toHaveBeenCalledTimes(1);
    });
    expect(then).toHaveBeenCalledWith(expect.objectContaining({ attribution: 'A credit' }));
    expect(onImported).not.toHaveBeenCalled();
  });

  it('keeps a refusal to show, until it is dismissed or a new fetch starts', async () => {
    const sentence = 'This link is a web page, not a file.';
    const storage = createMemoryStorage({
      fetches: { [URL_A]: new StorageError('refused', sentence) },
    });
    const onImported = vi.fn();
    const { result } = renderFetch(storage, onImported);
    act(() => {
      result.current.start(from);
    });
    await waitFor(() => {
      expect(result.current.problem).toBe(sentence);
    });
    expect(result.current.fetching).toBeNull();
    act(() => {
      result.current.dismiss();
    });
    expect(result.current.problem).toBeNull();
    expect(onImported).not.toHaveBeenCalled();
  });
});
