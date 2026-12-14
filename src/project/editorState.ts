import { applyEdit, type EditAction } from './edits';
import type { MediaEntry, Project } from './schema';

/** The most undo steps kept. */
export const HISTORY_LIMIT = 100;

/** A project with its undo and redo history. */
export interface EditorState {
  /** Earlier versions of the project, oldest first. */
  past: Project[];
  /** The project being edited. */
  present: Project;
  /** Versions undone, the next to redo first. */
  future: Project[];
  /** The project as it was when the open gesture started, or `null` when no gesture is open. */
  gesture: Project | null;
}

/** A change to the editor state. */
export type EditorAction =
  | { type: 'edit'; action: EditAction }
  | { type: 'gestureStart' }
  | { type: 'gestureEnd' }
  | { type: 'gestureCancel' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'load'; project: Project }
  | { type: 'relink'; mediaId: string; replacement: MediaEntry };

/**
 * Starts an editor state with no history.
 *
 * @param project - The project to edit.
 * @returns The state.
 */
export function initialEditorState(project: Project): EditorState {
  return { past: [], present: project, future: [], gesture: null };
}

/**
 * Copies a replacement's file details onto one media entry of a project: where it is stored, its
 * name (so messages name the file that exists now), length, size, rotation and sound. The entry
 * keeps its id and kind.
 *
 * @param project - The project.
 * @param mediaId - The id of the media to relink.
 * @param replacement - The media found in its place.
 * @returns The changed project, or the same one when it does not use the media.
 */
function relinkProject(project: Project, mediaId: string, replacement: MediaEntry): Project {
  if (!project.media.some((m) => m.id === mediaId)) {
    return project;
  }
  const { storage, name, durationSeconds, codedSize, rotation, hasAudio } = replacement;
  return {
    ...project,
    media: project.media.map((m) =>
      m.id === mediaId
        ? { ...m, storage, name, durationSeconds, codedSize, rotation, hasAudio }
        : m,
    ),
  };
}

/**
 * Pushes a project onto the undo history, dropping the oldest steps beyond `HISTORY_LIMIT`.
 *
 * @param past - The history so far.
 * @param project - The project to remember.
 * @returns The new history.
 */
function remember(past: readonly Project[], project: Project): Project[] {
  return [...past, project].slice(-HISTORY_LIMIT);
}

/**
 * Updates the editor state: edits with undo and redo, gestures that count as one step, and relinking.
 *
 * @param state - The current state.
 * @param action - The action.
 * @returns The new state, or the very same object when nothing changes.
 */
export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'edit': {
      const next = applyEdit(state.present, action.action);
      if (next === state.present) {
        return state;
      }
      if (state.gesture) {
        return { ...state, present: next };
      }
      return { ...state, past: remember(state.past, state.present), present: next, future: [] };
    }
    case 'gestureStart':
      return state.gesture ? state : { ...state, gesture: state.present };
    case 'gestureEnd': {
      const { gesture } = state;
      if (!gesture) {
        return state;
      }
      // A drag that returns to where it began leaves no step, and keeps the snapshot object.
      if (gesture === state.present || JSON.stringify(gesture) === JSON.stringify(state.present)) {
        return { ...state, present: gesture, gesture: null };
      }
      return { ...state, past: remember(state.past, gesture), future: [], gesture: null };
    }
    case 'gestureCancel':
      return state.gesture ? { ...state, present: state.gesture, gesture: null } : state;
    case 'undo': {
      const previous = state.past.at(-1);
      if (state.gesture || !previous) {
        return state;
      }
      return {
        ...state,
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future],
      };
    }
    case 'redo': {
      const [next, ...rest] = state.future;
      if (state.gesture || !next) {
        return state;
      }
      return { ...state, past: remember(state.past, state.present), present: next, future: rest };
    }
    case 'load':
      return initialEditorState(action.project);
    case 'relink': {
      const relink = (project: Project): Project =>
        relinkProject(project, action.mediaId, action.replacement);
      const present = relink(state.present);
      // Keep an unchanged gesture recognisable by identity, so ending it adds no step.
      let gesture: Project | null = null;
      if (state.gesture) {
        gesture = state.gesture === state.present ? present : relink(state.gesture);
      }
      return {
        past: state.past.map(relink),
        present,
        future: state.future.map(relink),
        gesture,
      };
    }
  }
}
