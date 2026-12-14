import { type JSX, useEffect, useId, useRef, useState } from 'react';
import type { ImageResult } from '../../../platform/sources';
import type { MediaEntry } from '../../../project/schema';
import { Icon } from '../../common/Icon';
import { messageOf } from '../../common/useDiagnostics';
import { ImportStatus } from '../../home/HomeParts';
import { useEditorContext } from '../EditorContext';
import type { MediaFetch } from '../useMediaFetch';
import { useThumbnails } from './useThumbnails';
import './ImagesPane.css';

/** The results of the search on screen. */
interface Shown {
  /** What was searched for. */
  query: string;
  /** The last page asked for, from 1. */
  page: number;
  /** The results of every page so far, each id once. */
  results: readonly ImageResult[];
  /** Whether the last page said a next one may have more. */
  more: boolean;
  /** The last page's sentences about a service that could not answer. */
  problems: readonly string[];
}

/**
 * The most pixels an Openverse pick may have. Openverse hands over the original file, and a JPEG
 * within the byte cap can still hold 80 to 200 million pixels: decoded whole on the page, that is
 * hundreds of megabytes, enough to end a phone's web view. A Commons pick is a rendering at most
 * 1920 pixels wide, so its result's size (the original's) is not judged.
 */
export const MAX_PICK_PIXELS = 50_000_000;

/** What the pane says when an Openverse pick has more than {@link MAX_PICK_PIXELS}. */
const TOO_LARGE = 'This image is too large to use. Pick a smaller one.';

/**
 * Tells whether a result is an Openverse image too large to pick. A size of 0 or a missing one is
 * unknown, and allowed.
 *
 * @param result - The result pressed.
 * @returns Whether it is refused.
 */
function tooLarge(result: ImageResult): boolean {
  const { width, height } = result;
  if (result.source !== 'openverse' || !(width > 0) || !(height > 0)) {
    return false;
  }
  return width * height > MAX_PICK_PIXELS;
}

/** No results yet, the same array each render. */
const NONE: readonly ImageResult[] = [];

/**
 * A result's thumbnail, or the image icon when it failed to arrive or its bytes cannot be drawn.
 *
 * @param props - The thumbnail's object URL (`null` when it failed), and its text alternative.
 * @returns The picture or the icon.
 */
function Thumbnail(props: { src: string | null; alt: string }): JSX.Element {
  const { src, alt } = props;
  /** The object URL that could not be drawn, if any. */
  const [broken, setBroken] = useState<string | null>(null);
  if (src === null || src === broken) {
    return <Icon name="image" />;
  }
  return (
    <img
      src={src}
      alt={alt}
      // A picture dragged from the page carries its bytes as a file, without the credit.
      draggable={false}
      onError={() => {
        setBroken(src);
      }}
    />
  );
}

/**
 * The "Images" pane: a search of Openverse and Wikimedia Commons through the core, made only when
 * Search (or Enter in the field) or More results is pressed, and the results as a grid of
 * buttons with their thumbnails and credits. Pressing one fetches the image, and the finished
 * media is handed over with the result's credit; an Openverse image of more than
 * {@link MAX_PICK_PIXELS} is refused instead, without a fetch. A new search replaces the results when it
 * answers, and clears a refused pick; one that fails keeps them, with its sentence shown as a
 * refusal; an answer to an older search is dropped.
 *
 * @param props - The fetch flow (from `useMediaFetch`, held by the sheet), and what a finished
 *   fetch does: it gets the media and the result's credit.
 * @returns The pane.
 */
