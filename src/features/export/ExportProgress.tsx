import type { JSX } from 'react';
import type { ExportStage } from '../../engine/exportProject';
import { exportStep } from './exportFileName';

/** The sheet's steps, in order. */
const STEPS = ['Checking this device', 'Rendering video and sound', 'Writing the file'] as const;

/** The ring's radius in its 120-unit square, and so its circumference. */
const RADIUS = 52;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * The export in progress: the ring with its percentage, the size line and the steps.
 *
 * @param props - How far the export is (0 to 1), its stage, the size line's estimate in megabytes
 *   and the picture size and frame rate to name.
 * @returns The progress view.
 */
export function ExportProgress(props: {
  fraction: number;
  stage: ExportStage;
  megabytes: number;
  summary: string;
}): JSX.Element {
  const { fraction, stage, megabytes, summary } = props;
  const percent = Math.floor(Math.min(1, Math.max(0, fraction)) * 100);
  const current = exportStep(stage);
  return (
    <div className="exp-prog">
      <div
        className="ring"
        role="progressbar"
        aria-label="Export progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle className="ring-track" cx="60" cy="60" r={RADIUS} />
          <circle
            className="ring-arc"
            cx="60"
            cy="60"
            r={RADIUS}
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - percent / 100)}
          />
        </svg>
        <b>{percent}%</b>
      </div>
      <div className="exp-size">{`${summary}, about ${String(megabytes)} MB`}</div>
      <ol className="steps">
        {STEPS.map((step, index) => (
          <li
            key={step}
            className={index < current ? 'done' : index === current ? 'now' : undefined}
            aria-current={index === current ? 'step' : undefined}
          >
            {step}
            {index < current && <span className="sr">, done</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}
