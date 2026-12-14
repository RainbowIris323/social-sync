import { type JSX, useCallback, useEffect, useRef, useState } from 'react';
import {
  checkExportable,
  describeFailure,
  estimateExportBytes,
  type ExportResult as ExportOutput,
  exportProject,
  type ExportStage,
} from '../../engine/exportProject';
import { createVisibilityPauseGate } from '../../engine/pauseGate';
import { DESKTOP_PLATFORMS } from '../../platform/appInfo';
import { recordError } from '../../platform/errorLog';
import { holdWakeLock } from '../../platform/wakeLock';
import { buildDescription } from '../../project/description';
import { CANVAS, FPS } from '../../project/layout';
import type { Project } from '../../project/schema';
import { totalDuration } from '../../project/timeline';
import { STALL_SECONDS, useStallNotice } from '../common/useDiagnostics';
import { useEditorContext } from '../editor/EditorContext';
import { Sheet } from '../editor/Sheet';
import { accessOf } from '../editor/mediaSession';
import { ExportProgress } from './ExportProgress';
import { ExportResult } from './ExportResult';
import { exportFileName } from './exportFileName';
import './ExportSheet.css';

/** What the sheet is showing. */
type Phase =
  | { kind: 'running'; fraction: number; stage: ExportStage; tick: number }
  | { kind: 'done'; project: Project; output: ExportOutput }
  | { kind: 'failed'; message: string };

/**
 * The Export sheet: it starts exporting the project as the editor would save it, shows the
 * progress, then the finished video with Share or Save copy and the description to post, or why
 * it failed with "Try again". Closing it cancels an export in progress, silently.
 *
 * @returns The sheet.
 */
export function ExportSheet(): JSX.Element {
  const { project, gestureBase, media, platform, player, openSheet } = useEditorContext();
  const [phase, setPhase] = useState<Phase>({
    kind: 'running',
    fraction: 0,
    stage: 'checking the device',
    tick: 0,
  });
  // Counts the starts; "Try again" adds one, which restarts the effect below.
  const [attempt, setAttempt] = useState(0);
  const running = phase.kind === 'running';
  const stalled = useStallNotice(running, running ? phase.tick : 0);

  // What the export reads when it starts: the project as the editor would save it.
  const source = gestureBase ?? project;
  const latest = useRef({ project: source, media, platform, player });
  useEffect(() => {
    latest.current = { project: source, media, platform, player };
  });

  // The media the project uses that has not been looked for yet; the export waits for them.
  const waiting = source.segments
    .map((segment) => segment.mediaId)
    .concat(source.overlays.map((overlay) => overlay.mediaId))
    .some((id) => !media.has(id));
  // Latched, so that statuses changing during the export never restart it.
  const [go, setGo] = useState(!waiting);
  if (!waiting && !go) {
    setGo(true);
  }

  useEffect(() => {
    if (!go) {
      return undefined;
    }
    const controller = new AbortController();
    const cancelled = (): boolean => controller.signal.aborted;
    let gate: ReturnType<typeof createVisibilityPauseGate> | null = null;
    let release: (() => void) | null = null;
    /** Lets go of the wake lock and the gate, whatever the export is doing. Safe to repeat. */
    const letGo = (): void => {
      const [oldGate, oldRelease] = [gate, release];
      gate = null;
      release = null;
      oldGate?.dispose();
      oldRelease?.();
    };
    /**
     * Exports, then shows the result or the failure. A cancel the person asked for shows nothing.
     */
    async function run(): Promise<void> {
      try {
        const snapshot = latest.current;
        snapshot.player.pause();
        const access = accessOf(snapshot.media);
        const verdict = checkExportable(
          snapshot.project,
          new Set(access.keys()),
          snapshot.platform,
        );
        if (!verdict.ok) {
          setPhase({ kind: 'failed', message: verdict.message });
          return;
        }
        gate = createVisibilityPauseGate(document);
        const lock = await holdWakeLock();
        if (cancelled()) {
          // The sheet closed while the lock was being asked for.
          lock();
          return;
        }
        release = lock;
        const output = await exportProject(
          { project: snapshot.project, access, platform: snapshot.platform },
          {
            signal: controller.signal,
            pauseGate: gate,
            onProgress: (fraction, stage) => {
              if (!cancelled()) {
                setPhase((previous) => ({
                  kind: 'running',
                  fraction,
                  stage,
                  tick: previous.kind === 'running' ? previous.tick + 1 : 1,
                }));
              }
            },
          },
        );
        if (!cancelled()) {
          setPhase({ kind: 'done', project: snapshot.project, output });
        }
      } catch (caught) {
        if (!cancelled()) {
          const message = describeFailure(caught, gate?.interruptions ?? 0).message;
          recordError(`The export failed: ${message}`);
          setPhase({ kind: 'failed', message });
        }
      } finally {
        letGo();
      }
    }

    // Started after the effect has run, so that the extra mount `StrictMode` makes in development
    // cancels before anything starts.
    let live = true;
    queueMicrotask(() => {
      if (live) {
        void run();
      }
    });

    return () => {
      live = false;
      controller.abort();
      letGo();
    };
  }, [attempt, go]);

  const close = useCallback(() => {
    openSheet(null);
  }, [openSheet]);

  const tryAgain = (): void => {
    setPhase((previous) => ({
      kind: 'running',
      fraction: 0,
      stage: 'checking the device',
      tick: previous.kind === 'running' ? previous.tick + 1 : 1,
    }));
    setAttempt((previous) => previous + 1);
  };

  const title =
    phase.kind === 'running'
      ? 'Exporting'
      : phase.kind === 'done'
        ? 'Your short is ready'
        : "Couldn't export";
  return (
    // A stray tap beside the sheet would cancel the export or lose the finished file.
    <Sheet title={title} label="Export" scrimCloses={false} onClose={close}>
      <div className="exp">
        {phase.kind === 'running' && (
          <>
            <ExportProgress
              fraction={phase.fraction}
              stage={phase.stage}
              megabytes={Math.max(
                1,
                Math.round(estimateExportBytes(totalDuration(source.segments)) / 1e6),
              )}
              summary={`${String(CANVAS.width)} by ${String(CANVAS.height)}, ${String(FPS)} fps`}
            />
            {stalled && (
              <p className="exp-problem" role="status">
                {`No progress for ${String(STALL_SECONDS)} s. The export may be stuck. Close this sheet to stop it.`}
              </p>
            )}
          </>
        )}
        {phase.kind === 'done' && (
          <ExportResult
            file={phase.output.file}
            fileName={exportFileName(phase.project.name)}
            title={phase.project.name}
            durationSeconds={phase.output.durationSeconds}
            description={buildDescription(phase.project)}
            canSave={DESKTOP_PLATFORMS.includes(platform)}
          />
        )}
        {phase.kind === 'failed' && (
          <div className="exp-fail">
            <p className="exp-problem" role="alert">
              {phase.message}
            </p>
            <button type="button" className="btn pri" onClick={tryAgain}>
              Try again
            </button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
