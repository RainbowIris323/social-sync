import { useEffect, useRef } from 'react';
import { deleteSelected } from './clipActions';
import { useEditorContext } from './EditorContext';

/**
 * Tells whether a key press is meant for a form control, where the editor's shortcuts stay out of
 * the way: text fields, selects and anything editable.
 *
 * @param target - The element that had the focus.
 * @returns Whether it takes text.
 */
function isTextField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement)
  );
}

/**
 * The editor's keyboard shortcuts: Space plays and pauses; Delete or Backspace deletes the
 * selected clip when no sheet is open; Escape closes the open sheet; Ctrl or Cmd+Z undoes and
 * Ctrl or Cmd+Shift+Z redoes. They are ignored while a text field has the focus, and Space is left
 * to a focused button, which it presses.
 */
export function useShortcuts(): void {
  const editor = useEditorContext();
  const latest = useRef(editor);
  useEffect(() => {
    latest.current = editor;
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isTextField(event.target)) {
        return;
      }
      const current = latest.current;
      const command = event.ctrlKey || event.metaKey;
      if (command && !event.altKey && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        current.dispatch({ type: event.shiftKey ? 'redo' : 'undo' });
        return;
      }
      if (command || event.altKey) {
        return;
      }
      if (event.key === 'Escape' && current.sheet !== null) {
        event.preventDefault();
        current.openSheet(null);
      } else if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        if (event.repeat) {
          return;
        }
        if (current.player.getSnapshot().playing) {
          current.player.pause();
        } else {
          void current.player.play();
        }
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && current.sheet === null) {
        event.preventDefault();
        if (!event.repeat) {
          deleteSelected(current);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}
