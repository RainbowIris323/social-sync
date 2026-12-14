// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemorySources } from '../../../platform/memorySources';
import type { ImageResult, ImageSearchPage, MediaSources } from '../../../platform/sources';
import { StorageError } from '../../../platform/storage';
import type { MediaEntry } from '../../../project/schema';
import { EditorContext } from '../EditorContext';
import type { EditorHandle } from '../useEditor';
import type { MediaFetch } from '../useMediaFetch';
import { ImagesPane, MAX_PICK_PIXELS } from './ImagesPane';

/** A result from Wikimedia Commons. */
const LAKE: ImageResult = {
  source: 'commons',
  id: 'c1',
  title: 'Lake at dawn',
  creator: 'Ann Lee',
  licence: 'CC BY 2.0',
  credit: 'Ann Lee · CC BY 2.0',
  attribution: '"Lake at dawn" by Ann Lee, CC BY 2.0, via Wikimedia Commons',
  landingUrl: 'https://commons.wikimedia.org/wiki/File:Lake.jpg',
  thumbnailUrl: 'https://upload.wikimedia.org/thumb/Lake.jpg',
  width: 1600,
  height: 1200,
  pick: { kind: 'commons', title: 'File:Lake.jpg' },
};

/** A result from Openverse. */
const PIER: ImageResult = {
  ...LAKE,
  source: 'openverse',
  id: 'o1',
  title: 'Old pier',
  creator: 'Bo Ek',
  licence: 'CC0 1.0',
  credit: 'Bo Ek · CC0 1.0',
  attribution: '"Old pier" by Bo Ek, CC0 1.0, via Openverse',
  landingUrl: 'https://openverse.org/image/o1',
  thumbnailUrl: 'https://example.org/pier-thumb.jpg',
  pick: { kind: 'openverse', url: 'https://example.org/pier.jpg' },
};

/** A third result, for a second page. */
const DOCK: ImageResult = { ...PIER, id: 'o2', title: 'Dock', credit: 'Cy · CC BY 4.0' };

const LINE =
  'Images come from Openverse and Wikimedia Commons, which do not endorse this app. Each has its own licence: check it before you post.';

/** A fetched image. */
const PHOTO: MediaEntry = {
  id: 'm9',
  kind: 'image',
  name: 'Lake.jpg',
  durationSeconds: 0,
  codedSize: { width: 1600, height: 1200 },
  rotation: 0,
  hasAudio: false,
  storage: { kind: 'stored', file: 'm9.jpg' },
};

/** A page of results. */
const page = (results: ImageResult[], more = false, problems: string[] = []): ImageSearchPage => ({
  results,
  more,
  problems,
});

/** A stand-in for `useMediaFetch`, with its actions as spies. */
function fetcher(state: Partial<Pick<MediaFetch, 'fetching' | 'problem'>> = {}) {
  return {
    fetching: null,
    problem: null,
    start: vi.fn<MediaFetch['start']>(),
    cancel: vi.fn(),
    dismiss: vi.fn(),
    ...state,
  };
}

/**
 * Sources whose searches wait until the test answers them.
 *
 * @returns The sources, the searches asked, and `answer` and `fail`, which settle the search with
 *   the given index (the oldest by default).
 */
function heldSources() {
  const waiting: { resolve: (page: ImageSearchPage) => void; reject: (error: Error) => void }[] =
    [];
  const searches: { query: string; page: number }[] = [];
  const sources: MediaSources = {
    searchImages: (query, n) => {
      searches.push({ query, page: n });
      return new Promise((resolve, reject) => {
        waiting.push({ resolve, reject });
      });
    },
    thumbnail: () => Promise.resolve(new Blob(['t'], { type: 'image/png' })),
    automationOrigin: () => Promise.resolve(null),
  };
  let settled = 0;
  const settle = async (
    index: number | undefined,
    go: (call: (typeof waiting)[number]) => void,
  ) => {
    await act(async () => {
      const call = waiting[index ?? settled];
      settled += 1;
      if (call) {
        go(call);
      }
      await Promise.resolve();
    });
  };
  return {
    sources,
    searches,
    answer: (answer: ImageSearchPage, index?: number) =>
      settle(index, (call) => {
        call.resolve(answer);
      }),
    fail: (message: string, index?: number) =>
      settle(index, (call) => {
        call.reject(new StorageError('network', message));
      }),
  };
}

