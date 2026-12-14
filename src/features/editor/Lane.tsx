import { type CSSProperties, type JSX, type ReactNode, Fragment, useRef } from 'react';
import type { ClipRef } from '../../project/editorState';
import { formatTime } from '../common/format';
import { type DragHandlers, usePointerDrag } from './usePointerDrag';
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

/** The width of a trim handle's touch area, in CSS pixels, as `--tap`. */
const HANDLE_REACH = 44;

/**
 * How far a body drag must go before it counts as a drag and not a tap, in CSS pixels: a little
 * under the touch slop of Android (8 dp) and iOS (about 10 pt), so a tap that wobbles is a tap.
 */
const DRAG_THRESHOLD = 8;

/** How far a press on a trim handle must go before it trims, in CSS pixels. */
const HANDLE_THRESHOLD = 4;

/** What a drag tells its row: it began, it ended, or it was cancelled and must be undone. */
export type GesturePhase = 'start' | 'end' | 'cancel';

/**
 * A trim handle: an invisible 44 px touch area over one end bar of the selected clip. Dragging it
 * trims that edge by the distance moved.
 *
 * @param props - The clip, the edge, where to put it, the scale and the row's callbacks.
 * @returns The handle.
 */
function TrimHandle(props: {
  clip: LaneClip;
  edge: 'start' | 'end';
  style: CSSProperties;
  pxPerSecond: number;
  onTrim: (ref: ClipRef, edge: 'start' | 'end', deltaSeconds: number) => void;
  onGesture: (phase: GesturePhase) => void;
}): JSX.Element {
  const { clip, edge, style, pxPerSecond, onTrim, onGesture } = props;
  /** Whether the press has moved past a tap, so the gesture is open. */
  const opened = useRef(false);
  const handlers: DragHandlers = {
    onStart: () => {
      opened.current = false;
    },
    onMove: (dx) => {
      if (!opened.current) {
        if (Math.abs(dx) < HANDLE_THRESHOLD) {
          return;
        }
        opened.current = true;
        onGesture('start');
      }
      onTrim(clip.ref, edge, dx / pxPerSecond);
    },
    onEnd: (cancelled) => {
      if (opened.current) {
        opened.current = false;
        onGesture(cancelled ? 'cancel' : 'end');
      }
    },
  };
  const { onPointerDown } = usePointerDrag(handlers);
  return (
    <button
      type="button"
      className={`trim ${edge}`}
      style={style}
      aria-label={`Trim ${edge} of ${clip.label}`}
      onPointerDown={onPointerDown}
    />
  );
}

/**
 * One clip: a button that selects it, and, when selected on a row whose clips move, a body that
 * drags it along the timeline.
 *
 * @param props - The clip, its look and what tapping and dragging do.
 * @returns The clip.
 */
function ClipButton(props: {
  clip: LaneClip;
  name: string;
  kindClass: string;
  style: CSSProperties;
  selected: boolean;
  draggable: boolean;
  pxPerSecond: number;
  onSelect: (ref: ClipRef | null) => void;
  onMove: (ref: ClipRef, deltaSeconds: number) => void;
  onGesture: (phase: GesturePhase) => void;
}): JSX.Element {
  const { clip, name, kindClass, style, selected: isSelected, draggable, pxPerSecond } = props;
  const { onSelect, onMove, onGesture } = props;
  /** Whether the last press became a drag, so the click that follows it is not a tap. */
  const dragged = useRef(false);
  /** Whether the gesture has opened, which it does once the press has moved past a tap. */
  const opened = useRef(false);
  const { onPointerDown } = usePointerDrag({
    onStart: () => {
      opened.current = false;
    },
    onMove: (dx) => {
      if (!opened.current) {
        if (Math.abs(dx) < DRAG_THRESHOLD) {
          return;
        }
        opened.current = true;
        dragged.current = true;
        onGesture('start');
      }
      onMove(clip.ref, dx / pxPerSecond);
    },
    onEnd: (cancelled) => {
      if (opened.current) {
        opened.current = false;
        onGesture(cancelled ? 'cancel' : 'end');
      }
    },
  });
  const classes = ['clip', kindClass];
  if (isSelected) {
    classes.push('sel');
  }
  if (isSelected && draggable) {
    classes.push('mv');
  }
  return (
    <button
      type="button"
      className={classes.join(' ')}
      data-subrow={clip.subRow}
      style={style}
      aria-label={`${name}: ${clip.label}, ${formatTime(clip.start)} to ${formatTime(clip.end)}`}
      aria-pressed={isSelected}
      onPointerDown={(event) => {
        dragged.current = false;
        if (isSelected && draggable) {
          onPointerDown(event);
        }
      }}
      onClick={() => {
        if (dragged.current) {
          dragged.current = false;
          return;
        }
        onSelect(isSelected ? null : clip.ref);
      }}
    >
      <span>{clip.label}</span>
    </button>
  );
}

