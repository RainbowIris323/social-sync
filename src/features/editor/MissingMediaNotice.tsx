import { type JSX, useCallback, useEffect, useId, useRef, useState } from 'react';
import { recordError } from '../../platform/errorLog';
import { applyEdit } from '../../project/edits';
import type { MediaEntry } from '../../project/schema';
import { messageOf } from '../common/useDiagnostics';
import { ImportStatus } from '../home/HomeParts';
import { chooseFile } from './chooseFile';
import { holdsGesture } from './clipActions';
import { useEditorContext } from './EditorContext';
import type { MediaStatus } from './mediaSession';
import { relinkMedia } from './relink';
import type { EditorHandle } from './useEditor';
import './MissingMediaNotice.css';

/** A video that stopped playing: why, and the media's status when it did. */
interface StoppedSource {
  message: string;
  status: MediaStatus | undefined;
}

/** One line of the notice. */
interface NoticeRow {
  media: MediaEntry;
  text: string;
  /** `file` for a missing or unreadable file (Locate, Remove), `stopped` for one that stopped playing (Reload). */
  kind: 'file' | 'stopped';
}

/**
 * Waits for the editor to have no open gesture, and no sheet open that holds one, as a finished
 * import does before it changes the project (the rule "Add video" follows).
 *
 * @param editor - The editor.
 * @returns A function whose promise resolves, with the editor as it is then, once nothing is open.
 *   When the component goes away, waits end with the last editor.
 */
function useWhenIdle(editor: EditorHandle): () => Promise<EditorHandle> {
  const waiting = useRef<((editor: EditorHandle) => void)[]>([]);
  const [asked, setAsked] = useState(0);
  const latest = useRef(editor);
  const idle = !editor.gestureOpen && !holdsGesture(editor.sheet);
  useEffect(() => {
    latest.current = editor;
    if (!idle || waiting.current.length === 0) {
      return;
    }
    const ready = waiting.current;
    waiting.current = [];
    for (const resolve of ready) {
      resolve(editor);
    }
  }, [idle, editor, asked]);
  useEffect(
    () => () => {
      const ready = waiting.current;
      waiting.current = [];
      for (const resolve of ready) {
        resolve(latest.current);
      }
    },
    [],
  );
  return useCallback(
    () =>
      new Promise<EditorHandle>((resolve) => {
        waiting.current.push(resolve);
        setAsked((n) => n + 1);
      }),
    [],
  );
}

/**
 * The notice under the top bar for a project's media that cannot be shown: each file that a clip,
 * an overlay or a music item uses and that is missing (`Missing file: <name>`) or cannot be read
 * (`Can't read <name>: <reason>`), with "Locate" and, when removing it would leave a clip on the
 * Video row, "Remove from project"; and each video that stopped playing in the preview
 * (`"<name>" stopped playing: <message>`), with "Reload". Locate chooses a replacement (the file
 * chooser on phones, which copies it in; the system dialog on desktop) and relinks it with
 * {@link relinkMedia}, held while a gesture is open; its progress and any refusal show under the
 * row. Remove takes the file's clips, overlays and entry away as one undo step; it is disabled
 * while a gesture is open. Leaving the editor stops a copy in progress.
 *
 * @returns The notice, or nothing when every file can be shown.
 */
