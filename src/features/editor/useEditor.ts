import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { type AudioOutput, createWebAudioOutput } from '../../engine/audioOutput';
import { detectCapabilities } from '../../engine/capabilities';
import { renderPoster } from '../../engine/poster';
import { createPreviewAudio, type PreviewAudio } from '../../engine/previewAudio';
import {
  createPreviewPlayer,
  type PreviewPlayer,
  type PreviewSnapshot,
  type PreviewSource,
} from '../../engine/previewPlayer';
import { recordError } from '../../platform/errorLog';
import type { MediaSources } from '../../platform/sources';
import type { Storage } from '../../platform/storage';
import type { ClipRef } from '../../project/edits';
import {
  type EditorAction,
  type EditorState,
  editorReducer,
  initialEditorState,
} from '../../project/editorState';
import { MIX_DEFAULTS, parseProject, type Project } from '../../project/schema';
import { messageOf } from '../common/useDiagnostics';
import { clipRange } from './clipActions';
import { holdWhileEditorCloses } from './editorClosing';
import { useSteadyPreview } from './previewSnapshot';
import {
  accessOf,
  closeImage,
  type MediaStatus,
  resolveMedia,
  withoutUnusedMedia,
} from './mediaSession';
import type { ToastMessage } from './Toast';
import { type SaveState, useAutosave } from './useAutosave';
import { CLOSE_FIRST, useHeldFile } from './useIncomingFiles';

/** The editor's sheets: the tool sheets, the clip panel and the export sheet. */
export type SheetId = 'reframe' | 'overlay' | 'text' | 'clip' | 'music' | 'volume' | 'export';

/** Everything the editor's components need, through `useEditorContext`. */
export interface EditorHandle {
  /** The project as it is now. */
  project: Project;
  /**
   * Changes the project or its history: edits, gestures, undo and redo, relinking.
   *
   * @param action - The change.
   */
  dispatch: (action: EditorAction) => void;
  /** Whether there is an edit to undo, and no gesture is open. */
  canUndo: boolean;
  /** Whether there is an undone edit to redo, and no gesture is open. */
  canRedo: boolean;
  /** Whether a gesture (a drag, or a sheet's open edit) is open; changes only as one starts or ends. */
  gestureOpen: boolean;
  /** The project as it was when the open gesture started, or `null` when none is open. */
  gestureBase: Project | null;
  /** Whether each media file can be read, by media id; a media not yet looked for has no entry. */
  media: ReadonlyMap<string, MediaStatus>;
  /**
   * Looks for every media file again, as after relinking. It looks at the project as it is after
   * every change dispatched before the call.
   *
   * @returns A promise that settles once `media` is up to date.
   */
  refreshMedia: () => Promise<void>;
  /** The preview player, kept in step with the project and the media. */
  player: PreviewPlayer;
  /**
   * The preview's state: length, playing, waiting, and the playhead, except that while playing the
   * playhead is not updated frame by frame (so that playback does not re-render the editor).
   * Read it for state and for the playhead while paused. A component that must follow the
   * playhead during playback reads `usePreviewSnapshot(player)` instead, and stays small: the
   * time readout, the playhead line and the follow-scroll do this.
   */
  preview: PreviewSnapshot;
  /** The selected clip, or `null`. A clip that no longer exists is not selected. */
  selection: ClipRef | null;
  /**
   * Selects a clip, or clears the selection.
   *
   * @param ref - The clip, or `null`.
   */
  select: (ref: ClipRef | null) => void;
  /** The open sheet, or `null`. */
  sheet: SheetId | null;
  /**
   * Opens a sheet, or closes the open one with `null`. Opening pauses playback, except opening the
   * Volume sheet, under which the preview plays on so that a change can be heard. Moving away from
   * an open sheet cancels a gesture it holds, as its close button does.
   *
   * @param sheet - The sheet, or `null`.
   */
  openSheet: (sheet: SheetId | null) => void;
  /**
   * Shows a short message in the toast.
   *
   * @param message - The message.
   * @param undoable - Whether the toast offers Undo; `false` by default.
   */
  toast: (message: string, undoable?: boolean) => void;
  /**
   * Takes a pasted or dropped image or video: holds it as `incoming` and opens the overlay sheet
   * to add it (clearing an overlay's selection first, so that the sheet does not open to edit
   * it). While another sheet is open the file is not held, and the toast asks to close it first.
   * The overlay sheet, when editing, refuses a file it takes in the same way.
   *
   * @param file - The file.
   */
  receiveFile: (file: File) => void;
  /** A pasted or dropped file waiting for the overlay sheet, or `null`. */
  incoming: File | null;
  /**
   * Hands the waiting file over once; it is dropped as well when a sheet other than the overlay
   * sheet is opened or the sheet closes.
   *
   * @returns The file, or `null` when there is none (it was taken already).
   */
  takeIncoming: () => File | null;
  /** The toast's current message, for `EditorScreen` to show; `null` before the first. */
  toastMessage: ToastMessage | null;
  /** Hides the toast, keeping its text while it fades. */
  hideToast: () => void;
  /** Whether the project is saved. */
  saveState: SaveState;
  /** Where the project and its media are kept. */
  storage: Storage;
  /** Where images are searched for. */
  sources: MediaSources;
  /** The platform from `getAppInfo`, for example `windows` or `ios`. */
  platform: string;
}

