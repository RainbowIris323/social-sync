import { type RefObject, useEffect, useState } from 'react';

/** The app width from which the editor uses its desktop layout, as the stylesheets' container query. */
export const DESKTOP_WIDTH = 900;

/**
 * Tells whether an element is at least `DESKTOP_WIDTH` wide, following its size. Used to leave out
 * what only the desktop layout shows, so that a phone's page has no hidden duplicate controls.
 *
 * @param element - The element, normally the editor's root.
 * @returns `true` from 900 px; `false` before the first measure and where there is no
 *   `ResizeObserver`.
 */
export function useWideLayout(element: RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const target = element.current;
    if (!target || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      setWide(target.clientWidth >= DESKTOP_WIDTH);
    });
    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return wide;
}
