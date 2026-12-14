import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ImageResult, MediaSources } from '../../../platform/sources';

/** How many thumbnails are asked for at once. */
export const THUMBNAILS_AT_ONCE = 3;

/** The thumbnails one pane holds, outside React so that the queue survives renders. */
interface ThumbnailStore {
  /** Listens for a change; returns the way to stop. */
  subscribe: (listener: () => void) => () => void;
  /** The object URLs (or `null`) by result id, a new map after each change. */
  snapshot: () => ReadonlyMap<string, string | null>;
  /** Sets the results to show: drops what the others had, then asks for what is missing. */
  want: (sources: MediaSources, results: readonly ImageResult[]) => void;
  /** Gives back every object URL; an answer that comes later is dropped. */
  dispose: () => void;
}

/**
 * Creates the store behind {@link useThumbnails}.
 *
 * @returns The store, with nothing wanted.
 */
function createThumbnailStore(): ThumbnailStore {
  let made: ReadonlyMap<string, string | null> = new Map();
  const asking = new Set<string>();
  const listeners = new Set<() => void>();
  let wanted: readonly ImageResult[] = [];
  let from: MediaSources | null = null;
  let gone = false;

  const publish = (next: ReadonlyMap<string, string | null>): void => {
    made = next;
    for (const listener of listeners) {
      listener();
    }
  };
  const revokeAll = (urls: Iterable<string | null>): void => {
    for (const url of urls) {
      if (url !== null) {
        URL.revokeObjectURL(url);
      }
    }
  };

  /** Asks for the next results in order, while fewer than the limit are being asked for. */
  const pump = (): void => {
    for (const result of wanted) {
      if (asking.size >= THUMBNAILS_AT_ONCE || from === null) {
        return;
      }
      if (made.has(result.id) || asking.has(result.id)) {
        continue;
      }
      const { id } = result;
      asking.add(id);
      void from.thumbnail(result.thumbnailUrl).then(
        (blob) => {
          land(id, blob);
        },
        () => {
          land(id, null);
        },
      );
    }
  };
  /** Keeps an answer if its result is still shown, then asks for the next. */
  const land = (id: string, blob: Blob | null): void => {
    asking.delete(id);
    if (gone) {
      return;
    }
    if (!made.has(id) && wanted.some((r) => r.id === id)) {
      publish(new Map(made).set(id, blob && URL.createObjectURL(blob)));
    }
    pump();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => made,
    want: (sources, results) => {
      gone = false;
      from = sources;
      wanted = results;
      const ids = new Set(results.map((r) => r.id));
      const dropped = [...made].filter(([id]) => !ids.has(id));
      if (dropped.length > 0) {
        revokeAll(dropped.map(([, url]) => url));
        publish(new Map([...made].filter(([id]) => ids.has(id))));
      }
      pump();
    },
    dispose: () => {
      gone = true;
      revokeAll(made.values());
      publish(new Map());
    },
  };
}

/**
 * The thumbnails of image search results, fetched through the core a few at a time, in the
 * results' order. Each becomes an object URL as it arrives; one that fails is `null` and is not
 * asked for again. An object URL is given back when its result is no longer among the results
 * (a new search) and when the component using the hook goes away.
 *
 * @param sources - Where thumbnails come from.
 * @param results - The results shown, in order; keep the array the same between renders unless
 *   the results change.
 * @returns Object URLs of the results' thumbnails as they arrive, by result id; `null` marks one
 *   that failed. Only ids of the current results are in it.
 */
export function useThumbnails(
  sources: MediaSources,
  results: readonly ImageResult[],
): ReadonlyMap<string, string | null> {
  const [store] = useState(createThumbnailStore);
  const made = useSyncExternalStore(store.subscribe, store.snapshot);
  useEffect(() => {
    store.want(sources, results);
  }, [store, sources, results]);
  useEffect(
    () => () => {
      store.dispose();
    },
    [store],
  );
  return useMemo(() => {
    const ids = new Set(results.map((r) => r.id));
    return new Map([...made].filter(([id]) => ids.has(id)));
  }, [made, results]);
}
