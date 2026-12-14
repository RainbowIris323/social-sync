import type { ImageSearchPage, MediaSources } from './sources';
import { StorageError } from './storage';

/** A transparent 1 by 1 PNG, which browsers decode. */
const ONE_PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==';

/** Options for {@link createMemorySources}. */
export interface MemorySourcesOptions {
  /** Page n of every search answers with `pages[n - 1]`; past the end there are no results. */
  pages?: readonly ImageSearchPage[];
  /** Every thumbnail; a 1 by 1 PNG by default. */
  thumbnail?: Blob;
  /** When given, every search rejects with this message, as a `StorageError` with code `network`. */
  fail?: string;
  /** The automation origin reported; `null` by default, as in ordinary use. */
  automationOrigin?: string | null;
}

/**
 * Creates image sources held in memory, for tests: no request leaves the test.
 *
 * @param options - The pages searches answer with, the thumbnail, a failure, and the automation
 *   origin.
 * @returns The sources, and `searches`: every search made, in order, failed ones included.
 */
export function createMemorySources(
  options: MemorySourcesOptions = {},
): MediaSources & { searches: { query: string; page: number }[] } {
  const searches: { query: string; page: number }[] = [];
  const thumbnail =
    options.thumbnail ??
    new Blob([Uint8Array.from(atob(ONE_PIXEL_PNG), (c) => c.charCodeAt(0))], {
      type: 'image/png',
    });
  return {
    searches,

    searchImages(query: string, page: number): Promise<ImageSearchPage> {
      return Promise.resolve().then(() => {
        searches.push({ query, page });
        if (options.fail !== undefined) {
          throw new StorageError('network', options.fail);
        }
        return options.pages?.[page - 1] ?? { results: [], more: false, problems: [] };
      });
    },

    thumbnail(): Promise<Blob> {
      return Promise.resolve(thumbnail);
    },

    automationOrigin(): Promise<string | null> {
      return Promise.resolve(options.automationOrigin ?? null);
    },
  };
}
