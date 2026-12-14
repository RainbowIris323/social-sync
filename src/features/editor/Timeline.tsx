import {
  type JSX,
  memo,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PreviewPlayer } from '../../engine/previewPlayer';
import type { ClipRef, EditAction } from '../../project/edits';
import { packRows } from '../../project/items';
import type { Project } from '../../project/schema';
import { totalDuration } from '../../project/timeline';
import { pxPerSecond } from '../common/format';
import { Icon, type IconName } from '../common/Icon';
import { ADD_VIDEO_GAP, ADD_VIDEO_WIDTH, AddVideoButton } from './AddVideo';
import { clipRange, holdsGesture, overlayRowName } from './clipActions';
import { useEditorContext } from './EditorContext';
import { setTimelineDragging } from './dragState';
import { Lane, type GesturePhase, type LaneClip, type LaneKind } from './Lane';
import { usePreviewSnapshot } from './previewSnapshot';
import { Ruler } from './Ruler';
import { usePointerDrag } from './usePointerDrag';
import './Timeline.css';

/** The space kept after the last second, as in the mockup, in CSS pixels. */
const END_PADDING = 24;

/** How close the playhead may come to the right edge while playing before the row scrolls. */
const FOLLOW_MARGIN = 40;

/** The scroll position is followed in steps of this many CSS pixels, to redraw the ticks seldom. */
const SCROLL_STEP = 256;

/** How far beyond the part in view ruler ticks are drawn, in CSS pixels, each side. */
const TICK_MARGIN = 512;

/** One row of the timeline. */
interface Row {
  /** Its name, from `clipActions`. */
  name: string;
  /** Its kind. */
  kind: LaneKind;
  /** Its clips. */
  clips: LaneClip[];
  /** How many sub-rows it has: 1, or more for overlapping text. */
  subRows: number;
}

/** The icon at the head of each kind of row. */
const ROW_ICON: Readonly<Record<LaneKind, IconName>> = {
  video: 'cam',
  overlay: 'overlay',
  text: 'text',
  music: 'music',
};

/** The class of each kind of row head, which sets its colour as the row's. */
const HEAD_CLASS: Readonly<Record<LaneKind, string>> = {
  video: 'v',
  overlay: 'o',
  text: 't',
  music: 'm',
};

/**
 * Lays a project out as timeline rows: Video; one row per overlay layer from the highest in use
 * down to layer 0 (so "Overlay 1" is always there, and an unused layer under a used one keeps its
 * empty row); then Text, with a sub-row per level where text clips overlap; then Music, when the project has any.
 *
 * @param project - The project.
 * @returns The rows, top to bottom.
 */
function rowsOf(project: Project): Row[] {
  const clip = (ref: LaneClip['ref'], subRow = 0): LaneClip[] => {
    const range = clipRange(project, ref);
    return range ? [{ ref, start: range.start, end: range.end, label: range.label, subRow }] : [];
  };
  const rows: Row[] = [
    {
      name: 'Video',
      kind: 'video',
      clips: project.segments.flatMap((_, index) => clip({ track: 'video', index })),
      subRows: 1,
    },
  ];
  const highest = Math.max(0, ...project.overlays.map((o) => o.layer));
  for (let layer = highest; layer >= 0; layer -= 1) {
    rows.push({
      name: overlayRowName(layer),
      kind: 'overlay',
      clips: project.overlays
        .filter((o) => o.layer === layer)
        .flatMap((o) => clip({ track: 'overlay', id: o.id })),
      subRows: 1,
    });
  }
  const levels = packRows(project.texts);
  rows.push({
    name: 'Text',
    kind: 'text',
    clips: project.texts.flatMap((t, i) => clip({ track: 'text', id: t.id }, levels[i] ?? 0)),
    subRows: Math.max(1, ...levels.map((level) => level + 1)),
  });
  if (project.music.length > 0) {
    rows.push({
      name: 'Music',
      kind: 'music',
      clips: project.music.flatMap((m) => clip({ track: 'music', id: m.id })),
      subRows: 1,
    });
  }
  return rows;
}

/** The rows and the ruler, re-rendered only when their own props change. */
const MemoLane = memo(Lane);
const MemoRuler = memo(Ruler);

/**
 * The playhead line, and the follow-scroll that keeps it in view while the preview plays. It alone
 * reads the preview frame by frame, so playback re-renders it and not the rows.
 *
 * @param props - The player, the scale, and what keeps a playhead position in view.
 * @returns The line.
 */
function Playhead(props: {
  player: PreviewPlayer;
  scale: number;
  follow: (x: number) => void;
}): JSX.Element {
  const { player, scale, follow } = props;
  const { time, playing } = usePreviewSnapshot(player);
  const x = time * scale;
  useEffect(() => {
    if (playing) {
      follow(x);
    }
  }, [x, playing, follow]);
  return <div className="ph" style={{ left: x }} />;
}

/**
 * The timeline: row heads, the ruler, the rows with their clips drawn to scale, and the playhead,
 * which stays in view while the preview plays. Dragging on the ruler scrubs. The selected clip
 * can be trimmed by its handles, and an overlay or text moved by its body; each drag is one undo
 * step, and a Video trim always starts again from the project as it was when the drag began, so
 * items rippled away by it come back when the handle moves back. While a sheet that holds a
 * gesture is open, clips can be selected but not trimmed or moved.
 *
 * @returns The timeline.
 */
