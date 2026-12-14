import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  detectCapabilities,
  type ExportCapabilities,
  findH264CodecString,
  planExport,
} from '../../engine/capabilities';
import { type ExportStage, exportProofClip, probeMp4 } from '../../engine/proofExport';
import { type AppInfo, DESKTOP_PLATFORMS, getAppInfo } from '../../platform/appInfo';
import { DeviceSection } from './DeviceSection';
import { type ProofOutcome, ResultSection, shareableFile } from './ResultSection';
import { messageOf, STALL_SECONDS, useStallNotice, useWindowErrors } from './useDiagnostics';
import './ProofScreen.css';

/** How far the running export has got. */
interface Progress {
  /** The fraction done, from 0 to 1. */
  fraction: number;
  /** The stage reported last, or `null` before the first report. */
  stage: ExportStage | null;
  /** Changes on every report and at each export's start, for the stall notice. */
  tick: number;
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
  const [h264Codec, setH264Codec] = useState<string | null | undefined>(undefined);
  const [video, setVideo] = useState<File | null>(null);
  const [image, setImage] = useState<File | null>(null);
  const [audio, setAudio] = useState<File | null>(null);
  const [duration, setDuration] = useState<5 | 60>(5);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<Progress>({ fraction: 0, stage: null, tick: 0 });
  const [outcome, setOutcome] = useState<ProofOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  const audioHintId = useId();
  const stalled = useStallNotice(exporting, progress.tick);

  /** Adds a line to the alert box, keeping what is already there. */
  const appendError = useCallback((message: string) => {
    setError((previous) => (previous ? `${previous}\n${message}` : message));
  }, []);
  useWindowErrors(appendError);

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
    findH264CodecString().then(
      (value) => {
        if (active) setH264Codec(value);
      },
      () => {
        if (active) setH264Codec(null);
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
    setProgress((previous) => ({ fraction: 0, stage: null, tick: previous.tick + 1 }));
    setError(null);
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
        {
          durationSeconds: duration,
          onProgress: (fraction, stage) => {
            setProgress((previous) => ({ fraction, stage, tick: previous.tick + 1 }));
          },
        },
      );
      const elapsedSeconds = (performance.now() - started) / 1000;
      const summary = await probeMp4(result.file);
      const url = URL.createObjectURL(result.file);
      urlRef.current = url;
      setOutcome({
        file: result.file,
        url,
        summary,
        audioEncoder: result.plan.audioEncoder,
        elapsedSeconds,
        shareFile: shareableFile(result.file),
      });
    } catch (caught) {
      // Appended, so an uncaught error reported during the export stays visible beside it.
      appendError(messageOf(caught));
    } finally {
      release();
      setExporting(false);
    }
  }

  return (
    <main className="proof">
      <a className="proof__back" href="#">
        Back
      </a>
      <h1>Export proof</h1>
      <p className="proof__meta">{info ? `v${info.version} · ${info.platform}` : ''}</p>

      <DeviceSection caps={caps} plan={plan} h264Codec={h264Codec} />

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
        <div>
          <label>
            Audio
            <input
              type="file"
              accept="audio/*,video/*"
              aria-describedby={audioHintId}
              disabled={exporting}
              onChange={(event) => {
                setAudio(event.target.files?.[0] ?? null);
              }}
            />
          </label>
          <p id={audioHintId} className="proof__hint">
            For the sync check, choose the same talking clip as both Video and Audio.
          </p>
        </div>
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
            Exporting… {Math.round(progress.fraction * 100)}%
            {progress.stage && ` · ${progress.stage}`}
            <progress max={1} value={progress.fraction} />
          </label>
        </p>
      )}

      {stalled && (
        <p className="proof__notice" role="status">
          No progress for {STALL_SECONDS} s — the encoder may have stalled.
        </p>
      )}

      {error && (
        <p className="proof__problem" role="alert">
          {error}
        </p>
      )}

      {outcome && (
        <ResultSection
          outcome={outcome}
          canSave={info !== null && DESKTOP_PLATFORMS.includes(info.platform)}
          onError={setError}
        />
      )}
    </main>
  );
}
