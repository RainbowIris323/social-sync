import type { JSX } from 'react';
import { MIN_CLIP_SECONDS, totalDuration } from '../../../project/timeline';
import { type MediaEntry, type OverlayItem } from '../../../project/schema';
import { formatDuration, formatTime } from '../../common/format';
import { useEditorContext } from '../EditorContext';
import { RangeSlider } from './RangeSlider';

/**
 * The longest an overlay can run from its start: up to the timeline's end, or the next overlay
 * on the same layer.
 *
 * @param overlay - The overlay.
 * @param others - All overlays.
 * @param timelineEnd - The timeline's length, in seconds.
 * @returns A length, in seconds.
 */
function roomFor(
  overlay: OverlayItem,
  others: readonly OverlayItem[],
  timelineEnd: number,
): number {
  const next = others
    .filter((o) => o.id !== overlay.id && o.layer === overlay.layer && o.start >= overlay.end)
    .map((o) => o.start);
  return Math.min(timelineEnd, ...next) - overlay.start;
}

/**
 * "Part to use" for a video overlay: the range over the source with its handles at the overlay's
 * `sourceStart` and `sourceStart` plus its length, and the readouts "From 0:12.0 to 0:19.5" and
 * "7.5 s of 0:48". Moving a handle changes `sourceStart` and the overlay's length; the overlay's
 * place on the timeline does not move.
 *
 * @param props - The overlay and its media.
 * @returns The group.
 */
export function PartToUse(props: { overlay: OverlayItem; media: MediaEntry }): JSX.Element {
  const { overlay, media } = props;
  const { project, dispatch } = useEditorContext();
  const length = overlay.end - overlay.start;
  const start = overlay.sourceStart;
  const end = start + length;
  const maxLength = roomFor(overlay, project.overlays, totalDuration(project.segments));
  return (
    <div className="grp">
      <span className="lab">Part to use</span>
      <RangeSlider
        duration={media.durationSeconds}
        start={start}
        end={end}
        minLength={MIN_CLIP_SECONDS}
        maxLength={maxLength}
        onChange={(nextStart, nextEnd) => {
          dispatch({
            type: 'edit',
            action: {
              type: 'updateOverlay',
              id: overlay.id,
              patch: { sourceStart: nextStart, end: overlay.start + (nextEnd - nextStart) },
            },
          });
        }}
      />
      <div className="rread num">
        <span>
          From <b>{formatTime(start)}</b> to <b>{formatTime(end)}</b>
        </span>
        <span>{`${length.toFixed(1)} s of ${formatDuration(media.durationSeconds)}`}</span>
      </div>
    </div>
  );
}
