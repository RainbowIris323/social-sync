import type { JSX } from 'react';
import type { PreviewPlayer } from '../../engine/previewPlayer';
import { totalDuration } from '../../project/timeline';
import { formatTime } from '../common/format';
import { Icon } from '../common/Icon';
import { clipRange } from './clipActions';
import { useEditorContext } from './EditorContext';
import { usePreviewSnapshot } from './previewSnapshot';
import './Transport.css';

/**
 * The playhead and the length, following the playhead frame by frame during playback.
 *
 * @param props - The player and the timeline's length.
 * @returns The readout.
 */
function TimeReadout(props: { player: PreviewPlayer; duration: number }): JSX.Element {
  const { time } = usePreviewSnapshot(props.player);
  return (
    <span className="tc num" role="timer">
      <b>{formatTime(time)}</b> / <span>{formatTime(props.duration)}</span>
    </span>
  );
}

/**
 * The transport under the preview: Play or Pause, the playhead and length, and the selected
 * clip's "Row: label".
 *
 * @returns The transport.
 */
export function Transport(): JSX.Element {
  const { player, preview, project, selection } = useEditorContext();
  const clip = selection && clipRange(project, selection);
  return (
    <div className="transport">
      <button
        type="button"
        className="play"
        aria-label={preview.playing ? 'Pause' : 'Play'}
        onClick={() => {
          // Inside the tap: the player starts the clip's video at once, as iOS requires.
          if (preview.playing) {
            player.pause();
          } else {
            void player.play();
          }
        }}
      >
        <Icon name={preview.playing ? 'pause' : 'play'} />
      </button>
      <TimeReadout player={player} duration={totalDuration(project.segments)} />
      <span className="sp" />
      <span className="zoomlbl">{clip ? `${clip.row}: ${clip.label}` : ''}</span>
    </div>
  );
}
