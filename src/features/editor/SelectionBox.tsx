import {
  type CSSProperties,
  type JSX,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useRef,
} from 'react';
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
 * @param args - A flag shared by the box's drags, set while one is open so that a second pointer is
 *   ignored; how far a press must go; what a move does; and what the gesture reports.
 * @returns The `onPointerDown` handler.
 */
function useThresholdDrag(args: {
  busyRef: RefObject<boolean>;
  passed: (dx: number, dy: number) => boolean;
  onMove: (dx: number, dy: number) => void;
  onGesture: (phase: BoxGesturePhase) => void;
}): (event: ReactPointerEvent) => void {
  const opened = useRef(false);
  const { busyRef, passed, onMove, onGesture } = args;
  const { onPointerDown } = usePointerDrag({
    onStart: () => {
      busyRef.current = true;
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
      busyRef.current = false;
      if (opened.current) {
        opened.current = false;
        onGesture(cancelled ? 'cancel' : 'end');
      }
    },
  });
  return (event) => {
    if (!busyRef.current) {
      onPointerDown(event);
    }
  };
}

/** The side of a corner handle's touch area, in CSS pixels (`--tap`). */
const HANDLE_SIZE = 44;

/**
 * How far a corner handle's touch area reaches into the box, on each axis, in CSS pixels: at most
 * half its own size, and at most a quarter of the box, so that the middle half of the body in each
 * direction is always free for moving. The rest of the area lies outside the box.
 *
 * @param width - The box's width, in CSS pixels.
 * @param height - The box's height, in CSS pixels.
 * @returns The reach into the box.
 */
export function handleInset(width: number, height: number): number {
  return Math.min(HANDLE_SIZE / 2, width / 4, height / 4);
}

/**
 * One corner handle: a 44 px touch area that reaches `inset` px into the box and the rest outside
 * it, with the knob drawn centred on the corner.
 *
 * @param props - The corner, the reach into the box and what its drag does, in CSS pixels.
 * @returns The handle.
 */
function CornerHandle(props: {
  corner: Corner;
  name: string;
  scale: number;
  inset: number;
  busyRef: RefObject<boolean>;
  onResize: (corner: Corner, dx: number) => void;
  onGesture: (phase: BoxGesturePhase) => void;
}): JSX.Element {
  const { corner, name, scale, inset, busyRef, onResize, onGesture } = props;
  const onPointerDown = useThresholdDrag({
    busyRef,
    passed: (dx) => Math.abs(dx) >= HANDLE_THRESHOLD,
    onMove: (dx) => {
      onResize(corner, dx * scale);
    },
    onGesture,
  });
  const out = HANDLE_SIZE - inset;
  const style: CSSProperties & Record<'--out', string> = {
    width: HANDLE_SIZE,
    height: HANDLE_SIZE,
    [corner.includes('w') ? 'left' : 'right']: -out,
    [corner.includes('n') ? 'top' : 'bottom']: -out,
    '--out': `${String(out)}px`,
  };
  return (
    <button
      type="button"
      className={`sbox-h ${corner}`}
      style={style}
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
  const busyRef = useRef(false);
  const inset = handleInset(frame.width / scale, frame.height / scale);
  const onPointerDown = useThresholdDrag({
    busyRef,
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
            inset={inset}
            busyRef={busyRef}
            onResize={onResize}
            onGesture={onGesture}
          />
        ))}
    </div>
  );
}
