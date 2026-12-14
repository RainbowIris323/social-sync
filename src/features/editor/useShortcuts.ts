import { useEffect, useRef } from 'react';
import { deleteSelected } from './clipActions';
import { isTimelineDragging } from './dragState';
import { useEditorContext } from './EditorContext';

/**
 * Tells whether a key press is meant for a form control, where the editor's shortcuts stay out of
 * the way: text fields, selects and anything editable.
 *
 * @param target - The element that had the focus.
 * @returns Whether it takes text.
 */
function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target instanceof HTMLInputElement) {
    return !NOT_TEXT_INPUTS.has(target.type);
  }
  return (
    target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/** The input types that take no text: sliders, boxes, buttons and pickers. */
const NOT_TEXT_INPUTS: ReadonlySet<string> = new Set([
  'checkbox',
  'radio',
  'range',
  'button',
  'submit',
  'reset',
  'image',
  'file',
  'color',
]);

/**
 * Tells whether a control shows keyboard focus, so that Space presses it. A control focused by a
 * mouse click does not: Space still plays and pauses.
 *
 * @param target - The element that had the focus.
 * @returns Whether it shows a keyboard focus ring.
 */
function showsKeyboardFocus(target: EventTarget | null): boolean {
  try {
    return target instanceof HTMLElement && target.matches(':focus-visible');
  } catch {
    // An environment without the selector: treat the control as not keyboard-focused.
    return false;
  }
}

/**
 * The editor's keyboard shortcuts: Space plays and pauses; Delete or Backspace deletes the
 * selected clip when no sheet is open; Escape closes the open sheet; Ctrl or Cmd+Z undoes and
 * Ctrl or Cmd+Shift+Z redoes. They are ignored while a text field has the focus, and Space is left
 * to a control that shows keyboard focus, which it presses.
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
      if (isTimelineDragging() && (event.key === 'Delete' || event.key === 'Backspace')) {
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
      } else if (event.key === ' ' && !showsKeyboardFocus(event.target)) {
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
    // The press of a button happens when Space is released, so that is stopped as well.
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key === ' ' && !isTextField(event.target) && !showsKeyboardFocus(event.target)) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);
}
