import { type JSX, useEffect } from 'react';
import { Icon } from '../common/Icon';
import { formatTime } from '../common/format';
import { Switch } from '../common/Switch';
import {
  canDelete,
  canMove,
  canSplit,
  clipRange,
  deleteSelected,
  holdsGesture,
  moveSelected,
  splitSelected,
} from './clipActions';
import { useEditorContext } from './EditorContext';
import { MusicPanel } from './music/MusicPanel';
import { LayerButtons } from './overlay/LayerButtons';
import { usePreviewSnapshot } from './previewSnapshot';
import { Sheet } from './Sheet';
import './ClipPanel.css';

/** What the panel says when no clip is selected, as the mockup does. */
const EMPTY_TEXT = 'Select a clip on the timeline to see its details, or pick a tool on the left.';

/**
 * The selected clip's details for the panel, from the project and not from the playhead.
 *
 * @returns The panel's title, the clip's label, its colour, and its rows (File, Credit); or
 *   `null` when no clip is selected.
 */
function useSelectedDetails(): {
  title: string;
  label: string;
  kind: 'video' | 'overlay' | 'text' | 'music';
  start: number;
  end: number;
  file: string | null;
  credit: string | null;
} | null {
  const { project, selection } = useEditorContext();
  const range = selection ? clipRange(project, selection) : null;
  if (!selection || !range) {
    return null;
  }
  let mediaId: string | undefined;
  let credit: string | null = null;
  if (selection.track === 'video') {
    mediaId = project.segments[selection.index]?.mediaId;
  } else if (selection.track === 'overlay') {
    const overlay = project.overlays.find((o) => o.id === selection.id);
    mediaId = overlay?.mediaId;
    credit = overlay && overlay.credit.trim() !== '' ? overlay.credit.trim() : null;
  }
  return {
    title: selection.track === 'music' ? 'Music' : `${range.row} clip`,
    label: range.label,
    kind: selection.track,
    start: range.start,
    end: range.end,
    file: project.media.find((m) => m.id === mediaId)?.name ?? null,
    credit,
  };
}

/**
 * The panel's Split. It alone follows the playhead frame by frame, to know whether the playhead
 * is inside the clip; it acts on the playhead as it is when pressed, as the tool bar's does.
 *
 * @returns The button.
 */
function PanelSplit(): JSX.Element {
  const editor = useEditorContext();
  const { time } = usePreviewSnapshot(editor.player);
  return (
    <button
      type="button"
      className="btn sec"
      disabled={holdsGesture(editor.sheet) || !canSplit(editor.project, editor.selection, time)}
      onClick={() => {
        splitSelected(editor);
      }}
    >
      <Icon name="split" />
      Split
    </button>
  );
}

/**
 * The panel's content: for a music item the `MusicPanel`; for any other clip its name, Starts, Ends, Length, File or Credit, Split and Delete,
 * Move earlier and Move later for a Video clip, and the hint line; or the "Nothing selected" text.
 *
 * @param props - Whether to show the title line, which the inspector shows in its own header.
 * @returns The content.
 */
