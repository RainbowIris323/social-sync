import { type CSSProperties, type JSX, type ReactNode, useEffect, useRef, useState } from 'react';
import { grabFrame } from '../../engine/grabFrame';
import { recordError } from '../../platform/errorLog';
import { mediaDisplaySize, type NormRect } from '../../project/schema';
import { messageOf } from '../common/useDiagnostics';
import { useEditorContext } from './EditorContext';
import { usePointerDrag } from './usePointerDrag';
import './SourceFrame.css';

/** The widest a grabbed frame is decoded for the frame, in pixels. */
const FRAME_WIDTH = 640;

/** A window over the source: a rectangle in fractions of the source, with its tag. */
export interface SourceWindow {
  /** Names the window in `onDrag`. */
  id: string;
  /** Where it sits, as fractions of the source. */
  rect: NormRect;
  /** The short label in its corner, such as `9:16` or `Top`. */
  tag: string;
}

/**
 * One draggable window. It reports how far it was dragged as fractions of the frame, from where
 * the drag started.
 *
 * @param props - The window, the frame to measure, and what a drag does.
 * @returns The window.
 */
function WindowBox(props: {
  window: SourceWindow;
  frame: { current: HTMLDivElement | null };
  onDrag: (id: string, dx: number, dy: number) => void;
  onDragStart: ((id: string) => void) | undefined;
  onDragEnd: ((id: string, cancelled: boolean) => void) | undefined;
  activeRef: { current: string | null };
  tone: 'a' | 'b';
}): JSX.Element {
  const { window: win, frame, onDrag, onDragStart, onDragEnd, activeRef, tone } = props;
  const { onPointerDown } = usePointerDrag({
    onStart: () => {
      activeRef.current = win.id;
      onDragStart?.(win.id);
    },
    onMove: (dx, dy) => {
      const box = frame.current?.getBoundingClientRect();
      if (box && box.width > 0 && box.height > 0) {
        onDrag(win.id, dx / box.width, dy / box.height);
      }
    },
    onEnd: (cancelled) => {
      activeRef.current = null;
      onDragEnd?.(win.id, cancelled);
    },
  });
  return (
    <div
      role="group"
      aria-label={`${win.tag} frame`}
      className={tone === 'b' ? 'win b' : 'win'}
      style={{
        left: `${String(win.rect.x * 100)}%`,
        top: `${String(win.rect.y * 100)}%`,
        width: `${String(win.rect.width * 100)}%`,
        height: `${String(win.rect.height * 100)}%`,
      }}
      onPointerDown={(event) => {
        // One drag at a time across the frame's windows: a second pointer is ignored.
        if (activeRef.current === null) {
          onPointerDown(event);
        }
      }}
    >
      <span className="tag">{win.tag}</span>
    </div>
  );
}

/**
 * The mockup's `.src16`: one frame of a source with draggable windows over it. The frame is
 * grabbed once for each source time given, never on its own; while the media is still being
 * found it is plain black, and when the media cannot be read (or a frame cannot be decoded) it
 * shows the painter's grey placeholder. The windows work either way, one drag at a time. The frame has the source's
 * shape, so a window's fractions land on the same part of the picture.
 *
 * @param props - The media, the time in it, the windows, what a drag does (`dx` and `dy` are
 *   fractions of the source, from the start of the drag), optionally what happens when a drag
 *   starts and when it ends (cancelled when the system took the pointer), and extra content over the frame.
 * @returns The frame.
 */
export function SourceFrame(props: {
  mediaId: string;
  sourceTime: number;
  windows: readonly SourceWindow[];
  onDrag: (id: string, dx: number, dy: number) => void;
  onDragStart?: (id: string) => void;
  onDragEnd?: (id: string, cancelled: boolean) => void;
  children?: ReactNode;
}): JSX.Element {
  const { mediaId, sourceTime, windows, onDrag, onDragStart, onDragEnd, children } = props;
  const { project, media } = useEditorContext();
  const entry = project.media.find((m) => m.id === mediaId);
  const status = media.get(mediaId);
  const access = status?.state === 'ready' ? status.access : null;
  const kind = entry?.kind === 'image' ? 'image' : 'video';
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** The window being dragged, if any. */
  const active = useRef<string | null>(null);
  /** The media and time whose frame could not be grabbed, if the last grab failed. */
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const key = `${mediaId}@${String(sourceTime)}`;
  const size = entry ? mediaDisplaySize(entry) : { width: 16, height: 9 };

  useEffect(() => {
    if (!access) {
      return;
    }
    let current = true;
    grabFrame(access, kind, sourceTime, FRAME_WIDTH).then(
      (bitmap) => {
        const target = canvas.current;
        const context = current ? target?.getContext('2d') : null;
        if (target && context) {
          target.width = bitmap.width;
          target.height = bitmap.height;
          context.drawImage(bitmap, 0, 0);
        }
        bitmap.close();
      },
      (error: unknown) => {
        if (current) {
          setFailedKey(key);
          recordError(`Showing a frame of the source failed: ${messageOf(error)}`);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [access, kind, sourceTime, key]);

  const style = { '--ar': String(size.width / size.height) } as CSSProperties;
  return (
    <div className="src16" ref={frame} style={style} data-testid="source-frame">
      {access && failedKey !== key && <canvas ref={canvas} aria-hidden="true" />}
      {status !== undefined && (!access || failedKey === key) && (
        <div className="src-missing">Missing media</div>
      )}
      {windows.map((win, i) => (
        <WindowBox
          key={win.id}
          window={win}
          frame={frame}
          onDrag={onDrag}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          activeRef={active}
          tone={i === 0 ? 'a' : 'b'}
        />
      ))}
      {children}
    </div>
  );
}
