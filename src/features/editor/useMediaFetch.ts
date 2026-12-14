import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ImportWarning } from '../../engine/probe';
import type { FetchFrom } from '../../platform/sources';
import type { MediaEntry } from '../../project/schema';
import { messageOf } from '../common/useDiagnostics';
import { useEditorContext } from './EditorContext';
import { importFetched } from './importFlow';

/** What a pane that fetches a file from a link or a search result shows, and does. */
export interface MediaFetch {
  /** The fetch in progress (`fraction` is `null` when the site gave no size), or `null`. */
  fetching: { fraction: number | null } | null;
  /** The refusal or failure to show, or `null`. */
  problem: string | null;
  /**
   * Fetches a file and imports it as an overlay; ignored while another fetch runs.
   *
   * @param from - Where to fetch from.
   * @param extra - The link and the full credit line to keep on the media entry.
   * @param then - When given, receives the finished media in place of `onImported`.
   */
  start: (
    from: FetchFrom,
    extra?: { sourceUrl?: string; attribution?: string },
    then?: (media: MediaEntry) => void,
  ) => void;
  /** Stops the fetch in progress. */
  cancel: () => void;
  /** Hides the refusal. */
  dismiss: () => void;
}

/**
 * The editor's fetch flow, the counterpart of `useMediaImport` for a file from another site: one
 * fetch at a time into this project, probed and checked as an overlay, and the finished media
 * handed over. A refusal is kept for the caller to show. When the component using it goes away,
 * the fetch is aborted, and nothing is handed over after that or after Cancel.
 *
 * @param options - What to do with a finished fetch, unless `start` was given its own `then`
 *   (neither is called after the component has gone, or after Cancel).
 * @returns The state to show and the actions.
 */
export function useMediaFetch(options: {
  onImported: (media: MediaEntry, warnings: ImportWarning[]) => void;
}): MediaFetch {
  const { storage, project } = useEditorContext();
  const [fetching, setFetching] = useState<MediaFetch['fetching']>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  /** Whether a fetch is running, set as it starts. */
  const busy = useRef(false);
  /** Whether the component using the hook has gone. */
  const gone = useRef(false);
  const onImported = useRef(options.onImported);
  useEffect(() => {
    onImported.current = options.onImported;
  });
  // Going away stops a fetch in progress, and an answer that comes later adds nothing.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      abort.current?.abort();
    };
  }, []);
  const projectId = project.id;

  const run = useCallback(
    async (
      from: FetchFrom,
      extra: { sourceUrl?: string; attribution?: string } | undefined,
      then: ((media: MediaEntry) => void) | undefined,
    ): Promise<void> => {
      const controller = new AbortController();
      abort.current = controller;
      setProblem(null);
      setFetching({ fraction: 0 });
      try {
        const outcome = await importFetched({
          storage,
          projectId,
          from,
          ...(extra && { extra }),
          onProgress: (fraction) => {
            if (!controller.signal.aborted) {
              setFetching({ fraction });
            }
          },
          signal: controller.signal,
        });
        if (outcome.ok === 'cancelled') {
          return;
        }
        if (controller.signal.aborted) {
          // Cancelled as the import finished: the file is not wanted.
          if (outcome.ok) {
            await storage.discardMedia(projectId, outcome.media.storage).catch(() => undefined);
          }
          return;
        }
        if (!outcome.ok) {
          setProblem(outcome.message);
          return;
        }
        if (then) {
          then(outcome.media);
        } else {
          onImported.current(outcome.media, outcome.warnings);
        }
      } catch (error) {
        setProblem(messageOf(error));
      } finally {
        abort.current = null;
        busy.current = false;
        setFetching(null);
      }
    },
    [storage, projectId],
  );

  return useMemo<MediaFetch>(
    () => ({
      fetching,
      problem,
      start: (from, extra, then) => {
        if (busy.current || gone.current) {
          return;
        }
        busy.current = true;
        void run(from, extra, then);
      },
      cancel: () => {
        abort.current?.abort();
      },
      dismiss: () => {
        setProblem(null);
      },
    }),
    [fetching, problem, run],
  );
}
