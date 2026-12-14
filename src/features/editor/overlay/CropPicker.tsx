import { type JSX, useRef } from 'react';
import { ABOVE_HEAD_SLOT } from '../../../project/layout';
import { moveCrop, OVERLAY_MAX_ZOOM, zoomCrop, zoomOf } from '../../../project/reframe';
import {
  mediaDisplaySize,
  type MediaEntry,
  type NormRect,
  type OverlayItem,
} from '../../../project/schema';
import { useEditorContext } from '../EditorContext';
import { SourceFrame } from '../SourceFrame';
import { ZoomSlider } from '../ZoomSlider';

/** The aspect ratio of the slot, so of the crop window. */
const SLOT_ASPECT = ABOVE_HEAD_SLOT.width / ABOVE_HEAD_SLOT.height;

/** The zoom slider's smallest value, in percent: no zoom. */
const ZOOM_MIN = 100;

/** The zoom slider's largest value, in percent. */
const ZOOM_MAX = OVERLAY_MAX_ZOOM * 100;

/**
 * "Crop to the slot (drag to move)": a frame of the source with one window tagged "16:9" that
 * the person drags, and the "Crop zoom" slider. A cancelled pointer puts the window back where
 * its drag began.
 *
 * @param props - The overlay and its media.
 * @returns The group.
 */
export function CropPicker(props: { overlay: OverlayItem; media: MediaEntry }): JSX.Element {
  const { overlay, media } = props;
  const { dispatch } = useEditorContext();
  const display = mediaDisplaySize(media);
  /** The window where the drag in progress began. */
  const origin = useRef<NormRect | null>(null);
  const setCrop = (crop: NormRect): void => {
    dispatch({ type: 'edit', action: { type: 'updateOverlay', id: overlay.id, patch: { crop } } });
  };
  const zoom = Math.min(
    ZOOM_MAX,
    Math.max(ZOOM_MIN, Math.round(zoomOf(display, SLOT_ASPECT, overlay.crop) * 100)),
  );
  return (
    <div className="grp">
      <span className="lab">Crop to the slot (drag to move)</span>
      <SourceFrame
        mediaId={media.id}
        sourceTime={overlay.sourceStart}
        windows={[{ id: 'crop', rect: overlay.crop, tag: '16:9' }]}
        onDragStart={() => {
          origin.current = overlay.crop;
        }}
        onDrag={(_id, dx, dy) => {
          if (origin.current) {
            setCrop(moveCrop(origin.current, dx, dy));
          }
        }}
        onDragEnd={(_id, cancelled) => {
          if (cancelled && origin.current) {
            setCrop(origin.current);
          }
          origin.current = null;
        }}
      />
      <ZoomSlider
        label="Crop zoom"
        min={ZOOM_MIN}
        max={ZOOM_MAX}
        value={zoom}
        onChange={(value) => {
          setCrop(zoomCrop(display, SLOT_ASPECT, overlay.crop, value / 100));
        }}
      />
    </div>
  );
}
