import type { JSX } from 'react';

/**
 * The shapes of the mockup's icon symbols (docs/design/mockups/editor.html), on a 24 px grid,
 * drawn with a 1.8 px stroke by the `svg.ic` rule.
 */
const SHAPES = {
  back: <path d="M15 5l-7 7 7 7" />,
  undo: (
    <>
      <path d="M9 7L4.5 11.5 9 16" />
      <path d="M5 11.5h9.5a5 5 0 010 10H12" />
    </>
  ),
  redo: (
    <>
      <path d="M15 7l4.5 4.5L15 16" />
      <path d="M19 11.5H9.5a5 5 0 000 10H12" />
    </>
  ),
  play: <path d="M8 5.5v13a1 1 0 001.5.86l10.5-6.5a1 1 0 000-1.72L9.5 4.64A1 1 0 008 5.5z" />,
  pause: (
    <>
      <rect x="6" y="5" width="4.2" height="14" rx="1.2" />
      <rect x="13.8" y="5" width="4.2" height="14" rx="1.2" />
    </>
  ),
  split: (
    <>
      <circle cx="6" cy="6.5" r="2.6" />
      <circle cx="6" cy="17.5" r="2.6" />
      <path d="M8.2 8L20 17M8.2 16L20 7" />
    </>
  ),
  trash: <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.5 11v5.5M13.5 11v5.5" />,
  reframe: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <rect x="9" y="3" width="6" height="18" rx="1.5" />
    </>
  ),
  overlay: (
    <>
      <rect x="5" y="2.5" width="14" height="19" rx="2.5" />
      <rect x="7.5" y="5.5" width="9" height="5.5" rx="1" />
    </>
  ),
  text: <path d="M5 6.5V5h14v1.5M12 5v14M9 19h6" />,
  cc: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M6.5 13h5M13.5 13h4M6.5 16h3M11.5 16h6" />
    </>
  ),
  music: (
    <>
      <path d="M9 18V6l10-2v12" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </>
  ),
  vol: (
    <>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="M15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4.5 4.5 0 006.4.4l3-3a4.5 4.5 0 00-6.4-6.4l-1.2 1.2" />
      <path d="M14 10a4.5 4.5 0 00-6.4-.4l-3 3a4.5 4.5 0 006.4 6.4l1.2-1.2" />
    </>
  ),
  file: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <circle cx="9" cy="10" r="1.8" />
      <path d="M4 18l5.5-5 4 3.5 2.5-2 4.5 4" />
    </>
  ),
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" />
      <path d="M15.5 8.5V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7.5a2 2 0 002 2h2.5" />
    </>
  ),
  share: (
    <>
      <path d="M12 3.5v12M7.5 8L12 3.5 16.5 8" />
      <path d="M5 12v7.5h14V12" />
    </>
  ),
  save: (
    <>
      <path d="M12 4v11.5M7.5 11L12 15.5 16.5 11" />
      <path d="M5 19.5h14" />
    </>
  ),
  more: (
    <>
      <circle cx="5.5" cy="12" r=".9" />
      <circle cx="12" cy="12" r=".9" />
      <circle cx="18.5" cy="12" r=".9" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" />
    </>
  ),
  wave: <path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 7v10M21 12h0" />,
  sort: <path d="M7 5v14M4 16l3 3 3-3M14 7h6M14 12h4.5M14 17h3" />,
  views: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </>
  ),
  rec: (
    <>
      <rect x="2.5" y="5" width="19" height="12" rx="2" />
      <path d="M8 20.5h8M12 17v3.5" />
    </>
  ),
  cam: (
    <>
      <rect x="2.5" y="6.5" width="13" height="11" rx="2.5" />
      <path d="M15.5 11l6-3.5v9l-6-3.5" />
    </>
  ),
} satisfies Record<string, JSX.Element>;

/** The name of one of the mockup's icons, its symbol id without the `i-` prefix. */
export type IconName = keyof typeof SHAPES;

/**
 * One of the mockup's line icons, 22 px by default (the `svg.ic` rule). It is decoration: the
 * control that holds it carries the accessible name.
 *
 * @param props - The icon's name, and an extra class for its size or colour.
 * @returns The icon.
 */
export function Icon({ name, className }: { name: IconName; className?: string }): JSX.Element {
  return (
    <svg
      className={className === undefined ? 'ic' : `ic ${className}`}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {SHAPES[name]}
    </svg>
  );
}

/**
 * The Social Sync mark: the mockup's `logo` symbol, two frames and a play triangle.
 *
 * @returns The mark, as decoration.
 */
export function Logo(): JSX.Element {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect
        x="4"
        y="3"
        width="15"
        height="24"
        rx="4"
        fill="none"
        stroke="#3fd0b4"
        strokeWidth="2.4"
      />
      <rect x="13" y="6" width="15" height="24" rx="4" fill="#3fd0b4" />
      <path d="M18.5 14.2v7.6l6-3.8z" fill="#05241e" />
    </svg>
  );
}
