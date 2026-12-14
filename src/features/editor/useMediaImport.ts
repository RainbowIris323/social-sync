import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ImportWarning } from '../../engine/probe';
import type { MediaEntry } from '../../project/schema';
import { messageOf } from '../common/useDiagnostics';
import { chooseFile } from './chooseFile';
import { useEditorContext } from './EditorContext';
import { importMedia } from './importFlow';

/** What a button that imports a file shows, and does. */
export interface MediaImport {
  /**
   * The copy in progress (`fraction` is `null` when it cannot be measured, `what` is the kind of
   * file when it is known: a link-mode pick is not known until it is made), or `null`.
   */
  importing: { fraction: number | null; what: 'video' | 'image' | 'file' } | null;
  /** The refusal or failure to show, or `null`. */
  problem: string | null;
  /** Chooses a file and imports it; one press at a time. */
  start: () => void;
  /**
   * Imports a file the person pasted or dropped; ignored while another import runs (or a chooser
   * is open), and after the component using the hook has gone.
   *
   * @param file - The file.
   * @returns Whether the import started; `false` when it was ignored.
   */
  importFile: (file: File) => boolean;
  /** Stops the copy in progress. */
  cancel: () => void;
  /** Hides the refusal. */
  dismiss: () => void;
}

/**
 * The editor's import flow, shared by "Add video", the overlay sheet and the music sheet: choose a file (inside the
 * press, as iOS requires, in copy mode), or take one pasted or dropped, import it into this
 * project, and hand the finished media over. A refusal is kept for the caller to show. Two quick
 * presses open one chooser. When the component using it goes away, a copy in progress is aborted
 * and an answer that comes after that adds nothing.
 *
 * @param options - The media's role and what to accept, and what to do with a finished import
 *   (it is not called after the component has gone, or after Cancel).
 * @returns The state to show and the actions.
 */
export function useMediaImport(options: {
  role: 'base' | 'overlay' | 'music';
  accept: 'video' | 'visual' | 'audio';
  onImported: (media: MediaEntry, warnings: ImportWarning[]) => void;
}): MediaImport {
  const { role, accept } = options;
  const { storage, project } = useEditorContext();
  const [importing, setImporting] = useState<MediaImport['importing']>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  /** Whether a chooser is open or an import is running, set before the chooser opens. */
  const busy = useRef(false);
  /** Whether the component using the hook has gone. */
  const gone = useRef(false);
  const onImported = useRef(options.onImported);
  useEffect(() => {
    onImported.current = options.onImported;
  });
  // Going away stops a copy in progress, and an answer that comes later adds nothing.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      abort.current?.abort();
    };
  }, []);
  const projectId = project.id;
  const copying = storage.mode === 'copy';

  const add = useCallback(
    async (file?: File): Promise<void> => {
      const controller = new AbortController();
      abort.current = controller;
      setProblem(null);
      const what =
        file && accept !== 'audio' ? (file.type.startsWith('image/') ? 'image' : 'video') : 'file';
      // A given file is copied, whatever the mode; a link-mode pick is not.
      setImporting({ fraction: file ? 0 : null, what });
      try {
        const outcome = await importMedia({
          storage,
          projectId,
          role,
          accept,
          ...(file && { file }),
          onProgress: (fraction) => {
            setImporting({ fraction, what });
          },
          signal: controller.signal,
        });
        if (outcome.ok === 'cancelled') {
          return;
        }
        if (!outcome.ok) {
          setProblem(outcome.message);
          return;
        }
        if (controller.signal.aborted) {
          return;
        }
        onImported.current(outcome.media, outcome.warnings);
      } catch (error) {
        setProblem(messageOf(error));
      } finally {
        abort.current = null;
        busy.current = false;
        setImporting(null);
      }
    },
    [storage, projectId, role, accept],
  );

  return useMemo<MediaImport>(
    () => ({
      importing,
      problem,
      start: () => {
        if (busy.current) {
          return;
        }
        busy.current = true;
        if (copying) {
          // The chooser opens inside the tap, as iOS requires.
          void chooseFile(accept).then((file) => {
            if (file && !gone.current) {
              void add(file);
            } else {
              busy.current = false;
            }
          });
        } else {
          void add();
        }
      },
      importFile: (file) => {
        if (busy.current || gone.current) {
          return false;
        }
        busy.current = true;
        void add(file);
        return true;
      },
      cancel: () => {
        abort.current?.abort();
      },
      dismiss: () => {
        setProblem(null);
      },
    }),
    [problem, importing, copying, add, accept],
  );
}
