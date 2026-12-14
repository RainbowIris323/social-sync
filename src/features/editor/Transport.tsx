import type { JSX } from 'react';
import type { PreviewPlayer } from '../../engine/previewPlayer';
import { totalDuration } from '../../project/timeline';
import { formatTime } from '../common/format';
import { Icon } from '../common/Icon';
import { clipRange, holdsGesture } from './clipActions';
import { useEditorContext } from './EditorContext';
import { usePreviewSnapshot } from './previewSnapshot';
import { SHEETS } from './sheets';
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
 * The round Play or Pause button: it shows Pause, and pauses, while the preview plays, and Play
 * otherwise (also once playback has reached the end). The transport has one, and the Volume sheet
 * another, so that a change can be heard while it is made.
 *
 * @returns The button.
 */
export function PlayButton(): JSX.Element {
  const { player, preview } = useEditorContext();
  return (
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
  );
}

/**
 * The transport under the preview: Play or Pause, the playhead and length, and the selected
 * clip's "Row: label", a button on a phone that opens the clip panel (named "Clip details, Row: label"), and plain
 * text in the wide layout, where the inspector shows the panel.
 *
 * @param props - Whether the editor is in the wide layout.
 * @returns The transport.
 */
export function Transport(props: { wide: boolean }): JSX.Element {
  const { player, project, selection, sheet, openSheet } = useEditorContext();
  const clip = selection && clipRange(project, selection);
  return (
    <div className="transport">
      <PlayButton />
      <TimeReadout player={player} duration={totalDuration(project.segments)} />
      <span className="sp" />
      {clip && !props.wide ? (
        <button
          type="button"
          className="zoomlbl"
          aria-label={`Clip details, ${clip.row}: ${clip.label}`}
          aria-pressed={sheet === 'clip'}
          disabled={holdsGesture(sheet) || SHEETS.clip === undefined}
          onClick={() => {
            openSheet(sheet === 'clip' ? null : 'clip');
          }}
        >
          {`${clip.row}: ${clip.label}`}
        </button>
      ) : (
        <span className="zoomlbl">{clip ? `${clip.row}: ${clip.label}` : ''}</span>
      )}
    </div>
  );
}
