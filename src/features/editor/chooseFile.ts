import type { PickAccept } from '../../platform/storage';

/** What the page's file chooser offers for each kind of import. */
const ACCEPT: Readonly<Record<PickAccept, string>> = {
  video: 'video/*',
  image: 'image/png,image/jpeg,image/webp',
  visual: 'video/*,image/png,image/jpeg,image/webp',
  audio: 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac',
};

/** The one hidden file input, made on first use and kept in the page. */
let input: HTMLInputElement | null = null;

/** Settles the pick under way, or `null` when none is. */
let settlePending: ((file: File | null) => void) | null = null;

/**
 * Ends the pick under way, if any, with its result.
 *
 * @param file - The chosen file, or `null`.
 */
function settle(file: File | null): void {
  const resolve = settlePending;
  settlePending = null;
  resolve?.(file);
}

/**
 * The hidden file input, made once.
 *
 * @returns The input.
 */
function theInput(): HTMLInputElement {
  if (input?.isConnected) {
    return input;
  }
  const made = document.createElement('input');
  made.type = 'file';
  made.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;opacity:0';
  made.setAttribute('aria-hidden', 'true');
  made.tabIndex = -1;
  made.addEventListener('change', () => {
    settle(made.files?.[0] ?? null);
    // Cleared, so choosing the same file again is still a change.
    made.value = '';
  });
  made.addEventListener('cancel', () => {
    settle(null);
  });
  document.body.append(made);
  input = made;
  return made;
}

/**
 * Opens the system file chooser through one hidden `<input type="file">`. Call it inside the tap
 * handler: iOS opens a chooser only from a user gesture. Some web views never report a cancelled
 * chooser; a pick left open that way ends with `null` when the next one starts.
 *
 * @param accept - Which files to offer.
 * @returns The chosen file, or `null` when the person cancelled or another pick started.
 */
export function chooseFile(accept: PickAccept): Promise<File | null> {
  settle(null);
  const chooser = theInput();
  chooser.accept = ACCEPT[accept];
  return new Promise((resolve) => {
    settlePending = resolve;
    chooser.click();
  });
}