export function Timeline(): JSX.Element {
  const { project, player, selection, select, dispatch, sheet } = useEditorContext();
  const locked = holdsGesture(sheet);
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    const element = scroller.current;
    if (!element || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const duration = totalDuration(project.segments);
  // The scale follows the length, so a trim would rescale the timeline under the finger. It is
  // held from the start of a drag to its end.
  const [held, setHeld] = useState<number | null>(null);
  const fitted = pxPerSecond(Math.max(0, width - END_PADDING - ADD_VIDEO_WIDTH), duration);
  const scale = held ?? fitted;
  // Ticks for the part in view and a margin each side, from the scroll position in steps.
  const from = (left - TICK_MARGIN) / scale;
  const to = (left + SCROLL_STEP + width + TICK_MARGIN) / scale;
  const rows = useMemo(() => rowsOf(project), [project]);
  const addVideo = useMemo(
    () => <AddVideoButton left={duration * scale + ADD_VIDEO_GAP} />,
    [duration, scale],
  );
  const follow = useCallback((x: number): void => {
    const element = scroller.current;
    if (!element) {
      return;
    }
    if (x > element.scrollLeft + element.clientWidth - FOLLOW_MARGIN || x < element.scrollLeft) {
      element.scrollLeft = x - FOLLOW_MARGIN;
    }
  }, []);

  // A drag cut short by the timeline going away must not block the shortcuts.
  useEffect(
    () => () => {
      setTimelineDragging(false);
    },
    [],
  );

  /** The project as it was when the open drag began; trims and moves are measured from it. */
  const baseline = useRef<Project>(project);

  /** Moves the playhead, kept inside the timeline. */
  const seek = useCallback(
    (time: number): void => {
      player.seek(Math.max(0, Math.min(time, duration)));
    },
    [player, duration],
  );

  // Scrubbing: the playhead follows the pointer along the ruler. The pointer maths use the
  // scroll container's geometry, not the ticks drawn.
  const scrubOrigin = useRef(0);
  const scrub = usePointerDrag({
    onStart: () => {
      player.pause();
      seek(scrubOrigin.current / scale);
    },
    onMove: (dx) => {
      seek((scrubOrigin.current + dx) / scale);
    },
  });
  const scrubFrom = scrub.onPointerDown;
  const onRulerDown = useCallback(
    (event: ReactPointerEvent): void => {
      const element = scroller.current;
      if (!element) {
        return;
      }
      scrubOrigin.current =
        event.clientX - element.getBoundingClientRect().left + element.scrollLeft;
      scrubFrom(event);
    },
    [scrubFrom],
  );

  const onGesture = useCallback(
    (phase: GesturePhase): void => {
      if (phase === 'start') {
        baseline.current = project;
        setHeld(scale);
        setTimelineDragging(true);
        dispatch({ type: 'gestureStart' });
      } else {
        // A cancelled drag puts the project back as it was; a finished one keeps its change.
        dispatch({ type: phase === 'end' ? 'gestureEnd' : 'gestureCancel' });
        setHeld(null);
        setTimelineDragging(false);
      }
    },
    [project, scale, dispatch, setHeld],
  );
  /** Applies an edit to the project as it was when the drag began. */
  const editFromStart = useCallback(
    (action: EditAction): void => {
      dispatch({ type: 'gestureCancel' });
      dispatch({ type: 'gestureStart' });
      dispatch({ type: 'edit', action });
    },
    [dispatch],
  );
  const onTrim = useCallback(
    (ref: ClipRef, edge: 'start' | 'end', deltaSeconds: number): void => {
      const base = baseline.current;
      if (ref.track === 'video') {
        const segment = base.segments[ref.index];
        if (segment) {
          const from = edge === 'start' ? segment.sourceStart : segment.sourceEnd;
          editFromStart({ type: 'trim', index: ref.index, edge, sourceTime: from + deltaSeconds });
        }
        return;
      }
      const range = clipRange(base, ref);
      if (range) {
        const from = edge === 'start' ? range.start : range.end;
        editFromStart({ type: 'trimItem', target: ref, edge, time: from + deltaSeconds });
      }
    },
    [editFromStart],
  );
  const onMove = useCallback(
    (ref: ClipRef, deltaSeconds: number): void => {
      const range = ref.track === 'video' ? null : clipRange(baseline.current, ref);
      if (ref.track !== 'video' && range) {
        editFromStart({ type: 'moveItem', target: ref, start: range.start + deltaSeconds });
      }
    },
    [editFromStart],
  );

  return (
    <div className="tl" role="group" aria-label="Timeline">
      <div className="heads" aria-hidden="true">
        {rows.map((row) => (
          <div
            key={row.name}
            className={`head ${HEAD_CLASS[row.kind]}`}
            style={
              row.subRows > 1 ? { height: `calc(var(--th) * ${String(row.subRows)})` } : undefined
            }
          >
            <Icon name={ROW_ICON[row.kind]} />
            <span>{row.name}</span>
          </div>
        ))}
      </div>
      <div
        className="scr"
        ref={scroller}
        onScroll={(event) => {
          setLeft(Math.floor(event.currentTarget.scrollLeft / SCROLL_STEP) * SCROLL_STEP);
        }}
      >
        <div className="lanes" style={{ width: duration * scale + END_PADDING + ADD_VIDEO_WIDTH }}>
          <MemoRuler
            duration={duration}
            scale={scale}
            from={from}
            to={to}
            onPointerDown={onRulerDown}
          />
          {rows.map((row) => (
            <MemoLane
              key={row.name}
              name={row.name}
              kind={row.kind}
              clips={row.clips}
              subRows={row.subRows}
              pxPerSecond={scale}
              selected={selection}
              trimmable={!locked}
              movable={!locked && row.kind !== 'video'}
              onSelect={select}
              onSeek={seek}
              onTrim={onTrim}
              onMove={onMove}
              onGesture={onGesture}
            >
              {row.kind === 'video' ? addVideo : null}
            </MemoLane>
          ))}
          <Playhead player={player} scale={scale} follow={follow} />
        </div>
      </div>
    </div>
  );
}
