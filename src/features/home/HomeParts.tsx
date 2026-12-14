import type { JSX } from 'react';
import { Icon } from '../common/Icon';

/**
 * The picture of the empty projects home (the mockup's empty state): a dashed phone with a
 * picture, a title bar and a plus.
 *
 * @returns The drawing, hidden from assistive technology.
 */
export function EmptyArt(): JSX.Element {
  return (
    <svg className="art" viewBox="0 0 150 200" aria-hidden="true">
      <rect
        x="30"
        y="14"
        width="96"
        height="170"
        rx="16"
        fill="#20262a"
        stroke="#4a545b"
        strokeWidth="2"
        strokeDasharray="6 6"
      />
      <rect x="10" y="44" width="70" height="40" rx="8" fill="#2a3136" />
      <path d="M18 76l14-12 10 8 8-5 22 9z" fill="#4a545b" />
      <rect x="40" y="120" width="76" height="12" rx="4" fill="#3fd0b4" />
      <rect x="52" y="142" width="52" height="7" rx="3" fill="#4a545b" />
      <rect x="58" y="154" width="40" height="7" rx="3" fill="#4a545b" />
      <circle cx="118" cy="40" r="18" fill="#3fd0b4" />
      <path d="M118 31v18M109 40h18" stroke="#05241e" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The progress of a "New short" import, with Cancel, and the reason the last one was refused,
 * with OK. Each uses the mockup's progress card (`.gen`).
 *
 * @param props - The import's progress (`fraction` is `null` when it is not known), what it
 *   copies (a video unless said), whether it copies, the card's words when they are not about
 *   copying or opening, the refusal, and what Cancel and OK do.
 * @returns The cards, or nothing.
 */
export function ImportStatus(props: {
  importing: { fraction: number | null } | null;
  /** What is being copied, for the card's words; `video` by default. */
  what?: 'video' | 'image' | 'file';
  copying: boolean;
  /** The card's words, and the progress bar's name, in place of "Copying your video" and the like. */
  doing?: string;
  problem: string | null;
  onCancel: () => void;
  onDismiss: () => void;
}): JSX.Element {
  const { importing, what = 'video', copying, doing, problem, onCancel, onDismiss } = props;
  const words = doing ?? (copying ? `Copying your ${what}` : `Opening your ${what}`);
  return (
    <>
      {importing && (
        <div className="gen grp">
          <span className="gi">
            <Icon name="cam" />
          </span>
          <span className="gt">
            <b>{words}</b>
            {importing.fraction !== null && (
              <>
                <small>{Math.round(importing.fraction * 100)}%</small>
                <span
                  className="bar"
                  role="progressbar"
                  aria-label={doing ?? `Copying your ${what}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(importing.fraction * 100)}
                >
                  <i style={{ width: `${String(importing.fraction * 100)}%` }} />
                </span>
              </>
            )}
          </span>
          <button type="button" className="btn sec" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
      {problem !== null && (
        <div className="gen bad grp" role="alert">
          <span className="gi">
            <Icon name="x" />
          </span>
          <span className="gt">{problem}</span>
          <button type="button" className="btn sec" onClick={onDismiss}>
            OK
          </button>
        </div>
      )}
    </>
  );
}
