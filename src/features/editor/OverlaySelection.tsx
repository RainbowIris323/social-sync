import { type JSX, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { Rect } from '../../project/geometry';
import { overlaysAt, moveFrame, resizeFrame } from '../../project/items';
import { holdsGesture } from './clipActions';
import { canvasScale, clientToCanvas } from './canvasMath';
import { setTimelineDragging } from './dragState';
import { useEditorContext } from './EditorContext';
import { hitTest } from './hitTest';
import { usePreviewSnapshot } from './previewSnapshot';
import { type BoxGesturePhase, SelectionBox } from './SelectionBox';

/** Where text sits on the canvas. Text cannot be hit until it is drawn and moved (Task 10). */
const NO_TEXT_BOX = (): Rect => ({ x: 0, y: 0, width: 0, height: 0 });

/**
 * Selecting on the preview: a tap picks what is under it, and the selected overlay gets a box to
 * move and resize it by while it is showing at the playhead. It sits over the canvas element and
 * follows the canvas's size on screen.
 *
 * @param props - The canvas element, to measure.
 * @returns The layer: a tap target and, when it applies, the box.
 */
export function OverlaySelection(props: {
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
      select(hitTest(project, player.getSnapshot().time, point, NO_TEXT_BOX));
    },
    [canvasRef, width, sheet, select, project, player],
  );

  const selected = selection?.track === 'overlay' ? selection : null;
  return (
    <div
      className="canvas-tap"
      onClick={(event) => {
        onTap(event.clientX, event.clientY);
      }}
    >
      {selected && width > 0 && <OverlayBox key={selected.id} id={selected.id} width={width} />}
    </div>
  );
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
  const { project, dispatch, sheet, player } = useEditorContext();
  const { time } = usePreviewSnapshot(player);
  const overlay = overlaysAt(project.overlays, time).find((o) => o.id === id);
  /** The frame when the drag began; every move applies its distance to this. */
  const start = useRef<Rect | null>(null);
  /** Whether the sheet's gesture covers the drag in progress. */
  const covered = useRef(false);
  const frame = overlay?.frame;

  const update = useCallback(
    (to: Rect): void => {
      dispatch({ type: 'edit', action: { type: 'updateOverlay', id, patch: { frame: to } } });
    },
    [dispatch, id],
  );
  const onGesture = useCallback(
    (phase: BoxGesturePhase): void => {
      if (phase === 'start') {
        start.current = frame ?? null;
        covered.current = holdsGesture(sheet);
        setTimelineDragging(true);
        if (!covered.current) {
          dispatch({ type: 'gestureStart' });
        }
        return;
      }
      setTimelineDragging(false);
      if (covered.current) {
        // The sheet's own gesture stays open: put the frame back by an edit inside it.
        if (phase === 'cancel' && start.current) {
          update(start.current);
        }
      } else {
        dispatch({ type: phase === 'end' ? 'gestureEnd' : 'gestureCancel' });
      }
      start.current = null;
    },
    [frame, sheet, dispatch, update],
  );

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