/** Renders the pane inside a stand-in editor that holds the sources. */
function renderPane(
  sources: MediaSources,
  fetch: MediaFetch = fetcher(),
  onFetched: (media: MediaEntry, credit: string) => void = vi.fn(),
) {
  const editor = { sources } as unknown as EditorHandle;
  const pane = (f: MediaFetch) => (
    <EditorContext.Provider value={editor}>
      <ImagesPane fetcher={f} onFetched={onFetched} />
    </EditorContext.Provider>
  );
  const view = render(pane(fetch));
  return {
    rerender: (f: MediaFetch) => {
      view.rerender(pane(f));
    },
  };
}

const field = () => screen.getByRole('searchbox', { name: 'Search for an image' });
const searchButton = () => screen.getByRole('button', { name: 'Search' });
const tile = (result: ImageResult) =>
  screen.getByRole('button', { name: `${result.title}, ${result.credit}` });
const tiles = () => screen.queryAllByRole('button', { name: /, / });

/** Types a query and presses Search. */
function search(query: string): void {
  fireEvent.change(field(), { target: { value: query } });
  fireEvent.click(searchButton());
}

beforeEach(() => {
  let made = 0;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => `blob:thumb-${String((made += 1))}`),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
});

describe('ImagesPane', () => {
  it('asks nothing until Search is pressed', async () => {
    const sources = createMemorySources({ pages: [page([LAKE])] });
    renderPane(sources);
    expect(field()).toHaveAttribute('type', 'search');
    expect(field()).not.toHaveAttribute('maxlength');
    fireEvent.change(field(), { target: { value: 'lake' } });
    expect(sources.searches).toEqual([]);
    // Nothing to look for: nothing is asked and nothing is said.
    fireEvent.change(field(), { target: { value: '   ' } });
    fireEvent.click(searchButton());
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(sources.searches).toEqual([]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // Enter presses Search.
    fireEvent.change(field(), { target: { value: ' lake ' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(await screen.findByRole('button', { name: /^Lake at dawn/ })).toBeInTheDocument();
    expect(sources.searches).toEqual([{ query: 'lake', page: 1 }]);
  });

  it('says it is searching and disables Search meanwhile', async () => {
    const held = heldSources();
    renderPane(held.sources);
    search('lake');
    expect(screen.getByRole('status')).toHaveTextContent('Searching…');
    expect(searchButton()).toBeDisabled();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(held.searches).toHaveLength(1);
    await held.answer(page([LAKE]));
    expect(screen.queryByText('Searching…')).not.toBeInTheDocument();
    expect(searchButton()).toBeEnabled();
  });

  it('shows results with their credit and accessible name', async () => {
    renderPane(createMemorySources({ pages: [page([LAKE, PIER])] }));
    search('lake');
    const lake = await screen.findByRole('button', { name: 'Lake at dawn, Ann Lee · CC BY 2.0' });
    expect(within(lake).getByText('Ann Lee · CC BY 2.0')).toBeInTheDocument();
    expect(tiles()).toEqual([lake, tile(PIER)]);
    // The thumbnail is the bytes the core gave, as an object URL, never the service's link.
    const image = await within(lake).findByRole('img', { hidden: true });
    expect(image).toHaveAttribute('alt', 'Lake at dawn');
    expect(image.getAttribute('src')).toMatch(/^blob:/);
    // Dragged onto the editor, it would arrive as a file without its credit.
    expect(image).toHaveAttribute('draggable', 'false');
    for (const element of document.querySelectorAll('[src], [href]')) {
      expect(element.getAttribute('src') ?? element.getAttribute('href')).not.toMatch(/^https?:/);
    }
  });

  it('shows the image icon on a tile whose thumbnail failed', async () => {
    const sources: MediaSources = {
      ...createMemorySources({ pages: [page([LAKE])] }),
      thumbnail: () => Promise.reject(new StorageError('network', 'No')),
    };
    renderPane(sources);
    search('lake');
    const lake = await screen.findByRole('button', { name: /^Lake at dawn/ });
    await waitFor(() => {
      expect(lake.querySelector('svg.ic')).not.toBeNull();
    });
    expect(within(lake).queryByRole('img', { hidden: true })).toBeNull();
  });

  it('shows the image icon on a tile whose thumbnail cannot be drawn', async () => {
    renderPane(createMemorySources({ pages: [page([LAKE])] }));
    search('lake');
    const lake = await screen.findByRole('button', { name: /^Lake at dawn/ });
    const image = await within(lake).findByRole('img', { hidden: true });
    expect(lake.querySelector('svg.ic')).toBeNull();
    fireEvent.error(image);
    expect(lake.querySelector('svg.ic')).not.toBeNull();
    expect(within(lake).queryByRole('img', { hidden: true })).toBeNull();
  });

  it('adds a picked image as a draft with its credit, source and attribution', async () => {
    const fetch = fetcher();
    const onFetched = vi.fn();
    renderPane(createMemorySources({ pages: [page([LAKE])] }), fetch, onFetched);
    search('lake');
    fireEvent.click(await screen.findByRole('button', { name: /^Lake at dawn/ }));
    expect(fetch.start).toHaveBeenCalledExactlyOnceWith(
      { kind: 'commons', title: 'File:Lake.jpg' },
      { sourceUrl: LAKE.landingUrl, attribution: LAKE.attribution },
      expect.any(Function),
    );
    fetch.start.mock.calls[0]?.[2]?.(PHOTO);
    expect(onFetched).toHaveBeenCalledExactlyOnceWith(PHOTO, 'Ann Lee · CC BY 2.0');
  });

  describe('a very large Openverse image', () => {
    const TOO_LARGE = 'This image is too large to use. Pick a smaller one.';
    /** An Openverse result of a given size. */
    const sized = (id: string, width: number, height: number): ImageResult => ({
      ...PIER,
      id,
      title: `Pier ${id}`,
      width,
      height,
    });

    it('is refused without being fetched, until another tile is pressed', async () => {
      expect(MAX_PICK_PIXELS).toBe(50_000_000);
      const huge = sized('big', 10_001, 5_000);
      const fetch = fetcher();
      renderPane(createMemorySources({ pages: [page([huge, LAKE])] }), fetch);
      search('pier');
      fireEvent.click(await screen.findByRole('button', { name: /^Pier big/ }));
      expect(screen.getByRole('alert')).toHaveTextContent(TOO_LARGE);
      expect(fetch.start).not.toHaveBeenCalled();
      fireEvent.click(tile(LAKE));
      expect(screen.queryByText(TOO_LARGE)).not.toBeInTheDocument();
      expect(fetch.start).toHaveBeenCalledTimes(1);
    });

    it('is refused until a new search is made', async () => {
      const huge = sized('big', 20_000, 20_000);
      const held = heldSources();
      renderPane(held.sources);
      search('pier');
      await held.answer(page([huge]));
      fireEvent.click(tile(huge));
      expect(screen.getByRole('alert')).toHaveTextContent(TOO_LARGE);
      search('lake');
      await held.answer(page([LAKE]));
      expect(tile(LAKE)).toBeInTheDocument();
      expect(screen.queryByText(TOO_LARGE)).not.toBeInTheDocument();
    });

    it.each<[string, ImageResult]>([
      ['at exactly the cap', sized('cap', 10_000, 5_000)],
      ['of unknown width', sized('w0', 0, 900_000)],
      ['of unknown height', sized('h0', 900_000, 0)],
      ['from Commons, whose rendering is smaller', { ...LAKE, width: 40_000, height: 30_000 }],
    ])('is fetched when %s', async (_, result) => {
      const fetch = fetcher();
      renderPane(createMemorySources({ pages: [page([result])] }), fetch);
      search('pier');
      fireEvent.click(
        await screen.findByRole('button', { name: `${result.title}, ${result.credit}` }),
      );
      expect(fetch.start).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(TOO_LARGE)).not.toBeInTheDocument();
    });
  });

  it('shows the fetch with Cancel and disables the grid, Search and More meanwhile', async () => {
    const { rerender } = renderPane(createMemorySources({ pages: [page([LAKE], true)] }));
    search('lake');
    await screen.findByRole('button', { name: /^Lake at dawn/ });
    const fetch = fetcher({ fetching: { fraction: 0.5 } });
    rerender(fetch);
    expect(screen.getByText('Fetching the image')).toBeInTheDocument();
    expect(tile(LAKE)).toBeDisabled();
    expect(searchButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'More results' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(fetch.cancel).toHaveBeenCalledTimes(1);
    rerender(fetcher());
    expect(tile(LAKE)).toBeEnabled();
    expect(searchButton()).toBeEnabled();
  });

  it('appends the next page and hides More results at the end', async () => {
    const sources = createMemorySources({
      pages: [page([LAKE, PIER], true), page([PIER, DOCK], false)],
    });
    renderPane(sources);
    search('lake');
    const more = await screen.findByRole('button', { name: 'More results' });
    // More results keeps the query of the results shown.
    fireEvent.change(field(), { target: { value: 'something else' } });
    fireEvent.click(more);
    await waitFor(() => {
      expect(tiles()).toHaveLength(3);
    });
    expect(tiles()).toEqual([tile(LAKE), tile(PIER), tile(DOCK)]);
    expect(screen.queryByRole('button', { name: 'More results' })).not.toBeInTheDocument();
    expect(sources.searches).toEqual([
      { query: 'lake', page: 1 },
      { query: 'lake', page: 2 },
    ]);
  });

  it('shows a note when one service is missing', async () => {
    const note = 'Openverse could not be reached. Showing Wikimedia Commons only.';
    renderPane(createMemorySources({ pages: [page([LAKE], false, [note])] }));
    search('lake');
    expect(await screen.findByText(note)).toBeInTheDocument();
    expect(tile(LAKE)).toBeInTheDocument();
    expect(screen.queryByText(/^No images found/)).not.toBeInTheDocument();
  });

  it('says when nothing was found', async () => {
    renderPane(createMemorySources());
    search('zzz');
    expect(await screen.findByText('No images found for “zzz”.')).toBeInTheDocument();
    expect(tiles()).toEqual([]);
  });

  it('shows why a search failed', async () => {
    const sentence = 'Type what to look for, in at most 200 characters.';
    renderPane(createMemorySources({ fail: sentence }));
    search('x'.repeat(201));
    expect(await screen.findByRole('alert')).toHaveTextContent(sentence);
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the results when a later search fails, until one succeeds', async () => {
    const held = heldSources();
    renderPane(held.sources);
    search('lake');
    await held.answer(page([LAKE]));
    search('pier');
    await held.fail('The image services could not be reached.');
    expect(screen.getByRole('alert')).toHaveTextContent('The image services could not be reached.');
    expect(tile(LAKE)).toBeInTheDocument();
    search('pier');
    await held.answer(page([PIER]));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(tiles()).toEqual([tile(PIER)]);
  });

  it('ignores the answer to an older search', async () => {
    const held = heldSources();
    renderPane(held.sources);
    search('lake');
    await held.answer(page([LAKE], true));
    // More results is still waiting when a new search is made, and answers last.
    fireEvent.click(screen.getByRole('button', { name: 'More results' }));
    expect(screen.getByRole('button', { name: 'More results' })).toBeDisabled();
    search('pier');
    expect(held.searches).toEqual([
      { query: 'lake', page: 1 },
      { query: 'lake', page: 2 },
      { query: 'pier', page: 1 },
    ]);
    await held.answer(page([PIER], false), 2);
    expect(tiles()).toEqual([tile(PIER)]);
    await held.answer(page([DOCK], false), 1);
    expect(tiles()).toEqual([tile(PIER)]);
    expect(screen.queryByText('Searching…')).not.toBeInTheDocument();
  });

  it('always shows the line about Openverse and Wikimedia Commons', async () => {
    renderPane(createMemorySources({ pages: [page([LAKE])] }));
    expect(screen.getByText(LINE)).toBeInTheDocument();
    search('lake');
    await screen.findByRole('button', { name: /^Lake at dawn/ });
    expect(screen.getByText(LINE)).toBeInTheDocument();
  });
});
