import { type JSX, useId } from 'react';
import { formatDuration } from '../../common/format';
import { Icon } from '../../common/Icon';
import { ImportStatus } from '../../home/HomeParts';
import { mediaDisplaySize, type MediaEntry } from '../../../project/schema';
import { useEditorContext } from '../EditorContext';
import type { MediaImport } from '../useMediaImport';

/**
 * Describes a media file for the recent list.
 *
 * @param media - The media.
 * @returns For example `0:48, 1920 by 1080` for a video or `Image, 1600 by 900`.
 */
function describe(media: MediaEntry): string {
  const { width, height } = mediaDisplaySize(media);
  const size = `${String(width)} by ${String(height)}`;
  return media.kind === 'video'
    ? `${formatDuration(media.durationSeconds)}, ${size}`
    : `Image, ${size}`;
}

/**
 * The "From file" pane: the "Choose a video or image" button with its line, the copy progress
 * and refusal, and "Recent on this device", the videos and images in this project's media table.
 *
 * @param props - The import in progress (from `useMediaImport`), and what choosing a recent file does.
 * @returns The pane.
 */
export function FilePicker(props: {
  fileImport: MediaImport;
  onPick: (media: MediaEntry) => void;
}): JSX.Element {
  const { fileImport, onPick } = props;
  const { project, storage } = useEditorContext();
  const lineId = useId();
  const recent = project.media.filter((m) => m.kind !== 'audio');
  return (
    <>
      <div className="grp">
        <button
          type="button"
          className="drop"
          aria-label="Choose a video or image"
          aria-describedby={lineId}
          disabled={fileImport.importing !== null}
          onClick={fileImport.start}
        >
          <Icon name="file" />
          <b>Choose a video or image</b>
          <span id={lineId}>MP4, MOV, WebM, JPG or PNG from this device</span>
        </button>
      </div>
      <ImportStatus
        importing={fileImport.importing}
        what={fileImport.importing?.what ?? 'video'}
        copying={storage.mode === 'copy'}
        problem={fileImport.problem}
        onCancel={fileImport.cancel}
        onDismiss={fileImport.dismiss}
      />
      {recent.length > 0 && (
        <div className="grp">
          <span className="lab">Recent on this device</span>
          <div className="recent">
            {recent.map((media) => (
              <button
                key={media.id}
                type="button"
                disabled={fileImport.importing !== null}
                onClick={() => {
                  onPick(media);
                }}
              >
                <span className="sw16">
                  <Icon name={media.kind === 'video' ? 'cam' : 'image'} />
                </span>
                <span>
                  <b>{media.name}</b>
                  <small>{describe(media)}</small>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
