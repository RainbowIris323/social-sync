import { type JSX, useId } from 'react';
import type { Reframe } from '../../../project/schema';

/** The three modes, as the mockup names them, with the sub-labels and the small pictures. */
const MODES: readonly {
  mode: Reframe['mode'];
  name: string;
  hint: string;
  picture: JSX.Element;
}[] = [
  {
    mode: 'fill',
    name: 'Crop to fill',
    hint: 'Move the frame',
    picture: (
      <svg viewBox="0 0 44 72" aria-hidden="true">
        <rect
          x="1"
          y="1"
          width="42"
          height="70"
          rx="5"
          fill="#2a3136"
          stroke="#4a545b"
          strokeWidth="1.5"
        />
        <rect x="1" y="1" width="42" height="70" rx="5" fill="#2f5d55" />
        <path d="M7 52l8-6 6 3 8-9 8 5" stroke="#3fd0b4" strokeWidth="2" fill="none" />
      </svg>
    ),
  },
  {
    mode: 'fit',
    name: 'Fit with blur',
    hint: 'Whole screen shows',
    picture: (
      <svg viewBox="0 0 44 72" aria-hidden="true">
        <rect
          x="1"
          y="1"
          width="42"
          height="70"
          rx="5"
          fill="#33454a"
          stroke="#4a545b"
          strokeWidth="1.5"
        />
        <rect x="2" y="26" width="40" height="22" fill="#2f5d55" />
        <path d="M6 43l8-6 6 3 8-8 10 5" stroke="#3fd0b4" strokeWidth="2" fill="none" />
      </svg>
    ),
  },
  {
    mode: 'stacked',
    name: 'Stacked',
    hint: 'Two parts, one above the other',
    picture: (
      <svg viewBox="0 0 44 72" aria-hidden="true">
        <rect
          x="1"
          y="1"
          width="42"
          height="70"
          rx="5"
          fill="#2a3136"
          stroke="#4a545b"
          strokeWidth="1.5"
        />
        <rect x="2" y="2" width="40" height="33" rx="4" fill="#2f5d55" />
        <rect x="2" y="37" width="40" height="33" rx="4" fill="#3d4f58" />
        <path d="M8 26l8-6 6 3 8-8" stroke="#3fd0b4" strokeWidth="2" fill="none" />
        <rect x="8" y="46" width="22" height="4" rx="2" fill="#aab4b9" />
        <rect x="8" y="54" width="14" height="4" rx="2" fill="#7f8a90" />
      </svg>
    ),
  },
];

/**
 * The mockup's three mode buttons: a picture, the mode's name and a line saying what it does.
 *
 * @param props - The current mode and what choosing a mode does.
 * @returns The buttons.
 */
export function ModeButtons(props: {
  mode: Reframe['mode'];
  onChoose: (mode: Reframe['mode']) => void;
}): JSX.Element {
  const prefix = useId();
  return (
    <div className="modes">
      {MODES.map(({ mode, name, hint, picture }) => (
        <button
          key={mode}
          type="button"
          className="mode"
          aria-label={name}
          aria-describedby={`${prefix}-${mode}`}
          aria-pressed={props.mode === mode}
          onClick={() => {
            props.onChoose(mode);
          }}
        >
          {picture}
          {name}
          <small id={`${prefix}-${mode}`}>{hint}</small>
        </button>
      ))}
    </div>
  );
}
