import type { JSX } from 'react';
import { overlayRoom } from '../../../project/editorState';
import { MIN_CLIP_SECONDS } from '../../../project/timeline';
import { type MediaEntry, type OverlayItem } from '../../../project/schema';
import { formatDuration, formatTime } from '../../common/format';
import { useEditorContext } from '../EditorContext';
import { RangeSlider } from './RangeSlider';
import { tidy } from './rangeMath';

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
  const length = tidy(overlay.end - overlay.start);
  const start = tidy(overlay.sourceStart);
  const end = tidy(start + length);
  const maxLength = overlayRoom(project, overlay.id);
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
