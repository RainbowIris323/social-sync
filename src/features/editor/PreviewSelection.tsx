import { type JSX, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { Rect } from '../../project/geometry';
import { overlaysAt, moveFrame, resizeFrame } from '../../project/items';
import type { TextItem } from '../../project/schema';
import { holdsGesture } from './clipActions';
import { canvasScale, clientToCanvas } from './canvasMath';
import { setTimelineDragging } from './dragState';
import { useEditorContext } from './EditorContext';
import { hitTest } from './hitTest';
import { usePreviewSnapshot } from './previewSnapshot';
import { type BoxGesturePhase, SelectionBox } from './SelectionBox';
import { textBoxOf } from './text/measure';

/**
 * Selecting on the preview: a tap picks what is under it, and the selected overlay or free text
 * gets a box to move and resize it by while it is showing at the playhead. It sits over the canvas
 * element and follows the canvas's size on screen.
 *
 * @param props - The canvas element, to measure.
 * @returns The layer: a tap target and, when it applies, the box.
 */
export function PreviewSelection(props: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
}): JSX.Element | null {
  const { canvasRef } = props;
  const { project, selection, select, sheet, player } = useEditorContext();
  /** The canvas's width on screen, in CSS pixels; 0 until it has been measured. */
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return undefined;
    }
    const measure = (): void => {
      setWidth(canvas.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => {
      observer.disconnect();
    };
  }, [canvasRef]);

  // A drag cut short by this layer going away must not block the shortcuts.
  useEffect(
    () => () => {
      setTimelineDragging(false);
    },
    [],
  );

  const onTap = useCallback(
    (clientX: number, clientY: number): void => {
      const canvas = canvasRef.current;
      // A sheet that holds a gesture edits the selected item; what is selected does not change
      // under it.
      if (!canvas || width === 0 || holdsGesture(sheet)) {
        return;
      }
      const { left, top } = canvas.getBoundingClientRect();
      const point = clientToCanvas(clientX, clientY, { left, top, width });
      select(hitTest(project, player.getSnapshot().time, point, textBoxOf));
    },
    [canvasRef, width, sheet, select, project, player],
  );

  const selected = selection?.track === 'overlay' || selection?.track === 'text' ? selection : null;
  return (
    <div
      className="canvas-tap"
      onClick={(event) => {
        onTap(event.clientX, event.clientY);
      }}
    >
      {selected?.track === 'overlay' && width > 0 && (
        <OverlayBox key={selected.id} id={selected.id} width={width} />
      )}
      {selected?.track === 'text' && width > 0 && (
        <TextBox key={selected.id} id={selected.id} width={width} />
      )}
    </div>
  );
}

/**
 * The gesture of dragging a selection box, for the overlay and text boxes alike. It keeps the value
 * at the start of the drag, which every move is applied to; opens one editor gesture per drag
 * (unless a sheet already holds one, which then covers it); and restores the start value when the
 * drag is cancelled: by `gestureCancel` when the drag has its own gesture, by one edit when the
 * sheet's gesture stays open.
 *
 * @param args - What is being dragged now, and how to put a value back.
 * @returns The value at the start of the drag (`null` when none is going) and the box's `onGesture`.
 */
function useBoxDrag<T>(args: { value: T | undefined; restore: (value: T) => void }): {
  start: RefObject<T | null>;
  onGesture: (phase: BoxGesturePhase) => void;
} {
  const { value, restore } = args;
  const { dispatch, sheet } = useEditorContext();
  const start = useRef<T | null>(null);
  /** Whether the sheet's gesture covers the drag in progress. */
  const covered = useRef(false);
  const onGesture = useCallback(
    (phase: BoxGesturePhase): void => {
      if (phase === 'start') {
        start.current = value ?? null;
        covered.current = holdsGesture(sheet);
        setTimelineDragging(true);
        if (!covered.current) {
          dispatch({ type: 'gestureStart' });
        }
        return;
      }
      setTimelineDragging(false);
      if (covered.current) {
        // The sheet's own gesture stays open: put the value back by an edit inside it.
        if (phase === 'cancel' && start.current !== null) {
          restore(start.current);
        }
      } else {
        dispatch({ type: phase === 'end' ? 'gestureEnd' : 'gestureCancel' });
      }
      start.current = null;
    },
    [value, sheet, dispatch, restore],
  );
  return { start, onGesture };
}

