import { useCallback, useEffect, useRef, useState } from 'react';
import { dragBeganInPage, takesText } from '../../platform/dropGuard';

/** What a paste or a drop carried: the one usable file, a sentence to show, or nothing worth mentioning. */
export type Incoming =
  { kind: 'file'; file: File } | { kind: 'refused'; message: string } | { kind: 'nothing' };

/** What the toast says when a file arrives while a panel it cannot go into is open. */
export const CLOSE_FIRST = 'Close this panel first, then paste or drop again.';

/** What the toast says when a file arrives while the overlay sheet is still copying or fetching. */
export const WAIT_FOR_FILE = 'Wait for the current file to finish.';

/**
 * A pasted or dropped file held until the overlay sheet takes it, for `useEditor`. It is kept in a
 * ref as well, so that it is handed over exactly once however often effects run.
 *
 * @returns The file waiting (`null` when none), `hold` to set or clear it, and `take`, which
 *   returns it and clears it (`null` when it was taken already).
 */
export function useHeldFile(): {
  held: File | null;
  hold: (file: File | null) => void;
  take: () => File | null;
} {
  const [held, setHeld] = useState<File | null>(null);
  const current = useRef<File | null>(null);
  const hold = useCallback((file: File | null): void => {
    current.current = file;
    setHeld(file);
  }, []);
  const take = useCallback((): File | null => {
    const file = current.current;
    if (file) {
      hold(null);
    }
    return file;
  }, [hold]);
  return { held, hold, take };
}

/**
 * Judges what a paste or a drop carried. Only its files are read: text is left to whatever field
 * has the focus.
 *
 * @param data - The paste's `clipboardData` or the drop's `dataTransfer`, or `null`.
 * @returns `nothing` when there is no file, `file` for one image or video, and otherwise `refused`
 *   with the sentence to show.
 */
export function incomingFrom(data: DataTransfer | null): Incoming {
  const files = Array.from(data?.files ?? []);
  const [file] = files;
  if (!file) {
    return { kind: 'nothing' };
  }
  if (files.length > 1) {
    return { kind: 'refused', message: 'Add one file at a time.' };
  }
  if (file.type.startsWith('image/') || file.type.startsWith('video/')) {
    return { kind: 'file', file };
  }
  return { kind: 'refused', message: 'Only a video or an image can be added this way.' };
}

/**
 * Listens on the window for paste and drop while the editor is open. A paste that carries a file
 * is taken from whatever has the focus (its default is prevented); a paste of text is left alone,
 * and so is a paste of text with a picture aimed at a field that takes text. A drop's file is
 * acted on unless its drag began in the page (`dragBeganInPage`); whether a drag's default is
 * prevented is the drop guard's choice (`installDropGuard`, on every screen). The listeners are
 * removed when the editor closes.
 *
 * @param onFile - Called with the one image or video a paste or a drop carried.
 * @param onRefused - Called with the sentence to show when what arrived cannot be added.
 */
export function useIncomingFiles(
  onFile: (file: File) => void,
  onRefused: (message: string) => void,
): void {
  const latest = useRef({ onFile, onRefused });
  useEffect(() => {
    latest.current = { onFile, onRefused };
  });

  useEffect(() => {
    const act = (incoming: Incoming): void => {
      if (incoming.kind === 'file') {
        latest.current.onFile(incoming.file);
      } else if (incoming.kind === 'refused') {
        latest.current.onRefused(incoming.message);
      }
    };
    const onPaste = (event: ClipboardEvent): void => {
      const incoming = incomingFrom(event.clipboardData);
      if (incoming.kind === 'nothing') {
        return;
      }
      // A spreadsheet cell or office text comes with a picture of itself; a text field wants the text.
      const types = Array.from(event.clipboardData?.types ?? []);
      if (takesText(event.target) && types.includes('text/plain')) {
        return;
      }
      event.preventDefault();
      act(incoming);
    };
    // The drop guard has already kept the drop from opening anything. A drag that began in the
    // page (a search result's picture) is not taken: its file would arrive without its credit.
    const onDrop = (event: DragEvent): void => {
      if (dragBeganInPage()) {
        return;
      }
      act(incomingFrom(event.dataTransfer));
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('drop', onDrop);
    };
  }, []);
}
