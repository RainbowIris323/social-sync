import { type JSX, useEffect, useRef } from 'react';
import './Toast.css';

/** How long a toast shows, in milliseconds, as in the mockup. */
const TOAST_MS = 3200;

/** A message for the toast. */
export interface ToastMessage {
  /** A number that changes with every new message, so a repeated message shows again. */
  id: number;
  /** The message. */
  message: string;
  /** Whether it offers Undo. */
  undoable: boolean;
  /** Whether it is showing; it keeps its text while it fades out. */
  on: boolean;
}

/**
 * The mockup's toast: a short message near the bottom, with Undo when the change can be undone.
 * It hides itself after 3.2 seconds. It is a polite live region, so the message is read out.
 *
 * @param props - The message, or `null` before the first; what Undo does; and what to do when it
 *   has shown long enough.
 * @returns The toast.
 */
export function Toast(props: {
  toast: ToastMessage | null;
  onUndo: () => void;
  onDone: () => void;
}): JSX.Element {
  const { toast, onUndo, onDone } = props;
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  const id = toast?.on ? toast.id : null;
  useEffect(() => {
    if (id === null) {
      return undefined;
    }
    const timer = setTimeout(() => {
      onDoneRef.current();
    }, TOAST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [id]);

  const on = toast?.on ?? false;
  return (
    <div className={on ? 'toast on' : 'toast'} role="status" aria-live="polite">
      <span>{toast?.message}</span>
      {on && toast?.undoable && (
        <button type="button" onClick={onUndo}>
          Undo
        </button>
      )}
    </div>
  );
}
