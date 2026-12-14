import { useState } from 'react';
import type { AudioEncoderChoice } from '../../engine/capabilities';
import type { Mp4Summary } from '../../engine/proofExport';
import { saveFile } from '../../platform/saveFile';
import { messageOf } from './useDiagnostics';

/** The file name the exported clip is saved and shared under. */
const FILE_NAME = 'social-sync-proof.mp4';

/** What the export produced and how long it took. */
export interface ProofOutcome {
  /** The exported file. */
  file: Blob;
  /** An object URL for playing the file. */
  url: string;
  /** What probing the exported file found. */
  summary: Mp4Summary;
  /** Which AAC encoder the export used. */
  audioEncoder: AudioEncoderChoice;
  /** Export time in seconds, not counting the probe. */
  elapsedSeconds: number;
  /** The file to hand to the share sheet, or `null` when the device cannot share it. */
  shareFile: File | null;
}

/** The Web Share API, which not every web view has. */
type MaybeShare = Partial<Pick<Navigator, 'canShare' | 'share'>>;

/**
 * Wraps the exported clip as a named MP4 file if the device can share it.
 *
 * @param blob - The exported clip.
 * @returns The file, or `null` when `navigator.canShare` is missing or refuses it.
 */
export function shareableFile(blob: Blob): File | null {
  const file = new File([blob], FILE_NAME, { type: 'video/mp4' });
  return (navigator as MaybeShare).canShare?.({ files: [file] }) === true ? file : null;
}

/** What {@link ResultSection} shows and how it reports problems. */
export interface ResultSectionProps {
  /** The finished export. */
  outcome: ProofOutcome;
  /** Whether to offer "Save copy", which needs a desktop save dialog. */
  canSave: boolean;
  /** Sets the screen's alert text; `null` clears it. */
  onError: (message: string | null) => void;
}

/**
 * The result of a finished export: a player, the probed facts about the file, and ways to get the
 * file out of the app ("Share / save to Photos" where the device can share files, "Save copy" on
 * desktop).
 *
 * @param props - The outcome, whether saving is offered, and where to report errors.
 * @returns The section.
 */
export function ResultSection({ outcome, canSave, onError }: ResultSectionProps) {
  const [savedPath, setSavedPath] = useState<string | null>(null);

  /** Saves the exported file through the desktop save dialog. */
  async function runSave() {
    onError(null);
    try {
      setSavedPath(await saveFile(FILE_NAME, outcome.file));
    } catch (caught) {
      onError(`Could not save: ${messageOf(caught)}`);
    }
  }

  /** Opens the system share sheet with the exported file, from which it can be saved to Photos. */
  async function runShare() {
    if (!outcome.shareFile) return;
    onError(null);
    try {
      await navigator.share({ files: [outcome.shareFile] });
    } catch (caught) {
      // Closing the share sheet without choosing anything is not an error.
      if (caught instanceof DOMException && caught.name === 'AbortError') return;
      onError(`Could not share: ${messageOf(caught)}`);
    }
  }

  return (
    <section aria-label="Result" className="proof__result">
      <h2>Result</h2>
      <video data-testid="result-video" src={outcome.url} controls playsInline />
      <dl>
        <dt>Resolution</dt>
        <dd>
          {outcome.summary.width}×{outcome.summary.height}
        </dd>
        <dt>Video codec</dt>
        <dd>{outcome.summary.videoCodec}</dd>
        <dt>Audio codec</dt>
        <dd>{outcome.summary.audioCodec ?? 'none'}</dd>
        <dt>Duration</dt>
        <dd>{outcome.summary.durationSeconds.toFixed(1)} s</dd>
        <dt>Audio encoder</dt>
        <dd>{outcome.audioEncoder}</dd>
        <dt>Size</dt>
        <dd>{(outcome.file.size / 1_000_000).toFixed(1)} MB</dd>
        <dt>Export time</dt>
        <dd>{outcome.elapsedSeconds.toFixed(1)} s</dd>
      </dl>
      <div className="proof__actions">
        {outcome.shareFile && (
          <button
            type="button"
            onClick={() => {
              void runShare();
            }}
          >
            Share / save to Photos
          </button>
        )}
        {canSave && (
          <button
            type="button"
            onClick={() => {
              void runSave();
            }}
          >
            Save copy
          </button>
        )}
      </div>
      {savedPath && <p>Saved to {savedPath}</p>}
    </section>
  );
}