/**
 * The box of the selected overlay, shown only while the overlay is active at the playhead. This
 * leaf follows the playhead frame by frame, so nothing above it does.
 *
 * @param props - The overlay's id and the preview's width on screen.
 * @returns The box, or nothing.
 */
function OverlayBox(props: { id: string; width: number }): JSX.Element | null {
  const { id, width } = props;
  const { project, dispatch, player } = useEditorContext();
  const { time } = usePreviewSnapshot(player);
  const frame = overlaysAt(project.overlays, time).find((o) => o.id === id)?.frame;

  const update = useCallback(
    (to: Rect): void => {
      dispatch({ type: 'edit', action: { type: 'updateOverlay', id, patch: { frame: to } } });
    },
    [dispatch, id],
  );
  const { start, onGesture } = useBoxDrag({ value: frame, restore: update });

  if (!frame) {
    return null;
  }
  return (
    <SelectionBox
      frame={frame}
      scale={canvasScale(width)}
      corners
      onMove={(dx, dy) => {
        if (start.current) {
          update(moveFrame(start.current, dx, dy));
        }
      }}
      onResize={(corner, dx) => {
        if (start.current) {
          update(resizeFrame(start.current, corner, dx));
        }
      }}
      onGesture={onGesture}
    />
  );
}

/** What a free text's drag starts from: its place and size, and the width of its box then. */
interface TextStart {
  center: TextItem['center'];
  scale: number;
  width: number;
}

/**
 * The box of the selected free text, shown only while the text is showing at the playhead. A move
 * drags its centre; a corner scales it about its centre, by the factor `(width + 2 × dx) / width`
 * for an outward distance `dx`, from the width and scale at the start of the drag. The model keeps
 * the centre on the canvas and the scale in range. Titles are not given a box.
 *
 * @param props - The text's id and the preview's width on screen.
 * @returns The box, or nothing.
 */
function TextBox(props: { id: string; width: number }): JSX.Element | null {
  const { id, width } = props;
  const { project, dispatch, player } = useEditorContext();
  const { time } = usePreviewSnapshot(player);
  const text = project.texts.find(
    (t) => t.id === id && t.role === 'text' && t.start <= time && time < t.end,
  );
  const frame = text && textBoxOf(text);
  const begin: TextStart | undefined = text &&
    frame && { center: text.center, scale: text.scale, width: frame.width };

  const update = useCallback(
    (patch: Partial<Pick<TextItem, 'center' | 'scale'>>): void => {
      dispatch({ type: 'edit', action: { type: 'updateText', id, patch } });
    },
    [dispatch, id],
  );
  const restore = useCallback(
    (from: TextStart): void => {
      update({ center: from.center, scale: from.scale });
    },
    [update],
  );
  const { start, onGesture } = useBoxDrag({ value: begin, restore });

  if (!frame) {
    return null;
  }
  return (
    <SelectionBox
      frame={frame}
      scale={canvasScale(width)}
      corners
      onMove={(dx, dy) => {
        if (start.current) {
          update({ center: { x: start.current.center.x + dx, y: start.current.center.y + dy } });
        }
      }}
      onResize={(corner, dx) => {
        const from = start.current;
        if (from && from.width > 0) {
          const outward = corner === 'nw' || corner === 'sw' ? -dx : dx;
          update({ scale: (from.scale * (from.width + 2 * outward)) / from.width });
        }
      }}
      onGesture={onGesture}
    />
  );
}
