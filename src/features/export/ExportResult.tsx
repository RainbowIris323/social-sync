import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import { revealFile } from '../../platform/revealFile';
import { saveFile } from '../../platform/saveFile';
import { Icon } from '../common/Icon';
import { formatTime } from '../common/format';
import { shareableFile, shareFile } from '../common/shareableFile';
import { messageOf } from '../common/useDiagnostics';
import { DescriptionBlock } from './DescriptionBlock';

/**
 * The finished short: a player, its name, length and size, "Share" where the device can share
 * files, "Save copy" on desktop (then where it went and "Show in folder"), and the description.
 * Where neither is possible a line in the sheet's problem style says so, since the video then
 * cannot leave the app.
 *
 * @param props - The exported video, the name it is saved and shared under, the project's name,
 *   the video's length in seconds, the description, and whether the device has a save dialog.
 * @returns The finished view.
 */
export function ExportResult(props: {
  file: Blob;
  fileName: string;
  title: string;
  durationSeconds: number;
  description: string;
  canSave: boolean;
}): JSX.Element {
  const { file, fileName, title, durationSeconds, description, canSave } = props;
  const video = useRef<HTMLVideoElement>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const shareable = useMemo(() => shareableFile(file, fileName), [file, fileName]);

  // The player's address lives as long as the file is shown, and is given back after.
  useEffect(() => {
    const created = URL.createObjectURL(file);
    if (video.current) {
      video.current.src = created;
    }
    return () => {
      URL.revokeObjectURL(created);
    };
  }, [file]);

  /** Opens the system share sheet. */
  async function share(): Promise<void> {
    if (!shareable) {
      return;
    }
    setProblem(null);
    try {
      await shareFile(shareable);
    } catch (caught) {
      setProblem(`Could not share: ${messageOf(caught)}`);
    }
  }

  /** Saves a copy where the person chooses. */
  async function save(): Promise<void> {
    setProblem(null);
    try {
      const path = await saveFile(fileName, file);
      if (path !== null) {
        setSavedPath(path);
      }
    } catch (caught) {
      setProblem(`Could not save: ${messageOf(caught)}`);
    }
  }

  /** Shows the saved copy in its folder. */
  async function reveal(path: string): Promise<void> {
    setProblem(null);
    try {
      await revealFile(path);
    } catch (caught) {
      setProblem(`Could not open the folder: ${messageOf(caught)}`);
    }
  }

  const megabytes = (file.size / 1_000_000).toFixed(1);
  return (
    <div className="exp-res">
      <div className="res-top">
        <video ref={video} className="res-video" controls playsInline aria-label="Your short" />
        <div>
          <span className="ok">
            <Icon name="check" />
            Ready to post
          </span>
          <b>{title}</b>
          <small className="num">{`${formatTime(durationSeconds)}, ${megabytes} MB`}</small>
          {savedPath !== null && <small className="res-path">{`Saved to ${savedPath}`}</small>}
        </div>
      </div>
      {shareable === null && !canSave && (
        <p className="exp-problem" role="status">
          This device can't share or save the video from the app yet.
        </p>
      )}
      {(shareable !== null || canSave) && (
        <div className="share">
          {shareable !== null && (
            <button
              type="button"
              className="btn pri"
              onClick={() => {
                void share();
              }}
            >
              <Icon name="share" />
              Share
            </button>
          )}
          {canSave && (
            <button
              type="button"
              className="btn sec"
              onClick={() => {
                void save();
              }}
            >
              <Icon name="save" />
              Save copy
            </button>
          )}
        </div>
      )}
      {savedPath !== null && (
        <button
          type="button"
          className="btn sec block res-reveal"
          onClick={() => {
            void reveal(savedPath);
          }}
        >
          Show in folder
        </button>
      )}
      {problem !== null && (
        <p className="exp-problem" role="alert">
          {problem}
        </p>
      )}
      <DescriptionBlock text={description} />
    </div>
  );
}
