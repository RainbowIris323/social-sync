/** The input types that take typed text, and so a dragged piece of text. */
const TEXT_INPUTS: ReadonlySet<string> = new Set([
  'text',
  'search',
  'url',
  'tel',
  'email',
  'password',
]);

/**
 * Tells whether a drag's target is a field that takes text: an input that takes text, a text
 * area, or editable content.
 *
 * @param target - The element under the drag.
 * @returns Whether it takes text.
 */
function takesText(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement) {
    return TEXT_INPUTS.has(target.type);
  }
  if (target instanceof HTMLTextAreaElement) {
    return true;
  }
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest('[contenteditable]:not([contenteditable="false"])') !== null)
  );
}

/**
 * Tells whether a drag carries files. While dragging over, a web view lists only the kinds of
 * data, so `types` is read as well as `files`.
 *
 * @param data - The drag's data, or `null`.
 * @returns Whether it carries at least one file.
 */
function carriesFiles(data: DataTransfer | null): boolean {
  return (
    data !== null && (Array.from(data.types).includes('Files') || Array.from(data.files).length > 0)
  );
}

/**
 * Keeps a drop from replacing the app, on every screen: dropped on a web view whose own drag and
 * drop is off, a file opens in place of the app and a link opens its site. The default of every
 * `dragover` and `drop` is prevented, except for a drag without files over a field that takes
 * text, which the browser handles as usual. Over the rest, a drag of files shows a copy cursor
 * (the editor takes a dropped file; see `useIncomingFiles`) and any other drag shows that it
 * cannot be dropped. Installed once, before the app renders.
 *
 * @returns The way to remove the guard.
 */
export function installDropGuard(): () => void {
  const guard = (event: DragEvent): void => {
    const files = carriesFiles(event.dataTransfer);
    if (!files && takesText(event.target)) {
      return;
    }
    event.preventDefault();
    if (event.type === 'dragover' && event.dataTransfer) {
      try {
        event.dataTransfer.dropEffect = files ? 'copy' : 'none';
      } catch {
        // Read-only in some web views; the cursor is all it changes.
      }
    }
  };
  // In the capture phase, so that nothing in the page can stop the event before the guard sees it.
  window.addEventListener('dragover', guard, true);
  window.addEventListener('drop', guard, true);
  return () => {
    window.removeEventListener('dragover', guard, true);
    window.removeEventListener('drop', guard, true);
  };
}
