import { useEffect, useRef, useState } from 'react';
import { detectCapabilities, type ExportCapabilities, planExport } from '../../engine/capabilities';
import { exportProofClip, type Mp4Summary, probeMp4 } from '../../engine/proofExport';
import { getAppInfo, type AppInfo } from '../../platform/appInfo';
import { saveFile } from '../../platform/saveFile';
import './ProofScreen.css';

/** Platforms where "Save copy" is offered. */
const DESKTOP_PLATFORMS = ['windows', 'macos', 'linux'];

/** The user-facing sentence for each reason an export cannot run. */
const UNSUPPORTED_TEXT = {
  'no-h264-encoder': 'This device cannot encode H.264 video',
  'no-webcodecs': "This device's web engine does not support video encoding (WebCodecs)",
} as const;

/** What the export produced and how long it took. */
interface ProofOutcome {
  /** The exported file. */
  file: Blob;
  /** An object URL for playing the file. */
  url: string;
  /** What probing the exported file found. */
  summary: Mp4Summary;
  /** Which AAC encoder the export used. */
  audioEncoder: 'native' | 'addon';
  /** Export time in seconds, not counting the probe. */
  elapsedSeconds: number;
}

/**
 * Turns a thrown value into a message a person can read.
 *
 * @param error - Whatever was thrown.
 * @returns The message.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Requests a screen wake lock so a phone does not sleep mid-export. Failures are ignored.
 *
 * @returns A function that releases the lock.
 */
async function holdWakeLock(): Promise<() => void> {
  try {
    const wakeLock = (navigator as { wakeLock?: WakeLock }).wakeLock;
    const sentinel = await wakeLock?.request('screen');
    return () => {
      void sentinel?.release().catch(() => undefined);
    };
  } catch {
    return () => undefined;
  }
}

/** The developer screen that exports a proof clip from three chosen files and reports the result. */
export function ProofScreen() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [caps, setCaps] = useState<ExportCapabilities | null | undefined>(undefined);
  const [video, setVideo] = useState<File | null>(null);
  const [image, setImage] = useState<File | null>(null);
  const [audio, setAudio] = useState<File | null>(null);
  const [duration, setDuration] = useState<5 | 60>(5);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [outcome, setOutcome] = useState<ProofOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    getAppInfo().then(
      (value) => {
        if (active) setInfo(value);
      },
      () => undefined,
    );
    detectCapabilities().then(
      (value) => {
        if (active) setCaps(value);
      },
      () => {
        if (active) setCaps(null);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const plan = caps === undefined ? null : planExport(caps);
  const canExport = plan?.ok === true && video && image && audio && !exporting;

  /** Runs the export with the chosen files and shows the outcome or the error. */
  async function runExport() {
    if (!video || !image || !audio) return;
    setExporting(true);
    setProgress(0);
    setError(null);
    setSavedPath(null);
    setOutcome(null);
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    const release = await holdWakeLock();
    try {
      const started = performance.now();
      const result = await exportProofClip(
        { video, image, audio },
        { durationSeconds: duration, onProgress: setProgress },
      );
      const elapsedSeconds = (performance.now() - started) / 1000;
      const summary = await probeMp4(result.file);
      const url = URL.createObjectURL(result.file);
      urlRef.current = url;
      setOutcome({
        file: result.file,
        url,
        summary,
        audioEncoder: result.plan.ok ? result.plan.audioEncoder : 'native',
        elapsedSeconds,
      });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      release();
      setExporting(false);
    }
  }

  /** Saves the exported file through the desktop save dialog. */
  async function runSave() {
    if (!outcome) return;
    setError(null);
    try {
      setSavedPath(await saveFile('social-sync-proof.mp4', outcome.file));
    } catch (caught) {
      setError(`Could not save: ${messageOf(caught)}`);
    }
  }

  return (
    <main className="proof">
      <a className="proof__back" href="#">
        Back
      </a>
      <h1>Export proof</h1>
      <p className="proof__meta">{info ? `v${info.version} · ${info.platform}` : ''}</p>

      <section aria-label="Device capabilities">
        <h2>This device</h2>
        {caps === undefined ? (
          <p>Checking encoders…</p>
        ) : (
          <p>
            H.264 encode: {caps?.h264Encode ? 'yes' : 'no'} · AAC encode:{' '}
            {caps?.aacEncode ? 'yes' : 'no'}
          </p>
        )}
        {plan && !plan.ok && (
          <p className="proof__problem" role="alert">
            {UNSUPPORTED_TEXT[plan.reason]}
          </p>
        )}
      </section>

      <form
        className="proof__form"
        onSubmit={(event) => {
          event.preventDefault();
          void runExport();
        }}
      >
        <label>
          Video
          <input
            type="file"
            accept="video/*"
            disabled={exporting}
            onChange={(event) => {
              setVideo(event.target.files?.[0] ?? null);
            }}
          />
        </label>
        <label>
          Image
          <input
            type="file"
            accept="image/*"
            disabled={exporting}
            onChange={(event) => {
              setImage(event.target.files?.[0] ?? null);
            }}
          />
        </label>
        <label>
          Audio
          <input
            type="file"
            accept="audio/*"
            disabled={exporting}
            onChange={(event) => {
              setAudio(event.target.files?.[0] ?? null);
            }}
          />
        </label>
        <fieldset disabled={exporting}>
          <legend>Clip length</legend>
          {([5, 60] as const).map((seconds) => (
            <label key={seconds} className="proof__choice">
              <input
                type="radio"
                name="duration"
                checked={duration === seconds}
                onChange={() => {
                  setDuration(seconds);
                }}
              />
              {seconds} s
            </label>
          ))}
        </fieldset>
        <button type="submit" disabled={!canExport}>
          Export
        </button>
      </form>

      {exporting && (
        <p>
          <label>
            Exporting… {Math.round(progress * 100)}%
            <progress max={1} value={progress} />
          </label>
        </p>
      )}

      {error && (
        <p className="proof__problem" role="alert">
          {error}
        </p>
      )}

      {outcome && (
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
          {info && DESKTOP_PLATFORMS.includes(info.platform) && (
            <>
              <button
                type="button"
                onClick={() => {
                  void runSave();
                }}
              >
                Save copy
              </button>
              {savedPath && <p>Saved to {savedPath}</p>}
            </>
          )}
        </section>
      )}
    </main>
  );
}
