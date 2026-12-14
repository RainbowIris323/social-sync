import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { defaultReframe } from '../../project/reframe';
import { mediaDisplaySize, newId } from '../../project/schema';
import { Icon } from '../common/Icon';
import { ImportStatus } from '../home/HomeParts';
import { IMPORT_WARNING_TEXT } from '../../engine/probe';
import { messageOf } from '../proof/useDiagnostics';
import { chooseFile } from './chooseFile';
import { holdsGesture } from './clipActions';
import { useEditorContext } from './EditorContext';
import { importMedia } from './importFlow';
import type { MediaEntry } from '../../project/schema';
import type { ImportWarning } from '../../engine/probe';
import './AddVideo.css';

/** The width of the "Add video" button, in CSS pixels. */
const ADD_VIDEO_BUTTON = 44;

/** The gap between the last Video clip and the button, in CSS pixels. */
export const ADD_VIDEO_GAP = 4;

/** The room the Video row keeps after its last clip for the button and its gap, in CSS pixels. */
export const ADD_VIDEO_WIDTH = ADD_VIDEO_BUTTON + ADD_VIDEO_GAP;

/** What the "Add video" button and its progress card share. */
interface AddVideoState {
  /** The copy in progress (`fraction` is `null` when it cannot be measured), or `null`. */
  importing: { fraction: number | null } | null;
  /** The refusal or failure to show, or `null`. */
  problem: string | null;
  /** Chooses a video and adds it to the Video row. */
  start: () => void;
  /** Stops the copy in progress. */
  cancel: () => void;
  /** Hides the refusal. */
  dismiss: () => void;
}

const AddVideoContext = createContext<AddVideoState | null>(null);

/**
 * Holds the state of adding a video, so the button in the Video row and the progress card over the
 * editor, which are apart in the page, share it. Adding chooses the file as "New short" does,
 * imports it with role `base`, then adds a clip of the whole file after the selected Video clip
 * (or at the end when none is selected), selects it, and shows the toast "Added" and the file name, with Undo. A
 * single undo step takes back the clip and its media.
 *
 * @param props - The editor's content.
 * @returns The content, with the state provided.
 */
export function AddVideoProvider(props: { children: ReactNode }): JSX.Element {
  const editor = useEditorContext();
  const [importing, setImporting] = useState<AddVideoState['importing']>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  /** Whether a chooser is open or an import is running, set before the chooser opens. */
  const busy = useRef(false);
  /** An import that has finished and waits for the editor to have no open gesture. */
  const [finished, setFinished] = useState<{
    media: MediaEntry;
    warnings: ImportWarning[];
  } | null>(null);
  /** The finished import last added, so that it is added once. */
  const applied = useRef<typeof finished>(null);
  /** The editor as it is when the import ends, which is later than when it started. */
  const latest = useRef(editor);
  useEffect(() => {
    latest.current = editor;
  }, [editor]);
  // Closing the editor stops a copy in progress.
  useEffect(
    () => () => {
      abort.current?.abort();
    },
    [],
  );
  const { storage, project, gestureOpen, sheet } = editor;
  const projectId = project.id;
  const copying = storage.mode === 'copy';

  const add = useCallback(
    async (file?: File): Promise<void> => {
      const controller = new AbortController();
      abort.current = controller;
      setProblem(null);
      setImporting({ fraction: copying ? 0 : null });
      try {
        const outcome = await importMedia({
          storage,
          projectId,
          role: 'base',
          accept: 'video',
          ...(file && { file }),
          onProgress: (fraction) => {
            setImporting({ fraction });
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
        // Held until no gesture is open, so it is its own undo step and does not join a drag.
        setFinished({ media: outcome.media, warnings: outcome.warnings });
      } catch (error) {
        setProblem(messageOf(error));
      } finally {
        abort.current = null;
        busy.current = false;
        setImporting(null);
      }
    },
    [storage, projectId, copying],
  );

  // Add the finished video once no gesture is open, after the selected clip as it is then.
  useEffect(() => {
    if (!finished || finished === applied.current || gestureOpen || holdsGesture(sheet)) {
      return;
    }
    const { media, warnings } = finished;
    const { project: now, selection, dispatch, select, toast } = latest.current;
    const index = selection?.track === 'video' ? selection.index + 1 : now.segments.length;
    applied.current = finished;
    dispatch({
      type: 'edit',
      action: {
        type: 'addClip',
        segment: {
          id: newId(),
          mediaId: media.id,
          sourceStart: 0,
          sourceEnd: media.durationSeconds,
          reframe: defaultReframe(mediaDisplaySize(media)),
        },
        media,
        index,
      },
    });
    select({ track: 'video', index });
    toast([`Added ${media.name}`, ...warnings.map((w) => IMPORT_WARNING_TEXT[w])].join('. '), true);
  }, [finished, gestureOpen, sheet]);

  const state = useMemo<AddVideoState>(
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
          void chooseFile('video').then((file) => {
            if (file) {
              void add(file);
            } else {
              busy.current = false;
            }
          });
        } else {
          void add();
        }
      },
      cancel: () => {
        abort.current?.abort();
      },
      dismiss: () => {
        setProblem(null);
      },
    }),
    [problem, importing, copying, add],
  );
  return <AddVideoContext.Provider value={state}>{props.children}</AddVideoContext.Provider>;
}

/**
 * Reads the shared state of adding a video.
 *
 * @returns The state.
 */
function useAddVideo(): AddVideoState {
  const state = useContext(AddVideoContext);
  if (!state) {
    throw new Error('Add video must be used inside AddVideoProvider.');
  }
  return state;
}

/**
 * The "Add video" button at the end of the Video row, after the last clip: the mockup's
 * `.btn.ghost` with a plus icon, at clip height. Disabled while a video is being copied and while
 * a sheet that holds a gesture is open.
 *
 * @param props - Where it stands, in CSS pixels from the start of the row.
 * @returns The button.
 */
export function AddVideoButton(props: { left: number }): JSX.Element {
  const { sheet } = useEditorContext();
  const { importing, start } = useAddVideo();
  return (
    <button
      type="button"
      className="btn ghost add-video"
      style={{ left: props.left, width: ADD_VIDEO_BUTTON }}
      aria-label="Add video"
      disabled={importing !== null || holdsGesture(sheet)}
      onClick={start}
    >
      <Icon name="plus" />
    </button>
  );
}

/**
 * The copy progress, with Cancel, and the refusal of an import, over the editor above the tool
 * bar: the same card "New short" shows on the projects home.
 *
 * @returns The card, or nothing.
 */
export function AddVideoStatus(): JSX.Element | null {
  const { importing, problem, cancel, dismiss } = useAddVideo();
  const { storage } = useEditorContext();
  if (!importing && problem === null) {
    return null;
  }
  return (
    <div className="add-status">
      <ImportStatus
        importing={importing}
        copying={storage.mode === 'copy'}
        problem={problem}
        onCancel={cancel}
        onDismiss={dismiss}
      />
    </div>
  );
}
