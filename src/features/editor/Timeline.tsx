import { type JSX, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PreviewPlayer } from '../../engine/previewPlayer';
import { packRows } from '../../project/items';
import type { Project } from '../../project/schema';
import { totalDuration } from '../../project/timeline';
import { pxPerSecond } from '../common/format';
import { Icon, type IconName } from '../common/Icon';
import { clipRange, overlayRowName } from './clipActions';
import { useEditorContext } from './EditorContext';
import { Lane, type LaneClip, type LaneKind } from './Lane';
import { usePreviewSnapshot } from './previewSnapshot';
import { Ruler } from './Ruler';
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
};

/** The class of each kind of row head, which sets its colour as the row's. */
const HEAD_CLASS: Readonly<Record<LaneKind, string>> = { video: 'v', overlay: 'o', text: 't' };

/**
 * Lays a project out as timeline rows: Video; one row per overlay layer from the highest in use
 * down to layer 0 (so "Overlay 1" is always there, and an unused layer under a used one keeps its
 * empty row); then Text, with a sub-row per level where text clips overlap.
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
 * which stays in view while the preview plays.
 *
 * @returns The timeline.
 */
export function Timeline(): JSX.Element {
  const { project, player, selection, select } = useEditorContext();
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
  const scale = pxPerSecond(Math.max(0, width - END_PADDING), duration);
  // Ticks for the part in view and a margin each side, from the scroll position in steps.
  const from = (left - TICK_MARGIN) / scale;
  const to = (left + SCROLL_STEP + width + TICK_MARGIN) / scale;
  const rows = useMemo(() => rowsOf(project), [project]);
  const follow = useCallback((x: number): void => {
    const element = scroller.current;
    if (!element) {
      return;
    }
    if (x > element.scrollLeft + element.clientWidth - FOLLOW_MARGIN || x < element.scrollLeft) {
      element.scrollLeft = x - FOLLOW_MARGIN;
    }
  }, []);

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
        <div className="lanes" style={{ width: duration * scale + END_PADDING }}>
          <MemoRuler duration={duration} scale={scale} from={from} to={to} />
          {rows.map((row) => (
            <MemoLane
              key={row.name}
              name={row.name}
              kind={row.kind}
              clips={row.clips}
              subRows={row.subRows}
              pxPerSecond={scale}
              selected={selection}
              onSelect={select}
            />
          ))}
          <Playhead player={player} scale={scale} follow={follow} />
        </div>
      </div>
    </div>
  );
}