/** Stands in for the project while it loads, so the autosave hook always has one. Never saved. */
const NO_PROJECT: Project = {
  version: 2,
  id: '',
  name: '',
  createdAt: 0,
  updatedAt: 0,
  canvas: { width: 1080, height: 1920, fps: 30 },
  media: [],
  segments: [],
  overlays: [],
  texts: [],
  music: [],
  mix: MIX_DEFAULTS,
};

/**
 * The editor's state before a project is loaded, then with it and its history.
 *
 * @param state - The state, or `null` before loading.
 * @param action - The action.
 * @returns The new state.
 */
function reduce(state: EditorState | null, action: EditorAction): EditorState | null {
  if (action.type === 'load') {
    return initialEditorState(action.project);
  }
  return state && editorReducer(state, action);
}

/**
 * Opens a project for editing: loads and validates it (repairing rounding errors, which it notes
 * in the diagnostics log), drops media nothing uses (not an undo step) and sweeps their stored files, finds each media file (again for media added later),
 * creates the preview player (with the mixed sound, where the web view has Web Audio and an
 * `AudioDecoder`) and keeps it in step, shows a problem with the preview's sound in the toast,
 * holds a pasted or dropped file for the overlay sheet, saves as it is edited, and renders the
 * poster again when the editor closes.
 *
 * @param projectId - The project.
 * @param storage - Where it is kept.
 * @param sources - Where images are searched for, handed to the editor's components.
 * @param platform - The platform from `getAppInfo`; `unknown` by default.
 * @returns `loading`, `failed` with a sentence (such as the newer-version message), or the
 *   editor handle.
 */
