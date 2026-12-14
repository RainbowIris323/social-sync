import type { JSX, PointerEvent as ReactPointerEvent } from 'react';
import { formatDuration } from '../common/format';

/**
 * The timeline's ruler: a tick each second and a labelled one every five, as in the mockup. Only
 * the ticks from `from` to `to` are drawn, so a long timeline keeps a bounded number of them;
 * the ruler itself still spans the whole timeline.
 *
 * @param props - The timeline's length in seconds, the scale in pixels per second, the first
 *   and last second to draw ticks for, and the handler for a press on the ruler, which scrubs.
 * @returns The ruler.
 */
export function Ruler(props: {
  duration: number;
  scale: number;
  from: number;
  to: number;
  onPointerDown: (event: ReactPointerEvent) => void;
}): JSX.Element {
  const { duration, scale, from, to, onPointerDown } = props;
  const first = Math.max(0, Math.ceil(from));
  const last = Math.min(Math.floor(duration), Math.floor(to));
  const seconds = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
  return (
    <div
      className="ruler"
      style={{ width: duration * scale }}
      aria-hidden="true"
      onPointerDown={onPointerDown}
    >
      {seconds.map((s) => (
        <span key={s} className={s % 5 === 0 ? 'tick maj' : 'tick'} style={{ left: s * scale }}>
          {s % 5 === 0 && <i>{formatDuration(s)}</i>}
        </span>
      ))}
    </div>
  );
}
