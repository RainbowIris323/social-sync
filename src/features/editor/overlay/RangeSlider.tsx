import { type JSX, type KeyboardEvent, useRef } from 'react';
import { HANDLE_THRESHOLD } from '../dragThresholds';
import { usePointerDrag } from '../usePointerDrag';
import './RangeSlider.css';

/** How far an arrow key moves a handle, in seconds. */
const KEY_STEP = 0.5;

/** Rounds a time to the millisecond, so a drag leaves no floating-point tail. */
function tidy(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

/** Which end of the part a handle moves. */
type Edge = 'start' | 'end';

/** The part's two ends, in seconds into the source. */
interface Part {
  start: number;
  end: number;
}

/**
 * Moves one end of a part, keeping the part between `minLength` and `maxLength` long and inside
 * the source.
 *
 * @param part - The part.
 * @param edge - The end to move.
 * @param to - Where that end should go, in seconds.
 * @param limits - The source's length and the shortest and longest part.
 * @returns The part with that end moved as far as the limits allow.
 */
function moveEdge(
  part: Part,
  edge: Edge,
  to: number,
  limits: { duration: number; minLength: number; maxLength: number },
): Part {
  const { duration, minLength, maxLength } = limits;
  if (edge === 'start') {
    const lowest = Math.max(0, part.end - maxLength);
    const highest = part.end - minLength;
    return {
      start: tidy(Math.min(Math.max(to, lowest), Math.max(lowest, highest))),
      end: part.end,
    };
  }
  const lowest = part.start + minLength;
  const highest = Math.min(duration, part.start + maxLength);
  return {
    start: part.start,
    end: tidy(Math.min(Math.max(to, lowest), Math.max(lowest, highest))),
  };
}

/**
 * One handle: a focusable slider that a pointer drags and the arrow keys nudge.
 *
 * @param props - Its end, the part, the limits, the range's width reader and what changes.
 * @returns The handle.
 */
function Handle(props: {
  edge: Edge;
  part: Part;
  limits: { duration: number; minLength: number; maxLength: number };
  width: () => number;
  onChange: (start: number, end: number) => void;
}): JSX.Element {
  const { edge, part, limits, width, onChange } = props;
  const { duration, minLength, maxLength } = limits;
  /** The part where the drag began, or `null` when no drag is going or it is still a tap. */
  const origin = useRef<Part | null>(null);
  const moved = useRef(false);
  const { onPointerDown } = usePointerDrag({
    onStart: () => {
      origin.current = part;
      moved.current = false;
    },
    onMove: (dx) => {
      const from = origin.current;
      const span = width();
      if (!from || span <= 0 || (!moved.current && Math.abs(dx) < HANDLE_THRESHOLD)) {
        return;
      }
      moved.current = true;
      const next = moveEdge(from, edge, from[edge] + (dx / span) * duration, limits);
      onChange(next.start, next.end);
    },
    onEnd: (cancelled) => {
      const from = origin.current;
      origin.current = null;
      // A cancelled pointer puts the part back where the drag began.
      if (cancelled && from && moved.current) {
        onChange(from.start, from.end);
      }
    },
  });
  const onKeyDown = (event: KeyboardEvent): void => {
    const step = event.key === 'ArrowRight' ? KEY_STEP : event.key === 'ArrowLeft' ? -KEY_STEP : 0;
    if (step === 0) {
      return;
    }
    event.preventDefault();
    const next = moveEdge(part, edge, part[edge] + step, limits);
    onChange(next.start, next.end);
  };
  const low = edge === 'start' ? Math.max(0, part.end - maxLength) : part.start + minLength;
  const high = edge === 'start' ? part.end - minLength : Math.min(duration, part.start + maxLength);
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={edge === 'start' ? 'Start' : 'End'}
      aria-valuemin={low}
      aria-valuemax={high}
      aria-valuenow={part[edge]}
      aria-valuetext={`${String(part[edge])} seconds`}
      className="hd"
      style={{ left: `${String((part[edge] / duration) * 100)}%` }}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}

/**
 * The mockup's `.range`: a strip standing for the whole source with the chosen part lit between
 * two handles. Each handle is a slider (`Start` and `End`) with a 44 px touch area; a drag moves
 * it by the distance from where the drag began, and the arrow keys move it by half a second.
 * A part is never shorter than `minLength` or longer than `maxLength`, and stays inside the source.
 *
 * @param props - The source's length, the part's start and end (seconds into the source), the
 *   shortest and longest the part may be, and what a change does (it gets the new start and end).
 * @returns The range.
 */
export function RangeSlider(props: {
  duration: number;
  start: number;
  end: number;
  minLength: number;
  maxLength: number;
  onChange: (start: number, end: number) => void;
}): JSX.Element {
  const { duration, start, end, minLength, maxLength, onChange } = props;
  const box = useRef<HTMLDivElement>(null);
  const part = { start, end };
  const limits = { duration, minLength, maxLength };
  const width = (): number => box.current?.getBoundingClientRect().width ?? 0;
  return (
    <div className="range" ref={box} role="group" aria-label="Part to use">
      <div className="strip" aria-hidden="true">
        <div
          className="sel"
          style={{
            left: `${String((start / duration) * 100)}%`,
            width: `${String(((end - start) / duration) * 100)}%`,
          }}
        />
      </div>
      <Handle edge="start" part={part} limits={limits} width={width} onChange={onChange} />
      <Handle edge="end" part={part} limits={limits} width={width} onChange={onChange} />
    </div>
  );
}
