import { type JSX, useEffect, useId, useRef, useState } from 'react';
import { defaultOverlay } from '../../../project/items';
import { MAX_OVERLAY_LAYERS, type MediaEntry, newId } from '../../../project/schema';
import { totalDuration } from '../../../project/timeline';
import { formatTime } from '../../common/format';
import { useEditorContext } from '../EditorContext';
import { Sheet } from '../Sheet';
import { useMediaImport } from '../useMediaImport';
import { CropPicker } from './CropPicker';
import { FilePicker } from './FilePicker';
import { LayerButtons } from './LayerButtons';
import { PartToUse } from './PartToUse';
import './OverlaySheet.css';

/** What the toast says when every layer is taken where the overlay would go. */
const FULL = `This spot already has ${String(MAX_OVERLAY_LAYERS)} overlays, the most that can play at once. Move the playhead or delete one.`;

/**
 * The overlay sheet, registered in `SHEETS` as `overlay`. Opened with no overlay selected it is
 * "Add overlay": choosing a file (or a recent one) makes a draft, an overlay at the playhead, and
 * the part, crop and credit change that draft. Opened with an overlay selected it is "Edit
 * overlay" on that overlay, with "Bring forward" and "Send backward". A video overlay carries the
 * hint "Overlay clips play without their sound." under its part. Either way the work is one
 * gesture: its primary button (Add to slot, Done) keeps it as one undo step; Cancel, the Close
 * button, Escape, another sheet and leaving the editor put everything back, including a media
 * file the draft brought in. A second file chosen replaces the draft inside the same gesture.
 *
 * @returns The sheet.
 */
export function OverlaySheet(): JSX.Element {
  const editor = useEditorContext();
  const { project, dispatch, openSheet, toast, select } = editor;
  /** The overlay being edited, fixed when the sheet opens, or `null` when adding. */
  const [editId] = useState(() =>
    editor.selection?.track === 'overlay' ? editor.selection.id : null,
  );
  /** The draft's id once a file has been chosen. */
  const [draftId, setDraftId] = useState<string | null>(null);
  const draft = useRef<string | null>(null);
  const latest = useRef(editor);
  useEffect(() => {
    latest.current = editor;
  }, [editor]);
  const creditId = useId();

  // Editing opens its gesture here, in the mount effect, as Reframe does, so that an unmounting
  // timeline drag has already cancelled its own. Adding opens it when a file is chosen. The
  // cleanup cancels what is still open (nothing, once the primary button has ended it): closing,
  // Escape and switching to another sheet all unmount this one.
  useEffect(() => {
    if (editId !== null) {
      dispatch({ type: 'gestureStart' });
    }
    return () => {
      dispatch({ type: 'gestureCancel' });
    };
  }, [dispatch, editId]);

  /** Makes the draft of a media file at the playhead, replacing the one there is. */
  const makeDraft = (media: MediaEntry): void => {
    const { project: now, player, select: choose, toast: say } = latest.current;
    const overlay = defaultOverlay({
      id: newId(),
      media,
      at: player.getSnapshot().time,
      timelineDuration: totalDuration(now.segments),
      others: now.overlays.filter((o) => o.id !== draft.current),
    });
    if (!overlay) {
      say(FULL);
      return;
    }
    if (draft.current !== null) {
      // Back to before the old draft, inside the same gesture: it is opened again at once.
      dispatch({ type: 'gestureCancel' });
    }
    dispatch({ type: 'gestureStart' });
    dispatch({ type: 'edit', action: { type: 'addOverlay', overlay, media } });
    draft.current = overlay.id;
    setDraftId(overlay.id);
    // Selected, so that it can be dragged on the preview.
    choose({ track: 'overlay', id: overlay.id });
  };

  const fileImport = useMediaImport({ role: 'overlay', accept: 'visual', onImported: makeDraft });

  const adding = editId === null;
  const overlay = project.overlays.find((o) => o.id === (editId ?? draftId));
  const media = overlay && project.media.find((m) => m.id === overlay.mediaId);

  const cancel = (): void => {
    dispatch({ type: 'gestureCancel' });
    openSheet(null);
  };
  const finish = (): void => {
    dispatch({ type: 'gestureEnd' });
    if (adding && overlay) {
      select({ track: 'overlay', id: overlay.id });
      toast(`Overlay added at ${formatTime(overlay.start)}`, true);
    }
    openSheet(null);
  };

  if (editId !== null && (!overlay || !media)) {
    // The overlay is gone (an undo elsewhere); nothing to edit.
    return (
      <Sheet title="Edit overlay" onClose={cancel}>
        {null}
      </Sheet>
    );
  }

  return (
    <Sheet
      title={adding ? 'Add overlay' : 'Edit overlay'}
      onClose={cancel}
      footer={
        <>
          <button type="button" className="btn sec" onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="btn pri" disabled={!overlay} onClick={finish}>
            {adding ? 'Add to slot' : 'Done'}
          </button>
        </>
      }
    >
      {adding && <FilePicker fileImport={fileImport} onPick={makeDraft} />}
      {overlay && media && (
        <>
          {media.kind === 'video' && (
            <>
              <PartToUse overlay={overlay} media={media} />
              <p className="hint">Overlay clips play without their sound.</p>
            </>
          )}
          <CropPicker overlay={overlay} media={media} />
          <div className="grp">
            <label className="lab" htmlFor={creditId}>
              Source credit, shown bottom-left of the slot
            </label>
            <input
              id={creditId}
              className="field"
              value={overlay.credit}
              onChange={(event) => {
                dispatch({
                  type: 'edit',
                  action: {
                    type: 'updateOverlay',
                    id: overlay.id,
                    patch: { credit: event.target.value },
                  },
                });
              }}
            />
          </div>
          {!adding && (
            <div className="grp">
              <span className="lab">Layer</span>
              <div className="layer-row">
                <LayerButtons id={overlay.id} />
              </div>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
