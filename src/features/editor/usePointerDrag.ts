import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef } from 'react';

/** What a drag does. */
export interface DragHandlers {
  /** Called once when the pointer goes down. */
  onStart?: () => void;
  /**
   * Called on every move of the pointer that started the drag.
   *
   * @param dx - Horizontal distance from the start point, in CSS pixels.
   * @param dy - Vertical distance from the start point, in CSS pixels.
   */
  onMove: (dx: number, dy: number) => void;
  /**
   * Called once when the drag ends: on release, on `pointercancel`, or when the component
   * unmounts mid-drag.
   *
   * @param cancelled - `true` when the system cancelled the pointer or the component went away.
   */
  onEnd?: (cancelled: boolean) => void;
}

/**
 * Turns a pointer press into a drag. The pointer is captured on the pressed element, so the drag
 * goes on outside it, and the moves are also listened to on the window, so it works where
 * capture is refused. Only the first pointer counts: a second one pressed meanwhile is ignored,
 * and so is a non-primary mouse button. The handlers may change on every render; the returned
 * `onPointerDown` does not.
 *
 * @param handlers - What the drag does.
 * @returns The `onPointerDown` handler for the element that starts the drag.
 */
export function usePointerDrag(handlers: DragHandlers): {
  onPointerDown: (event: ReactPointerEvent) => void;
} {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  /** Ends the drag in progress, if any. */
  const active = useRef<((cancelled: boolean) => void) | null>(null);

  const onPointerDown = useCallback((event: ReactPointerEvent): void => {
    if (active.current || (event.pointerType === 'mouse' && event.button !== 0)) {
      return;
    }
    const target = event.currentTarget;
    const { pointerId } = event;
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // Capture is only a help: the window listeners below carry the drag without it.
    }
    const move = (e: PointerEvent): void => {
      if (e.pointerId === pointerId) {
        latest.current.onMove(e.clientX - event.clientX, e.clientY - event.clientY);
      }
    };
    const up = (e: PointerEvent): void => {
      if (e.pointerId === pointerId) {
        finish(false);
      }
    };
    const cancel = (e: PointerEvent): void => {
      if (e.pointerId === pointerId) {
        finish(true);
      }
    };
    const finish = (cancelled: boolean): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      active.current = null;
      try {
        target.releasePointerCapture(pointerId);
      } catch {
        // The pointer is already released, or the element is gone.
      }
      latest.current.onEnd?.(cancelled);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    active.current = finish;
    latest.current.onStart?.();
  }, []);

  // A drag still going when the component unmounts ends as cancelled, so nothing is left open.
  useEffect(
    () => () => {
      active.current?.(true);
    },
    [],
  );

  return { onPointerDown };
}