function ClipDetails(props: { withTitle: boolean }): JSX.Element {
  const editor = useEditorContext();
  const details = useSelectedDetails();
  const locked = holdsGesture(editor.sheet);
  if (!details) {
    return (
      <>
        {props.withTitle && <p className="cp-title">Nothing selected</p>}
        <p className="cp-empty">{EMPTY_TEXT}</p>
      </>
    );
  }
  const { project, selection } = editor;
  const actions = (
    <div className="cp-actions">
      <PanelSplit />
      <button
        type="button"
        className="btn sec danger"
        disabled={locked || !canDelete(project, selection)}
        onClick={() => {
          deleteSelected(editor);
        }}
      >
        <Icon name="trash" />
        Delete
      </button>
      {details.kind === 'video' && (
        <>
          <button
            type="button"
            className="btn sec"
            disabled={locked || !canMove(project, selection, -1)}
            onClick={() => {
              moveSelected(editor, -1);
            }}
          >
            Move earlier
          </button>
          <button
            type="button"
            className="btn sec"
            disabled={locked || !canMove(project, selection, 1)}
            onClick={() => {
              moveSelected(editor, 1);
            }}
          >
            Move later
          </button>
        </>
      )}
      {selection?.track === 'overlay' && <LayerButtons id={selection.id} disabled={locked} />}
    </div>
  );
  const hint = <p className="hint">Split cuts at the playhead. Drag a clip's ends to trim it.</p>;
  if (selection?.track === 'music') {
    return (
      <>
        <MusicPanel
          key={selection.id}
          id={selection.id}
          title={props.withTitle ? details.title : null}
        />
        {actions}
        {hint}
      </>
    );
  }
  return (
    <>
      {props.withTitle && <p className="cp-title">{details.title}</p>}
      <div className="cp-name">
        <span className={`cp-swatch ${details.kind}`} />
        {details.label}
      </div>
      <dl className="kv">
        <dt>Starts</dt>
        <dd>{formatTime(details.start)}</dd>
        <dt>Ends</dt>
        <dd>{formatTime(details.end)}</dd>
        <dt>Length</dt>
        <dd>{`${(details.end - details.start).toFixed(1)} s`}</dd>
        {details.file !== null && (
          <>
            <dt>File</dt>
            <dd className="text">{details.file}</dd>
          </>
        )}
        {details.credit !== null && (
          <>
            <dt>Credit</dt>
            <dd className="text">{details.credit}</dd>
          </>
        )}
      </dl>
      {selection?.track === 'overlay' && <OverlaySound id={selection.id} disabled={locked} />}
      {actions}
      {hint}
    </>
  );
}

/**
 * The "Sound" switch of a selected overlay whose media is a video with sound: on means the
 * overlay is heard (not muted). Each press is one undo step.
 *
 * @param props - The overlay's id, and whether the switch is disabled (a sheet holds a gesture).
 * @returns The switch, or nothing for an overlay without sound of its own.
 */
function OverlaySound(props: { id: string; disabled: boolean }): JSX.Element | null {
  const { project, dispatch } = useEditorContext();
  const overlay = project.overlays.find((o) => o.id === props.id);
  const media = project.media.find((m) => m.id === overlay?.mediaId);
  if (!overlay || media?.kind !== 'video' || !media.hasAudio) {
    return null;
  }
  return (
    <div className="grp">
      <Switch
        label="Sound"
        checked={!overlay.muted}
        disabled={props.disabled}
        onChange={(on) => {
          dispatch({
            type: 'edit',
            action: { type: 'updateOverlay', id: overlay.id, patch: { muted: !on } },
          });
        }}
      />
    </div>
  );
}

/**
 * The clip panel as a half sheet titled "Selected clip", which the transport's clip label opens
 * on a phone. Registered in `SHEETS` as `clip`.
 *
 * @returns The sheet.
 */
export function ClipPanel(): JSX.Element {
  const { openSheet, selection } = useEditorContext();
  // With nothing selected (after Delete, or an Undo) the sheet has nothing to show, and on a
  // phone its instructions cannot be followed: it closes.
  useEffect(() => {
    if (!selection) {
      openSheet(null);
    }
  }, [selection, openSheet]);
  return (
    <Sheet
      title="Selected clip"
      half
      onClose={() => {
        openSheet(null);
      }}
    >
      <ClipDetails withTitle />
    </Sheet>
  );
}

/**
 * The clip panel as the desktop inspector's default content, which `EditorScreen` shows from an
 * app width of 900 px while no sheet is open: titled "<Row> clip", or "Nothing selected".
 *
 * @returns The inspector.
 */
export function ClipInspector(): JSX.Element {
  const details = useSelectedDetails();
  return (
    <section className="sheet cpanel" aria-label="Selected clip">
      <div className="sh-h">
        <h3>{details?.title ?? 'Nothing selected'}</h3>
      </div>
      <div className="sh-b">
        <ClipDetails withTitle={false} />
      </div>
    </section>
  );
}
