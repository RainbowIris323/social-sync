import { type CSSProperties, type JSX, useEffect, useRef, useState } from 'react';
import { CANVAS } from '../../../project/layout';
import { moveCrop, reframeFor, REFRAME_MAX_ZOOM, zoomCrop, zoomOf } from '../../../project/reframe';
import { mediaDisplaySize, type NormRect, type Reframe } from '../../../project/schema';
import { timelineToSource } from '../../../project/timeline';
import { clipRange } from '../clipActions';
import { useEditorContext } from '../EditorContext';
import { Sheet } from '../Sheet';
import { SourceFrame, type SourceWindow } from '../SourceFrame';
import { ModeButtons } from './ModeButtons';
import './ReframeSheet.css';

/** The aspect ratio of the crop window of a clip that fills the canvas. */
const FILL_ASPECT = CANVAS.width / CANVAS.height;

/** The slider's smallest value, in percent: no zoom. */
const SLIDER_MIN = 100;

/** The slider's largest value, in percent. */
const SLIDER_MAX = REFRAME_MAX_ZOOM * 100;

/** What the label above the frame says, per mode (the mockup's three sentences). */
function labelFor(reframe: Reframe): string {
  if (reframe.mode === 'fill') {
    return 'Drag the frame to choose what stays in view';
  }
  if (reframe.mode === 'fit') {
    return reframe.background === 'blur'
      ? 'The whole recording shows, with a blurred copy behind'
      : 'The whole recording shows, with a dark background behind';
  }
  return 'Drag each part: top goes above, bottom goes below';
}

/**
 * Replaces one window of a reframe, leaving the rest as it is.
 *
 * @param reframe - The reframe.
 * @param id - The window: `crop`, `top` or `bottom`.
 * @param rect - Its new place.
 * @returns The reframe with that window moved.
 */
function withWindow(reframe: Reframe, id: string, rect: NormRect): Reframe {
  if (reframe.mode === 'fill' && id === 'crop') {
    return { mode: 'fill', crop: rect };
  }
  if (reframe.mode === 'stacked' && id === 'top') {
    return { ...reframe, top: rect };
  }
  if (reframe.mode === 'stacked' && id === 'bottom' && reframe.bottom) {
    return { ...reframe, bottom: rect };
  }
  return reframe;
}

/** A chip: a pill that toggles one choice. */
function Chip(props: { label: string; on: boolean; onPress: () => void }): JSX.Element {
  return (
    <button type="button" className="chip" aria-pressed={props.on} onClick={props.onPress}>
      {props.label}
    </button>
  );
}

/**
 * Chooses the clip the sheet works on, once, when it opens: the selected Video clip, or the clip
 * under the playhead, or the last one when the playhead is at the very end.
 *
 * @returns The clip's index.
 */
function useClipIndex(): number {
  const { project, selection, player } = useEditorContext();
  const [index] = useState(() => {
    if (selection?.track === 'video') {
      return selection.index;
    }
    const at = timelineToSource(project.segments, player.getSnapshot().time);
    return at?.index ?? Math.max(0, project.segments.length - 1);
  });
  return index;
}

/**
 * The Reframe sheet, a half sheet so the preview stays in view. It edits the reframe of one Video
 * clip, fixed when it opens, inside one gesture: Apply keeps the edit as one undo step, and
 * Cancel, closing and switching to another sheet put the clip back as it was. Registered in
 * `SHEETS` as `reframe`.
 *
 * @returns The sheet.
 */