export function ImagesPane(props: {
  fetcher: MediaFetch;
  onFetched: (media: MediaEntry, credit: string) => void;
}): JSX.Element {
  const { fetcher, onFetched } = props;
  const { sources } = useEditorContext();
  const [text, setText] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  /** Whether a search started by Search is waiting for its answer. */
  const [searching, setSearching] = useState(false);
  /** Whether More results is waiting for its page. */
  const [loadingMore, setLoadingMore] = useState(false);
  /** Why the last search failed, or `null`. */
  const [failure, setFailure] = useState<string | null>(null);
  /** The number of the latest search; an answer to any other is dropped. */
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );
  const results = shown?.results ?? NONE;
  const thumbnails = useThumbnails(sources, results);
  const fieldId = useId();
  const fetching = fetcher.fetching !== null;

  /** Asks for a page; the first page of a query replaces the results, a later one is added. */
  const ask = (query: string, page: number): void => {
    latest.current += 1;
    const ticket = latest.current;
    const first = page === 1;
    setSearching(first);
    setLoadingMore(!first);
    sources.searchImages(query, page).then(
      (answer) => {
        if (ticket !== latest.current) {
          return;
        }
        setFailure(null);
        if (first) {
          // A refused pick belongs to the results before.
          fetcher.dismiss();
        }
        setShown((before) => {
          const all = first || before === null ? [] : [...before.results];
          const ids = new Set(all.map((r) => r.id));
          for (const result of answer.results) {
            if (!ids.has(result.id)) {
              ids.add(result.id);
              all.push(result);
            }
          }
          return { query, page, results: all, more: answer.more, problems: answer.problems };
        });
        setSearching(false);
        setLoadingMore(false);
      },
      (error: unknown) => {
        if (ticket !== latest.current) {
          return;
        }
        fetcher.dismiss();
        setFailure(messageOf(error));
        setSearching(false);
        setLoadingMore(false);
      },
    );
  };

  const pressSearch = (): void => {
    const query = text.trim();
    if (searching || fetching || query === '') {
      return;
    }
    ask(query, 1);
  };

  const pick = (result: ImageResult): void => {
    if (tooLarge(result)) {
      fetcher.dismiss();
      setFailure(TOO_LARGE);
      return;
    }
    setFailure(null);
    fetcher.start(
      result.pick,
      { sourceUrl: result.landingUrl, attribution: result.attribution },
      (media) => {
        onFetched(media, result.credit);
      },
    );
  };

  return (
    <>
      <div className="grp">
        <label className="lab" htmlFor={fieldId}>
          Search for an image
        </label>
        <div className="isearch">
          <div className="search">
            <Icon name="search" />
            <input
              id={fieldId}
              className="field"
              type="search"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  pressSearch();
                }
              }}
            />
          </div>
          <button
            type="button"
            className="btn sec"
            disabled={searching || fetching}
            onClick={pressSearch}
          >
            Search
          </button>
        </div>
        {searching && (
          <p className="hint" role="status">
            Searching…
          </p>
        )}
      </div>
      <ImportStatus
        importing={fetcher.fetching}
        copying
        doing="Fetching the image"
        problem={failure ?? fetcher.problem}
        onCancel={fetcher.cancel}
        onDismiss={() => {
          setFailure(null);
          fetcher.dismiss();
        }}
      />
      {shown?.problems.map((problem) => (
        <p key={problem} className="hint inote">
          {problem}
        </p>
      ))}
      {shown?.results.length === 0 && shown.problems.length === 0 && (
        <p className="hint">No images found for “{shown.query}”.</p>
      )}
      {results.length > 0 && (
        <div className="igrid">
          {results.map((result) => {
            const thumbnail = thumbnails.get(result.id);
            return (
              <button
                key={result.id}
                type="button"
                className="img"
                aria-label={`${result.title}, ${result.credit}`}
                disabled={fetching}
                onClick={() => {
                  pick(result);
                }}
              >
                <span className="ithumb">
                  {thumbnail !== undefined && <Thumbnail src={thumbnail} alt={result.title} />}
                </span>
                <span className="icredit">{result.credit}</span>
              </button>
            );
          })}
        </div>
      )}
      {shown?.more && (
        <button
          type="button"
          className="btn sec imore"
          disabled={searching || loadingMore || fetching}
          onClick={() => {
            ask(shown.query, shown.page + 1);
          }}
        >
          More results
        </button>
      )}
      <p className="hint">
        <small>
          Images come from Openverse and Wikimedia Commons, which do not endorse this app. Each has
          its own licence: check it before you post.
        </small>
      </p>
    </>
  );
}