export function MissingMediaNotice(): JSX.Element | null {
  const editor = useEditorContext();
  const { project, media, player, dispatch, sheet, toast, refreshMedia } = editor;
  const copying = editor.storage.mode === 'copy';
  const idPrefix = useId();
  const whenIdle = useWhenIdle(editor);
  /**
   * The relink in progress: its media, the fraction copied (`null` when not measured), and whether
   * the import has finished and the relink waits for a gesture to end.
   */
  const [locating, setLocating] = useState<{
    mediaId: string;
    fraction: number | null;
    held: boolean;
  } | null>(null);
  /** The refusal or failure of the last relink, and its media. */
  const [problem, setProblem] = useState<{ mediaId: string; message: string } | null>(null);
  const [stopped, setStopped] = useState<ReadonlyMap<string, StoppedSource>>(() => new Map());
  /** Whether a chooser is open or a relink is running, set before the chooser opens. */
  const busy = useRef(false);
  const abort = useRef<AbortController | null>(null);
  /** Whether the editor has gone. */
  const gone = useRef(false);
  /** The editor as it is now, for a relink that starts or a source that fails later. */
  const latest = useRef(editor);
  useEffect(() => {
    latest.current = editor;
  });
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      abort.current?.abort();
    };
  }, []);

  // A video that stops playing replaces any earlier line for the same media.
  useEffect(
    () =>
      player.onSourceError((mediaId, message) => {
        const { project: now, media: statuses } = latest.current;
        const name = now.media.find((m) => m.id === mediaId)?.name ?? mediaId;
        recordError(`Playing ${name} failed: ${message}`);
        setStopped((previous) =>
          new Map(previous).set(mediaId, { message, status: statuses.get(mediaId) }),
        );
      }),
    [player],
  );

  /**
   * Imports and relinks a replacement for a media, showing its progress and refusal.
   *
   * @param entry - The media.
   * @param file - The chosen file, in copy mode.
   */
  const relink = async (entry: MediaEntry, file?: File): Promise<void> => {
    const controller = new AbortController();
    abort.current = controller;
    setLocating({ mediaId: entry.id, fraction: copying ? 0 : null, held: false });
    try {
      const outcome = await relinkMedia(latest.current, entry.id, file, {
        onProgress: (fraction) => {
          setLocating({ mediaId: entry.id, fraction, held: false });
        },
        signal: controller.signal,
        // The import has finished: the card goes while the relink waits for any gesture to end.
        whenIdle: () => {
          setLocating((previous) => previous && { ...previous, held: true });
          return whenIdle();
        },
      });
      if (outcome.ok === false && !gone.current) {
        setProblem({ mediaId: entry.id, message: outcome.message });
      }
    } catch (error) {
      setProblem({ mediaId: entry.id, message: messageOf(error) });
    } finally {
      abort.current = null;
      busy.current = false;
      setLocating(null);
    }
  };

  /**
   * Starts locating a media: one at a time, the chooser opening inside the tap as iOS requires.
   *
   * @param entry - The media.
   */
  const locate = (entry: MediaEntry): void => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    setProblem(null);
    if (copying) {
      void chooseFile(
        entry.kind === 'audio' ? 'audio' : entry.kind === 'image' ? 'image' : 'video',
      ).then((file) => {
        if (file && !gone.current) {
          void relink(entry, file);
        } else {
          busy.current = false;
        }
      });
    } else {
      void relink(entry);
    }
  };

  const rows = project.media.flatMap((m): NoticeRow[] => {
    const used =
      project.segments.some((s) => s.mediaId === m.id) ||
      project.overlays.some((o) => o.mediaId === m.id) ||
      project.music.some((item) => item.mediaId === m.id);
    if (!used) {
      return [];
    }
    const status = media.get(m.id);
    if (status?.state === 'missing') {
      return [{ media: m, text: `Missing file: ${m.name}`, kind: 'file' }];
    }
    if (status?.state === 'unreadable') {
      return [{ media: m, text: `Can't read ${m.name}: ${status.reason}`, kind: 'file' }];
    }
    // A stop is forgotten once the media's status changes, as after Reload or a relink.
    const stop = stopped.get(m.id);
    if (stop && stop.status === status) {
      return [{ media: m, text: `"${m.name}" stopped playing: ${stop.message}`, kind: 'stopped' }];
    }
    return [];
  });
  if (rows.length === 0) {
    return null;
  }
  const holding = editor.gestureOpen || holdsGesture(sheet);

  return (
    <div className="notices" role="status" aria-label="Media problems">
      <ul>
        {rows.map((row) => {
          const { media: entry } = row;
          const textId = `${idPrefix}-${entry.id}`;
          const mine = locating?.mediaId === entry.id && !locating.held ? locating : null;
          const refusal = problem?.mediaId === entry.id ? problem.message : null;
          const removable =
            applyEdit(project, { type: 'removeMedia', mediaId: entry.id }) !== project;
          return (
            <li key={entry.id}>
              <div className="nt-row">
                <p id={textId}>{row.text}</p>
                <div className="nt-acts">
                  {row.kind === 'stopped' ? (
                    <button
                      type="button"
                      className="btn sec"
                      aria-describedby={textId}
                      onClick={() => {
                        setStopped((previous) => {
                          const next = new Map(previous);
                          next.delete(entry.id);
                          return next;
                        });
                        void refreshMedia();
                      }}
                    >
                      Reload
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn sec"
                        aria-describedby={textId}
                        disabled={locating !== null}
                        onClick={() => {
                          locate(entry);
                        }}
                      >
                        Locate
                      </button>
                      {removable && (
                        <button
                          type="button"
                          className="btn sec danger"
                          aria-describedby={textId}
                          disabled={holding}
                          onClick={() => {
                            dispatch({
                              type: 'edit',
                              action: { type: 'removeMedia', mediaId: entry.id },
                            });
                            toast(`Removed ${entry.name}`, true);
                          }}
                        >
                          Remove from project
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
              {(mine !== null || refusal !== null) && (
                <ImportStatus
                  importing={mine}
                  what={entry.kind === 'audio' ? 'file' : entry.kind}
                  copying={copying}
                  problem={refusal}
                  onCancel={() => {
                    abort.current?.abort();
                  }}
                  onDismiss={() => {
                    setProblem(null);
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