export function ReframeSheet(): JSX.Element | null {
  const editor = useEditorContext();
  const { project, dispatch, openSheet, toast, preview } = editor;
  const index = useClipIndex();
  /** The window being dragged and where it began, while a drag is going. */
  const origin = useRef<{ id: string; rect: NormRect } | null>(null);

  // The gesture opens here, in the mount effect, so that an unmounting timeline drag has already
  // cancelled its own. The cleanup cancels what is still open: closing, Escape and switching to
  // another sheet all unmount this one. After Apply nothing is open, so it does nothing.
  useEffect(() => {
    dispatch({ type: 'gestureStart' });
    return () => {
      dispatch({ type: 'gestureCancel' });
    };
  }, [dispatch]);

  const segment = project.segments[index];
  const range = clipRange(project, { track: 'video', index });
  const media = segment && project.media.find((m) => m.id === segment.mediaId);
  if (!segment || !range || !media) {
    return null;
  }
  const display = mediaDisplaySize(media);
  const { reframe } = segment;

  const set = (next: Reframe): void => {
    dispatch({ type: 'edit', action: { type: 'setReframe', index, reframe: next } });
  };
  const cancel = (): void => {
    dispatch({ type: 'gestureCancel' });
    openSheet(null);
  };
  const apply = (): void => {
    dispatch({ type: 'gestureEnd' });
    toast(`Reframe applied to ${range.label}`);
    openSheet(null);
  };

  // The playhead's frame when it is inside the clip, otherwise the clip's first. `preview.time`
  // does not move frame by frame during playback (the sheet pauses it on opening), so a frame is
  // not grabbed for every playback frame.
  const at = timelineToSource(project.segments, preview.time);
  const sourceTime = at?.index === index ? at.sourceTime : segment.sourceStart;

  const windows: SourceWindow[] =
    reframe.mode === 'fill'
      ? [{ id: 'crop', rect: reframe.crop, tag: '9:16' }]
      : reframe.mode === 'stacked'
        ? [
            { id: 'top', rect: reframe.top, tag: 'Top' },
            ...(reframe.bottom ? [{ id: 'bottom', rect: reframe.bottom, tag: 'Bottom' }] : []),
          ]
        : [];

  const onDragStart = (id: string): void => {
    const rect = windows.find((w) => w.id === id)?.rect;
    origin.current = rect ? { id, rect } : null;
  };
  const onDrag = (id: string, dx: number, dy: number): void => {
    if (origin.current?.id === id) {
      set(withWindow(reframe, id, moveCrop(origin.current.rect, dx, dy)));
    }
  };
  const onDragEnd = (id: string, cancelled: boolean): void => {
    // A cancelled pointer puts only the dragged window back; the sheet stays open.
    if (cancelled && origin.current?.id === id) {
      set(withWindow(reframe, id, origin.current.rect));
    }
    if (origin.current?.id === id) {
      origin.current = null;
    }
  };

  const zoom =
    reframe.mode === 'fill'
      ? Math.min(
          SLIDER_MAX,
          Math.max(SLIDER_MIN, Math.round(zoomOf(display, FILL_ASPECT, reframe.crop) * 100)),
        )
      : SLIDER_MIN;
  const sliderStyle = {
    '--p': `${String(((zoom - SLIDER_MIN) / (SLIDER_MAX - SLIDER_MIN)) * 100)}%`,
  } as CSSProperties;

  return (
    <Sheet
      title="Reframe"
      half
      onClose={cancel}
      footer={
        <>
          <button type="button" className="btn sec" onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="btn pri" onClick={apply}>
            Apply
          </button>
        </>
      }
    >
      <p className="rf-clip">{range.label}</p>
      <ModeButtons
        mode={reframe.mode}
        onChoose={(mode) => {
          if (mode !== reframe.mode) {
            set(reframeFor(mode, display));
          }
        }}
      />
      <div className="grp">
        <span className="lab">{labelFor(reframe)}</span>
        <div className={reframe.mode === 'stacked' ? 'rf-stack' : undefined}>
          <SourceFrame
            mediaId={media.id}
            sourceTime={sourceTime}
            windows={windows}
            onDrag={onDrag}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
          >
            {reframe.mode === 'fit' && <div className="fitnote">Everything in frame</div>}
          </SourceFrame>
        </div>
        {reframe.mode === 'fill' && (
          <div className="rf-row">
            <span className="lab" aria-hidden="true">
              Zoom
            </span>
            <input
              type="range"
              aria-label="Reframe zoom"
              min={SLIDER_MIN}
              max={SLIDER_MAX}
              step={1}
              value={zoom}
              style={sliderStyle}
              onChange={(event) => {
                set({
                  mode: 'fill',
                  crop: zoomCrop(
                    display,
                    FILL_ASPECT,
                    reframe.crop,
                    Number(event.target.value) / 100,
                  ),
                });
              }}
            />
          </div>
        )}
        {reframe.mode === 'fit' && (
          <div className="chips">
            <Chip
              label="Blurred copy"
              on={reframe.background === 'blur'}
              onPress={() => {
                set({ mode: 'fit', background: 'blur' });
              }}
            />
            <Chip
              label="Dark"
              on={reframe.background === 'dark'}
              onPress={() => {
                set({ mode: 'fit', background: 'dark' });
              }}
            />
          </div>
        )}
        {reframe.mode === 'stacked' && (
          <div className="chips">
            <Chip
              label="Second part"
              on={reframe.bottom !== null}
              onPress={() => {
                const fresh = reframeFor('stacked', display);
                if (fresh.mode === 'stacked') {
                  set({ ...reframe, bottom: reframe.bottom ?? fresh.bottom });
                }
              }}
            />
            <Chip
              label="Blurred copy"
              on={reframe.bottom === null}
              onPress={() => {
                set({ ...reframe, bottom: null });
              }}
            />
          </div>
        )}
      </div>
    </Sheet>
  );
}