export function useEditor(
  projectId: string,
  storage: Storage,
  sources: MediaSources,
  platform = 'unknown',
):
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | ({ status: 'ready' } & EditorHandle) {
  const [failure, setFailure] = useState<string | null>(null);
  const [state, dispatch] = useReducer(reduce, null);
  const [player, setPlayer] = useState<PreviewPlayer | null>(null);
  const [media, setMedia] = useState<ReadonlyMap<string, MediaStatus>>(() => new Map());
  const [selected, setSelected] = useState<ClipRef | null>(null);
  const [sheet, setSheet] = useState<SheetId | null>(null);
  const [toastMessage, setToastMessage] = useState<ToastMessage | null>(null);
  const project = state?.present ?? null;
  const gestureStart = state?.gesture ?? null;
  // An open gesture is not saved: what is written is the project as it was before the gesture, so
  // that leaving the editor, or the app closing, mid-gesture keeps nothing of an unfinished edit.
  const saveState = useAutosave(state?.gesture ?? project ?? NO_PROJECT, storage);

  /** The latest project and media, for the poster when the editor closes. */
  const latest = useRef<{
    project: Project | null;
    saved: Project | null;
    media: ReadonlyMap<string, MediaStatus>;
  }>({
    project: null,
    saved: null,
    media: new Map(),
  });
  /** Media being looked for, so that each is looked for once. */
  const pending = useRef(new Set<string>());
  /** Whether the editor is still open. */
  const open = useRef(true);
  /** The media statuses the player was last given, so replaced images can be released. */
  const shown = useRef<ReadonlyMap<string, MediaStatus>>(new Map());

  useEffect(() => {
    latest.current = { project, saved: gestureStart ?? project, media };
  }, [project, gestureStart, media]);

  // Load the project, then make the player, with the mixed sound where the web view can play it.
  useEffect(() => {
    // An object, not a variable, so the checks after each await read its current value.
    const run: {
      cancelled: boolean;
      player: PreviewPlayer | null;
      output: AudioOutput | null;
      audio: PreviewAudio | null;
    } = { cancelled: false, player: null, output: null, audio: null };
    void (async () => {
      try {
        const [file, caps] = await Promise.all([
          storage.loadProject(projectId),
          detectCapabilities().catch(() => null),
        ]);
        const parsed = parseProject(file);
        if (run.cancelled) {
          return;
        }
        if (!parsed.ok) {
          setFailure(parsed.message);
          return;
        }
        if (parsed.repairs.length > 0) {
          // Opened all the same; the next save writes the repaired values.
          recordError(
            `The project had rounding errors, now repaired: ${parsed.repairs.join(', ')}`,
          );
        }
        const loaded = withoutUnusedMedia(parsed.project);
        // Without an AudioDecoder most sound cannot be decoded: the clips' own elements play it.
        run.output = caps?.audioDecoderPresent ? createWebAudioOutput() : null;
        run.audio = run.output && createPreviewAudio(run.output);
        run.player = createPreviewPlayer({ audio: run.audio });
        setPlayer(run.player);
        dispatch({ type: 'load', project: loaded });
        const keep = loaded.media.flatMap((m) =>
          m.storage.kind === 'stored' ? [m.storage.file] : [],
        );
        await storage.sweepMedia(loaded.id, keep);
      } catch (error) {
        if (run.cancelled) {
          return;
        }
        if (run.player) {
          recordError(`Tidying the project's media failed: ${messageOf(error)}`);
        } else {
          setFailure(messageOf(error));
        }
      }
    })();
    return () => {
      run.cancelled = true;
      run.player?.dispose();
      run.audio?.dispose();
      run.output?.close();
    };
  }, [projectId, storage]);

  // Look for media that has no status yet: all of it at first, then media added by an edit.
  const projectMedia = project?.media;
  useEffect(() => {
    if (!projectMedia) {
      return;
    }
    const unknown = projectMedia.filter((m) => !media.has(m.id) && !pending.current.has(m.id));
    if (unknown.length === 0) {
      return;
    }
    for (const m of unknown) {
      pending.current.add(m.id);
    }
    void resolveMedia(storage, projectId, unknown).then((found) => {
      for (const m of unknown) {
        pending.current.delete(m.id);
      }
      if (!open.current) {
        found.forEach(closeImage);
        return;
      }
      setMedia((previous) => new Map([...previous, ...found]));
    });
  }, [projectMedia, media, storage, projectId]);

  // Keep the player in step with the project and the media.
  useEffect(() => {
    if (player && project) {
      player.setProject(project);
    }
  }, [player, project]);
  const previewSources = useMemo(() => {
    const result = new Map<string, PreviewSource>();
    for (const [id, status] of media) {
      if (status.state === 'ready' && status.source !== null) {
        result.set(id, status.source);
      }
    }
    return result;
  }, [media]);
  const access = useMemo(() => accessOf(media), [media]);
  useEffect(() => {
    if (!player) {
      return;
    }
    player.setSources(previewSources);
    player.setAccess(access);
    // Release the images the player no longer has.
    for (const [id, status] of shown.current) {
      if (media.get(id) !== status) {
        closeImage(status);
      }
    }
    shown.current = media;
  }, [player, previewSources, access, media]);

  // When the editor closes: release the images and render the poster again.
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      shown.current.forEach(closeImage);
      shown.current = new Map();
      // The poster shows what was saved, not an edit still being made.
      const { saved: last, media: lastMedia } = latest.current;
      if (last) {
        holdWhileEditorCloses(
          renderPoster(last, accessOf(lastMedia))
            .then((jpeg) => storage.savePoster(last.id, jpeg))
            .catch((error: unknown) => {
              recordError(`Making the project's poster failed: ${messageOf(error)}`);
            }),
        );
      }
    };
  }, [storage]);

  const preview = useSteadyPreview(player);

  // Looking for the media again waits for the next render, so that it sees the project with every
  // change dispatched before the call (such as a relink just made).
  const [refreshAsked, setRefreshAsked] = useState(0);
  /** The calls of `refreshMedia` that wait for the next look, settled once it is done. */
  const refreshWaiting = useRef<(() => void)[]>([]);
  const refreshMedia = useCallback(
    () =>
      new Promise<void>((resolve) => {
        refreshWaiting.current.push(resolve);
        setRefreshAsked((n) => n + 1);
      }),
    [],
  );
  useEffect(() => {
    const waiting = refreshWaiting.current;
    if (waiting.length === 0) {
      return;
    }
    refreshWaiting.current = [];
    const settle = (): void => {
      for (const resolve of waiting) {
        resolve();
      }
    };
    const current = latest.current.project;
    if (!current) {
      settle();
      return;
    }
    void resolveMedia(storage, current.id, current.media).then((found) => {
      if (open.current) {
        setMedia(found);
      } else {
        found.forEach(closeImage);
      }
      settle();
    });
  }, [refreshAsked, storage]);

  const { held: incoming, hold, take: takeIncoming } = useHeldFile();

  const openSheet = useCallback(
    (next: SheetId | null): void => {
      if (next !== null && next !== 'volume') {
        player?.pause();
      }
      if (sheet !== null && sheet !== next) {
        dispatch({ type: 'gestureCancel' });
      }
      if (next !== 'overlay') {
        hold(null);
      }
      setSheet(next);
    },
    [player, sheet, hold],
  );

  const toast = useCallback((message: string, undoable = false): void => {
    setToastMessage((previous) => ({ id: (previous?.id ?? 0) + 1, message, undoable, on: true }));
  }, []);
  const hideToast = useCallback((): void => {
    setToastMessage((previous) => previous && { ...previous, on: false });
  }, []);

  const receiveFile = useCallback(
    (file: File): void => {
      if (sheet !== null && sheet !== 'overlay') {
        toast(CLOSE_FIRST);
        return;
      }
      hold(file);
      if (sheet === null) {
        // Opened to add: an overlay selected on the timeline would open it to edit.
        setSelected((before) => (before?.track === 'overlay' ? null : before));
        openSheet('overlay');
      }
    },
    [sheet, toast, hold, openSheet],
  );

  // A problem with the preview's sound is told in the toast (and kept in the diagnostics log).
  useEffect(() => {
    if (!player) {
      return undefined;
    }
    return player.onSoundError((message) => {
      toast(message);
    });
  }, [player, toast]);

  if (failure !== null) {
    return { status: 'failed', message: failure };
  }
  if (!state || !project || !player) {
    return { status: 'loading' };
  }
  const selection = selected && clipRange(project, selected) ? selected : null;
  return {
    status: 'ready',
    project,
    dispatch,
    canUndo: state.past.length > 0 && state.gesture === null,
    canRedo: state.future.length > 0 && state.gesture === null,
    gestureOpen: state.gesture !== null,
    gestureBase: state.gesture,
    media,
    refreshMedia,
    player,
    preview,
    selection,
    select: setSelected,
    sheet,
    openSheet,
    toast,
    receiveFile,
    incoming,
    takeIncoming,
    toastMessage,
    hideToast,
    saveState,
    storage,
    sources,
    platform,
  };
}
