import { type JSX, useEffect, useId, useRef } from 'react';
import { NCS_URL, openExternal } from '../../../platform/openExternal';
import { defaultMusic, hasMusicRoom } from '../../../project/music';
import { type MediaEntry, newId } from '../../../project/schema';
import { totalDuration } from '../../../project/timeline';
import { formatDuration } from '../../common/format';
import { Icon } from '../../common/Icon';
import { ImportStatus } from '../../home/HomeParts';
import { useEditorContext } from '../EditorContext';
import { Sheet } from '../Sheet';
import { useMediaImport } from '../useMediaImport';
import './MusicSheet.css';

/** What the toast says when the Music row has no room for the music. */
const FULL = 'The music track is full. Remove or shorten a track first.';

/** What the toast says when the system browser could not be opened. */
const NO_BROWSER = "Couldn't open the browser. Go to ncs.io/free-music.";

/**
 * The Music sheet, registered in `SHEETS` as `music`: "Choose a music file" (imports the file and
 * puts it on the Music row at the playhead), "In this project" (the audio files this project
 * already has, to add again) and the NCS hand-off, a button that opens ncs.io in the system
 * browser. Adding selects the new item and closes the sheet, so that the music panel shows. The
 * app itself makes no request to ncs.io.
 *
 * @returns The sheet.
 */
export function MusicSheet(): JSX.Element {
  const editor = useEditorContext();
  const { project, openSheet, toast, storage } = editor;
  const latest = useRef(editor);
  useEffect(() => {
    latest.current = editor;
  }, [editor]);
  const lineId = useId();

  /** Puts a media file on the Music row at the playhead; says so when there is no room. */
  const addMedia = (media: MediaEntry): void => {
    const { project: now, player, dispatch, select, toast: say } = latest.current;
    const music = defaultMusic({
      id: newId(),
      media,
      music: now.music,
      duration: totalDuration(now.segments),
      playhead: player.getSnapshot().time,
    });
    if (!music) {
      say(FULL);
      return;
    }
    dispatch({ type: 'edit', action: { type: 'addMusic', music, media } });
    select({ track: 'music', id: music.id });
    openSheet(null);
    say(`Added ${media.name} to the music track`, true);
  };

  const fileImport = useMediaImport({ role: 'music', accept: 'audio', onImported: addMedia });

  const duration = totalDuration(project.segments);
  /** Whether the Music row has room at the playhead for a file, or for any file with `null`. */
  const roomFor = (media: MediaEntry | null): boolean => {
    const playhead = editor.player.getSnapshot().time;
    if (media === null) {
      return hasMusicRoom({ music: project.music, duration, playhead });
    }
    return defaultMusic({ id: 'room', media, music: project.music, duration, playhead }) !== null;
  };

  const choose = (): void => {
    // A file with nowhere to go is not even chosen: storage cannot take a copied file back.
    if (!roomFor(null)) {
      toast(FULL);
      return;
    }
    fileImport.start();
  };

  const audio = project.media.filter((m) => m.kind === 'audio');

  return (
    <Sheet
      title="Music"
      onClose={() => {
        openSheet(null);
      }}
    >
      <div className="grp">
        <button
          type="button"
          className="drop"
          aria-describedby={lineId}
          disabled={fileImport.importing !== null}
          onClick={choose}
        >
          <Icon name="file" />
          <b>Choose a music file</b>
          <span id={lineId}>MP3, M4A or WAV from this device</span>
        </button>
      </div>
      <ImportStatus
        importing={fileImport.importing}
        what={fileImport.importing?.what ?? 'file'}
        copying={storage.mode === 'copy'}
        problem={fileImport.problem}
        onCancel={fileImport.cancel}
        onDismiss={fileImport.dismiss}
      />
      {audio.length > 0 && (
        <div className="grp">
          <span className="lab">In this project</span>
          <div className="tracks">
            {audio.map((media) => {
              const added = project.music.some((m) => m.mediaId === media.id) && !roomFor(media);
              return (
                <div key={media.id} className="trk">
                  <span className="meta">
                    <b>{media.name}</b>
                    <small>{formatDuration(media.durationSeconds)}</small>
                  </span>
                  <button
                    type="button"
                    className={added ? 'btn sec added' : 'btn sec'}
                    aria-label={`${added ? 'Added' : 'Add'} ${media.name}`}
                    aria-pressed={added}
                    disabled={added || fileImport.importing !== null}
                    onClick={() => {
                      addMedia(media);
                    }}
                  >
                    {added ? 'Added' : 'Add'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <p className="ncs">
        NCS music is free for creators who credit the track. Download a track from ncs.io, choose
        the file here, then paste its credit.
      </p>
      <button
        type="button"
        className="btn sec block"
        onClick={() => {
          void openExternal(NCS_URL).then((opened) => {
            if (!opened) {
              toast(NO_BROWSER);
            }
          });
        }}
      >
        Open ncs.io
      </button>
    </Sheet>
  );
}
