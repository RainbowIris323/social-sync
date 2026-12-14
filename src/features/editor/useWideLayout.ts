import { useMemo, useState, useSyncExternalStore } from 'react';

/** The app width from which the editor uses its desktop layout, as the stylesheets' container query. */
export const DESKTOP_WIDTH = 900;

/**
 * Tells whether an element is at least `DESKTOP_WIDTH` wide, following its size. Used to leave out
 * what only the desktop layout shows, so that a phone's page has no hidden duplicate controls.
 * It is measured before the first paint, so the desktop layout has no empty frame, and it still
 * works where there is no `ResizeObserver` (it is then measured at each render).
 *
 * @returns `wide`, true from 900 px, and `measure`, to pass as the `ref` of the element, normally
 *   the editor's root.
 */
export function useWideLayout(): { wide: boolean; measure: (element: HTMLElement | null) => void } {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const store = useMemo(
    () => ({
      subscribe: (onChange: () => void): (() => void) => {
        if (!target || typeof ResizeObserver === 'undefined') {
          return () => undefined;
        }
        const observer = new ResizeObserver(onChange);
        observer.observe(target);
        return () => {
          observer.disconnect();
        };
      },
      read: (): boolean => (target?.clientWidth ?? 0) >= DESKTOP_WIDTH,
    }),
    [target],
  );
  const wide = useSyncExternalStore(store.subscribe, store.read, () => false);
  return { wide, measure: setTarget };
}