/**
 * One timeline row: its clips drawn to scale. Tapping a clip selects it and tapping it again
 * clears the selection; tapping an empty part of the row clears the selection and seeks there.
 * The selected clip has a trim handle at each end when `trimmable`, and, when `movable`, can be
 * dragged by its body. A drag is one gesture: `onGesture('start')`, the moves, `onGesture('end')`.
 *
 * @param props - The row's name and kind, its clips, how many sub-rows it has, the scale, the
 *   selected clip, whether its clips can be trimmed and moved, and what selecting, seeking,
 *   trimming and moving do, and what stands after the clips (the Video row's Add video button).
 *   `onTrim` and `onMove` give the distance from where the drag began.
 * @returns The row.
 */
export function Lane(props: {
  name: string;
  kind: LaneKind;
  clips: readonly LaneClip[];
  subRows: number;
  pxPerSecond: number;
  selected: ClipRef | null;
  trimmable: boolean;
  movable: boolean;
  onSelect: (ref: ClipRef | null) => void;
  onSeek: (time: number) => void;
  onTrim: (ref: ClipRef, edge: 'start' | 'end', deltaSeconds: number) => void;
  onMove: (ref: ClipRef, deltaSeconds: number) => void;
  onGesture: (phase: GesturePhase) => void;
  children?: ReactNode;
}): JSX.Element {
  const { name, kind, clips, subRows, pxPerSecond, selected, trimmable, movable } = props;
  const { onSelect, onSeek, onTrim, onMove, onGesture } = props;
  const kindClass = KIND_CLASS[kind];
  const stacked = subRows > 1;
  return (
    <div
      className={`lane ${kindClass}`}
      role="group"
      aria-label={name}
      style={stacked ? { height: `calc(var(--th) * ${String(subRows)})` } : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onSelect(null);
          onSeek((event.clientX - event.currentTarget.getBoundingClientRect().left) / pxPerSecond);
        }
      }}
    >
      {clips.map((clip) => {
        const isSelected = sameClip(clip.ref, selected);
        const left = clip.start * pxPerSecond;
        const width = Math.max(6, (clip.end - clip.start) * pxPerSecond - 2);
        const vertical: CSSProperties = stacked
          ? {
              top: `calc(var(--th) * ${String(clip.subRow)} + 4px)`,
              bottom: 'auto',
              height: 'calc(var(--th) - 8px)',
            }
          : {};
        // The handles are --tap tall, centred on the clip's row, whatever the clip's own height.
        const handleVertical: CSSProperties = stacked
          ? {
              top: `calc(var(--th) * ${String(clip.subRow)} + (var(--th) - var(--tap)) / 2)`,
            }
          : {};
        const key = clipKey(clip.ref);
        // The touch area reaches 22 px beyond the end and up to 22 px (a third of a short clip)
        // inside it, so the two never cover the whole clip.
        const reach = HANDLE_REACH / 2;
        const inside = Math.min(reach, width / 3);
        return (
          <Fragment key={key}>
            <ClipButton
              clip={clip}
              name={name}
              kindClass={kindClass}
              style={{ ...vertical, left, width }}
              selected={isSelected}
              draggable={movable}
              pxPerSecond={pxPerSecond}
              onSelect={onSelect}
              onMove={onMove}
              onGesture={onGesture}
            />
            {isSelected && trimmable && (
              <>
                <TrimHandle
                  clip={clip}
                  edge="start"
                  style={{ ...handleVertical, left: left - reach, width: reach + inside }}
                  pxPerSecond={pxPerSecond}
                  onTrim={onTrim}
                  onGesture={onGesture}
                />
                <TrimHandle
                  clip={clip}
                  edge="end"
                  style={{ ...handleVertical, left: left + width - inside, width: reach + inside }}
                  pxPerSecond={pxPerSecond}
                  onTrim={onTrim}
                  onGesture={onGesture}
                />
              </>
            )}
          </Fragment>
        );
      })}
      {props.children}
    </div>
  );
}
