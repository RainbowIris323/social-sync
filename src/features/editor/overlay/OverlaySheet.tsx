import { type JSX, useEffect, useId, useRef, useState } from 'react';
import { defaultOverlay } from '../../../project/items';
import { MAX_OVERLAY_LAYERS, type MediaEntry, newId } from '../../../project/schema';
import { totalDuration } from '../../../project/timeline';
import { formatTime } from '../../common/format';
import type { IconName } from '../../common/Icon';
import { Segmented } from '../../common/Segmented';
import { useEditorContext } from '../EditorContext';
import { Sheet } from '../Sheet';
import { CLOSE_FIRST, WAIT_FOR_FILE } from '../useIncomingFiles';
import { useMediaFetch } from '../useMediaFetch';
import { useMediaImport } from '../useMediaImport';
import { CropPicker } from './CropPicker';
import { FilePicker } from './FilePicker';
import { ImagesPane } from './ImagesPane';
import { LayerButtons } from './LayerButtons';
import { LinkPane } from './LinkPane';
import { PartToUse } from './PartToUse';
import './OverlaySheet.css';

/** What the toast says when every layer is taken where the overlay would go. */
const FULL = `This spot already has ${String(MAX_OVERLAY_LAYERS)} overlays, the most that can play at once. Move the playhead or delete one.`;

/** The ways an overlay comes in when adding: a file, a direct link, or an image search. */
type Way = 'file' | 'link' | 'images';

/** The ways in, in the mockup's order. */
const WAYS: readonly { value: Way; label: string; icon: IconName }[] = [
  { value: 'file', label: 'From file', icon: 'file' },
  { value: 'link', label: 'From link', icon: 'link' },
  { value: 'images', label: 'Images', icon: 'image' },
];

/**
 * The overlay sheet, registered in `SHEETS` as `overlay`. Opened with no overlay selected it is
 * "Add overlay", with three ways in: "From file", "From link" and "Images" (an image search); the
 * way cannot change while a file is copied or fetched, and a refusal is not carried to another
 * way. Choosing a file (or a recent one), fetching
 * a link or picking a search result makes a draft, an overlay at the playhead (a fetched one
 * credited to the link's site, a picked one with the result's credit), and the part, crop and
 * credit change that draft. Opened with an overlay selected it is "Edit overlay" on that overlay,
 * with "Bring forward" and "Send backward". A video overlay shows its part to use; whether its
 * sound is heard is the clip panel's "Sound" switch. Either way the work is one gesture: its
 * primary button (Add to slot, Done) keeps it as one undo step; Cancel, the Close button, Escape,
 * another sheet and leaving the editor put everything back, including a media file the draft
 * brought in, and stop a fetch still going. A second file chosen, fetched or picked replaces the
 * draft inside the same gesture. An image or video pasted or dropped on the editor is imported on
 * "From file" when adding; while editing, or while a file is copied or fetched, a toast refuses it.
 *
 * @returns The sheet.
 */
export function OverlaySheet(): JSX.Element {
  const editor = useEditorContext();
  const { project, dispatch, openSheet, toast, select, sources } = editor;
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
  /**
   * The automation origin the sources report, for the link pane; `null` in ordinary use, and
   * until the answer comes, so that a link is never taken on an answer not yet given.
   */
  const [automationOrigin, setAutomationOrigin] = useState<string | null>(null);
  useEffect(() => {
    let open = true;
    sources.automationOrigin().then(
      (origin) => {
        if (open) {
          setAutomationOrigin(origin);
        }
      },
      () => undefined,
    );
    return () => {
      open = false;
    };
  }, [sources]);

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

  /** Makes the draft of a media file at the playhead, with a credit, replacing the one there is. */
  const makeDraft = (media: MediaEntry, credit = ''): void => {
    const { project: now, player, select: choose, toast: say } = latest.current;
    const made = defaultOverlay({
      id: newId(),
      media,
      at: player.getSnapshot().time,
      timelineDuration: totalDuration(now.segments),
      others: now.overlays.filter((o) => o.id !== draft.current),
    });
    if (!made) {
      say(FULL);
      return;
    }
    // Credited before it is added, so that adding it stays one step.
    const overlay = { ...made, credit };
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

  // Wrapped, so that the import's warnings are not taken for a credit.
  const fileImport = useMediaImport({
    role: 'overlay',
    accept: 'visual',
    onImported: (chosen) => {
      makeDraft(chosen);
    },
  });
  // The link and images panes hand their media over through `start`'s own callback, with the
  // credit.
  const mediaFetch = useMediaFetch({
    onImported: (fetched) => {
      makeDraft(fetched);
    },
  });
  /** The way in shown when adding. */
  const [way, setWay] = useState<Way>('file');
  const busy = fileImport.importing !== null || mediaFetch.fetching !== null;
  /** Shows another way in; a refusal from the one before does not follow. */
  const showWay = (next: Way): void => {
    fileImport.dismiss();
    mediaFetch.dismiss();
    setWay(next);
  };

  // A pasted or dropped file is taken over as the latest render sees the sheet. Each one taken
  // starts the file pane afresh (its key), so that an old sentence from "Paste an image" goes.
  const [arrivals, setArrivals] = useState(0);
  const takeOver = useRef<() => void>(() => undefined);
  useEffect(() => {
    takeOver.current = () => {
      const file = editor.takeIncoming();
      if (!file) {
        return;
      }
      if (editId !== null) {
        toast(CLOSE_FIRST);
      } else if (busy || !fileImport.importFile(file)) {
        // Also when a chooser is open: the import does not start, and says so.
        toast(WAIT_FOR_FILE);
      } else {
        showWay('file');
        setArrivals((n) => n + 1);
      }
    };
  });
  // Taken a moment after the effects have run, so that under StrictMode the import does not start
  // in the first mount, whose cleanup would stop it; `takeIncoming` hands the file over once.
  const { incoming } = editor;
  useEffect(() => {
    if (incoming === null) {
      return undefined;
    }
    let live = true;
    queueMicrotask(() => {
      if (live) {
        takeOver.current();
      }
    });
    return () => {
      live = false;
    };
  }, [incoming]);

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
      {adding && (
        <>
          <Segmented
            label="Where the overlay comes from"
            options={WAYS}
            value={way}
            onChange={showWay}
            disabled={busy}
          />
          {way === 'file' && (
            <FilePicker key={arrivals} fileImport={fileImport} onPick={makeDraft} />
          )}
          {way === 'link' && (
            <LinkPane
              fetcher={mediaFetch}
              onFetched={makeDraft}
              automationOrigin={automationOrigin}
            />
          )}
          {way === 'images' && <ImagesPane fetcher={mediaFetch} onFetched={makeDraft} />}
        </>
      )}
      {overlay && media && (
        <>
          {media.kind === 'video' && <PartToUse overlay={overlay} media={media} />}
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
