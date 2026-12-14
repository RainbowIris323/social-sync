import { createContext, useContext } from 'react';
import type { EditorHandle } from './useEditor';

/** The open editor, for the components inside it. `EditorScreen` provides it. */
export const EditorContext = createContext<EditorHandle | null>(null);

/**
 * Returns the open editor: its project, history, media, player, selection, sheet, toast, and a
 * pasted or dropped file waiting for the overlay sheet.
 *
 * @returns The editor handle.
 * @throws Error when called outside `EditorScreen`.
 */
export function useEditorContext(): EditorHandle {
  const editor = useContext(EditorContext);
  if (!editor) {
    throw new Error('useEditorContext must be used inside the editor screen.');
  }
  return editor;
}
