import type { CSSProperties, JSX } from 'react';
import type { ClipRef } from '../../project/editorState';
import { formatTime } from '../common/format';
import './Lane.css';

/** One clip on a timeline row. */
export interface LaneClip {
  /** The clip. */
  ref: ClipRef;
  /** Where it starts on the timeline, in seconds. */
  start: number;
  /** Where it ends on the timeline, in seconds. */
  end: number;
  /** Its label, from `clipRange`. */
  label: string;
  /** Its sub-row: 0, except for text clips that overlap in time (`packRows`). */
  subRow: number;
}

/** The kind of a row, which sets its colour and clip style. */
export type LaneKind = 'video' | 'overlay' | 'text';

/** The class of each kind of row and its clips, as in the mockup. */
const KIND_CLASS: Readonly<Record<LaneKind, string>> = { video: 'v', overlay: 'o', text: 't' };

/**
 * Tells whether two clip references name the same clip.
 *
 * @param a - One reference.
 * @param b - The other, or `null`.
 * @returns Whether they are the same clip.
 */
function sameClip(a: ClipRef, b: ClipRef | null): boolean {
  if (b?.track !== a.track) {
    return false;
  }
  if (a.track === 'video') {
    return b.track === 'video' && a.index === b.index;
  }
  return b.track !== 'video' && a.id === b.id;
}

/**
 * A key for a clip, unique within its row.
 *
 * @param ref - The clip.
 * @returns The key.
 */
function clipKey(ref: ClipRef): string {
  return ref.track === 'video' ? `v${String(ref.index)}` : ref.id;
}

/**
 * One timeline row: its clips drawn to scale. Tapping a clip selects it. Trimming and moving
 * are added by the timeline editing step.
 *
 * @param props - The row's name and kind, its clips, how many sub-rows it has, the scale, the
 *   selected clip and what selecting does.
 * @returns The row.
 */
export function Lane(props: {
  name: string;
  kind: LaneKind;
  clips: readonly LaneClip[];
  subRows: number;
  pxPerSecond: number;
  selected: ClipRef | null;
  onSelect: (ref: ClipRef | null) => void;
}): JSX.Element {
  const { name, kind, clips, subRows, pxPerSecond, selected, onSelect } = props;
  const kindClass = KIND_CLASS[kind];
  const stacked = subRows > 1;
  return (
    <div
      className={`lane ${kindClass}`}
      role="group"
      aria-label={name}
      style={stacked ? { height: `calc(var(--th) * ${String(subRows)})` } : undefined}
    >
      {clips.map((clip) => {
        const isSelected = sameClip(clip.ref, selected);
        const style: CSSProperties = {
          left: clip.start * pxPerSecond,
          width: Math.max(6, (clip.end - clip.start) * pxPerSecond - 2),
        };
        if (stacked) {
          style.top = `calc(var(--th) * ${String(clip.subRow)} + 4px)`;
          style.bottom = 'auto';
          style.height = 'calc(var(--th) - 8px)';
        }
        return (
          <button
            key={clipKey(clip.ref)}
            type="button"
            className={isSelected ? `clip ${kindClass} sel` : `clip ${kindClass}`}
            data-subrow={clip.subRow}
            style={style}
            aria-label={`${name}: ${clip.label}, ${formatTime(clip.start)} to ${formatTime(clip.end)}`}
            aria-pressed={isSelected}
            onClick={() => {
              onSelect(clip.ref);
            }}
          >
            <span>{clip.label}</span>
          </button>
        );
      })}
    </div>
  );
}
