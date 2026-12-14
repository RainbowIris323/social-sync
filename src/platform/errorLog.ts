/** An error the app recorded, for the diagnostics screen. */
export interface LoggedError {
  /** When it happened, in milliseconds since 1970. */
  at: number;
  /** What happened, as a sentence. */
  message: string;
}

/** The most errors kept; older ones are dropped. */
const LIMIT = 50;

let errors: readonly LoggedError[] = [];
const listeners = new Set<() => void>();

/**
 * Records an error, keeping the last 50. On a phone there is no console, so the diagnostics
 * screen lists these. `main.tsx` feeds it every uncaught error and unhandled rejection.
 *
 * @param message - What happened.
 */
export function recordError(message: string): void {
  errors = [...errors, { at: Date.now(), message }].slice(-LIMIT);
  for (const listener of [...listeners]) {
    listener();
  }
}

/**
 * Returns the recorded errors, oldest first. The array is replaced, not changed, on each new
 * error, as React's `useSyncExternalStore` expects.
 *
 * @returns The errors.
 */
export function getErrors(): readonly LoggedError[] {
  return errors;
}

/**
 * Calls a listener after each recorded error.
 *
 * @param listener - The listener.
 * @returns A function that removes the listener.
 */
export function subscribeErrors(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
