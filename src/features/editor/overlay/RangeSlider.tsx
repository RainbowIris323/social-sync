import {
  type CSSProperties,
  type JSX,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { HANDLE_THRESHOLD } from '../dragThresholds';
import { usePointerDrag } from '../usePointerDrag';
import {
  type Edge,
  edgeRange,
  handleAreas,
  type Limits,
  moveEdge,
  type Part,
  tidy,
  TAP,
} from './rangeMath';
import './RangeSlider.css';

/** How far an arrow key moves a handle, in seconds. */
const KEY_STEP = 0.5;

/** The step each key takes; `Home` and `End` go to the ends of what is allowed. */
const KEY_MOVES: Readonly<Record<string, number>> = {
  ArrowRight: KEY_STEP,
  ArrowUp: KEY_STEP,
  ArrowLeft: -KEY_STEP,
  ArrowDown: -KEY_STEP,
  Home: -Infinity,
  End: Infinity,
};

/**
 * One handle: a focusable slider that a pointer drags and the keys move. A drag moves only its
 * own end, from where that end was when the drag began; the other end is read as it is now, so a
 * finger on each handle does not undo the other.
 *
 * @param props - Its end, the part, the limits, the range's width reader, its touch area and what changes.
 * @returns The handle.
 */
function Handle(props: {
  edge: Edge;
  part: Part;
  limits: Limits;
  width: () => number;
  area: CSSProperties;
  onChange: (start: number, end: number) => void;
}): JSX.Element {
  const { edge, part, limits, width, area, onChange } = props;
  const { duration } = limits;
  /** Where this handle's end was when its drag began. */
  const origin = useRef<number | null>(null);
  const moved = useRef(false);
  const { onPointerDown } = usePointerDrag({
    onStart: () => {
      origin.current = part[edge];
      moved.current = false;
    },
    onMove: (dx) => {
      const from = origin.current;
      const span = width();
      if (from === null || span <= 0 || (!moved.current && Math.abs(dx) < HANDLE_THRESHOLD)) {
        return;
      }
      moved.current = true;
      const next = moveEdge(part, edge, from + (dx / span) * duration, limits);
      onChange(next.start, next.end);
    },
    onEnd: (cancelled) => {
      const from = origin.current;
      origin.current = null;
      // A cancelled pointer puts this end back where its drag began.
      if (cancelled && from !== null && moved.current) {
        onChange(edge === 'start' ? from : part.start, edge === 'end' ? from : part.end);
      }
    },
  });
  const onKeyDown = (event: KeyboardEvent): void => {
    const step = KEY_MOVES[event.key];
    if (step === undefined) {
      return;
    }
    event.preventDefault();
    const next = moveEdge(
      part,
      edge,
      step === Infinity || step === -Infinity ? step : part[edge] + step,
      limits,
    );
    onChange(next.start, next.end);
  };
  const { low, high } = edgeRange(part, edge, limits);
  const value = tidy(part[edge]);
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={edge === 'start' ? 'Start' : 'End'}
      aria-valuemin={low}
      aria-valuemax={high}
      aria-valuenow={value}
      aria-valuetext={`${String(value)} seconds`}
      className="hd"
      style={area}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}

/**
 * The mockup's `.range`: a strip standing for the whole source with the chosen part lit between
 * two handles. Each handle is a slider (`Start` and `End`) with a 44 px touch area (kept apart
 * when the handles are close, see `handleAreas`); a drag moves
 * it by the distance from where the drag began, the arrow keys move it by half a second, and
 * Home and End take it as far as is allowed.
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
  /** The range's width, once measured; the touch areas are placed from it. */
  const [span, setSpan] = useState(0);
  useEffect(() => {
    const measure = (): void => {
      setSpan(width());
    };
    measure();
    if (typeof ResizeObserver === 'undefined' || !box.current) {
      return undefined;
    }
    const watcher = new ResizeObserver(measure);
    watcher.observe(box.current);
    return () => {
      watcher.disconnect();
    };
  }, []);
  const areas = handleAreas((start / duration) * span, (end / duration) * span);
  /** A handle's touch area: placed in pixels once the width is known, otherwise centred. */
  const areaStyle = (edge: Edge): CSSProperties => {
    const value = edge === 'start' ? start : end;
    if (span <= 0) {
      return {
        left: `${String((value / duration) * 100)}%`,
        marginLeft: -TAP / 2,
        '--line': `${String(TAP / 2)}px`,
      } as CSSProperties;
    }
    const area = areas[edge];
    return { left: area.left, '--line': `${String(area.line)}px` } as CSSProperties;
  };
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
      <Handle
        edge="start"
        part={part}
        limits={limits}
        width={width}
        area={areaStyle('start')}
        onChange={onChange}
      />
      <Handle
        edge="end"
        part={part}
        limits={limits}
        width={width}
        area={areaStyle('end')}
        onChange={onChange}
      />
    </div>
  );
}
