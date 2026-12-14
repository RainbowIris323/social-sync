import { type JSX, type PointerEvent as ReactPointerEvent, useRef } from 'react';
import type { Rect } from '../../project/geometry';
import { DRAG_THRESHOLD, HANDLE_THRESHOLD } from './dragThresholds';
import { usePointerDrag } from './usePointerDrag';
import './SelectionBox.css';

/** The corners of a frame. */
type Corner = 'nw' | 'ne' | 'sw' | 'se';

/** The corners, with the words that name them. */
const CORNERS: readonly { corner: Corner; name: string }[] = [
  { corner: 'nw', name: 'top left' },
  { corner: 'ne', name: 'top right' },
  { corner: 'sw', name: 'bottom left' },
  { corner: 'se', name: 'bottom right' },
];

/** What a drag tells the one who placed the box: it began, it ended, or it was cancelled. */
export type BoxGesturePhase = 'start' | 'end' | 'cancel';

/**
 * A press that becomes a drag once it has moved past a threshold. A press that stays under it is a
 * tap: nothing is reported. The gesture opens on the first move past the threshold and closes on
 * release, on `pointercancel` and on unmount.
 *
 * @param args - How far a press must go, how far it has gone (from the press), what a move does
 *   and what the gesture reports.
 * @returns The `onPointerDown` handler.
 */
function useThresholdDrag(args: {
  passed: (dx: number, dy: number) => boolean;
  onMove: (dx: number, dy: number) => void;
  onGesture: (phase: BoxGesturePhase) => void;
}): (event: ReactPointerEvent) => void {
  const opened = useRef(false);
  const { passed, onMove, onGesture } = args;
  return usePointerDrag({
    onStart: () => {
      opened.current = false;
    },
    onMove: (dx, dy) => {
      if (!opened.current) {
        if (!passed(dx, dy)) {
          return;
        }
        opened.current = true;
        onGesture('start');
      }
      onMove(dx, dy);
    },
    onEnd: (cancelled) => {
      if (opened.current) {
        opened.current = false;
        onGesture(cancelled ? 'cancel' : 'end');
      }
    },
  }).onPointerDown;
}

/**
 * One corner handle: a 44 px touch area centred on the corner, drawn as a small square.
 *
 * @param props - The corner and what its drag does, in CSS pixels.
 * @returns The handle.
 */
function CornerHandle(props: {
  corner: Corner;
  name: string;
  scale: number;
  onResize: (corner: Corner, dx: number) => void;
  onGesture: (phase: BoxGesturePhase) => void;
}): JSX.Element {
  const { corner, name, scale, onResize, onGesture } = props;
  const onPointerDown = useThresholdDrag({
    passed: (dx) => Math.abs(dx) >= HANDLE_THRESHOLD,
    onMove: (dx) => {
      onResize(corner, dx * scale);
    },
    onGesture,
  });
  return (
    <button
      type="button"
      className={`sbox-h ${corner}`}
      aria-label={`Resize selection, ${name}`}
      onPointerDown={onPointerDown}
    />
  );
}

/**
 * The box around the selected item on the preview: an outline, a body to move it by and, when
 * `corners`, a handle on each corner to resize it by. It is DOM over the preview, never painted
 * into the canvas, because the canvas is also what is exported. A drag is one gesture. The
 * distances it reports are in canvas pixels, from where the drag began.
 *
 * @param props - The frame in canvas pixels, the scale (canvas pixels per CSS pixel), whether
 *   there are corner handles, and what moving, resizing and the gesture's phases do. `onResize`
 *   gives the horizontal distance only; the aspect ratio follows.
 * @returns The box.
 */
export function SelectionBox(props: {
  frame: Rect;
  scale: number;
  corners: boolean;
  onMove: (dx: number, dy: number) => void;
  onResize?: (corner: Corner, dx: number) => void;
  onGesture: (phase: BoxGesturePhase) => void;
}): JSX.Element {
  const { frame, scale, corners, onMove, onResize, onGesture } = props;
  const onPointerDown = useThresholdDrag({
    passed: (dx, dy) => Math.hypot(dx, dy) >= DRAG_THRESHOLD,
    onMove: (dx, dy) => {
      onMove(dx * scale, dy * scale);
    },
    onGesture,
  });
  return (
    <div
      className="sbox"
      role="group"
      aria-label="Selection"
      style={{
        left: frame.x / scale,
        top: frame.y / scale,
        width: frame.width / scale,
        height: frame.height / scale,
      }}
      // A tap on the box is not a tap on the preview behind it.
      onClick={(event) => {
        event.stopPropagation();
      }}
    >
      <button
        type="button"
        className="sbox-body"
        aria-label="Move selection"
        onPointerDown={onPointerDown}
      />
      {corners &&
        onResize &&
        CORNERS.map(({ corner, name }) => (
          <CornerHandle
            key={corner}
            corner={corner}
            name={name}
            scale={scale}
            onResize={onResize}
            onGesture={onGesture}
          />
        ))}
    </div>
  );
}
