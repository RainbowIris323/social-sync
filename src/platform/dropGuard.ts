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
 * Whether the drag under way began in the page (on a picture, a link or selected text) rather than
 * outside the app. Set by the drop guard's listeners; read through `dragBeganInPage`.
 */
let draggingFromPage = false;

/**
 * Tells whether the drag under way began inside the page. The editor ignores such a drop: a
 * picture dragged from the page carries its own bytes as a file, without the credit it came with.
 * It is known only while the drop guard is installed, and is cleared when the drag ends and just
 * after its drop.
 *
 * @returns Whether the drag began in the page.
 */
export function dragBeganInPage(): boolean {
  return draggingFromPage;
}

/**
 * Tells whether an event's target is a field that takes text: an input that takes text, a text
 * area, or editable content.
 *
 * @param target - The element under the drag, or the one a paste is aimed at.
 * @returns Whether it takes text.
 */
export function takesText(target: EventTarget | null): boolean {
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
 * cannot be dropped. It also notes a drag that starts in the page, until that drag ends or just
 * after its drop (see `dragBeganInPage`). Installed once, before the app renders.
 *
 * @returns The way to remove the guard.
 */
export function installDropGuard(): () => void {
  const started = (): void => {
    draggingFromPage = true;
  };
  const ended = (): void => {
    draggingFromPage = false;
  };
  const guard = (event: DragEvent): void => {
    if (event.type === 'drop' && draggingFromPage) {
      // Cleared once every listener has seen this drop, so the editor's handler still reads it.
      setTimeout(ended, 0);
    }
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
  window.addEventListener('dragstart', started, true);
  window.addEventListener('dragend', ended, true);
  window.addEventListener('dragover', guard, true);
  window.addEventListener('drop', guard, true);
  return () => {
    window.removeEventListener('dragstart', started, true);
    window.removeEventListener('dragend', ended, true);
    window.removeEventListener('dragover', guard, true);
    window.removeEventListener('drop', guard, true);
    draggingFromPage = false;
  };
}
