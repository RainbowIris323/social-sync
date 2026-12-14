import { useEffect, useState } from 'react';

/** How long an export may go without progress before the screen says it may have stalled. */
export const STALL_SECONDS = 20;

/**
 * Turns a thrown value into a message a person can read.
 *
 * @param error - Whatever was thrown.
 * @returns The message.
 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * While the calling component is mounted, reports every uncaught error and unhandled promise
 * rejection in the window. On a phone there is no console, so this is how such failures are seen.
 *
 * @param report - Called with a readable message for each one. Keep it stable between renders.
 */
export function useWindowErrors(report: (message: string) => void): void {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      report(`Unexpected error: ${event.message || messageOf(event.error)}`);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      report(`Unexpected error: ${messageOf(event.reason)}`);
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, [report]);
}

/**
 * Tells whether an export has gone {@link STALL_SECONDS} seconds without progress. The export is
 * not cancelled; this only drives a notice.
 *
 * @param active - Whether an export is running.
 * @param tick - A number that changes on every progress report and at the start of each export,
 *   and never repeats.
 * @returns Whether the running export has made no progress for {@link STALL_SECONDS} seconds.
 */
export function useStallNotice(active: boolean, tick: number): boolean {
  // The tick at which the timer last ran out; it matches `tick` only while nothing has moved since.
  const [stalledAt, setStalledAt] = useState<number | null>(null);
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setStalledAt(tick);
    }, STALL_SECONDS * 1000);
    return () => {
      clearTimeout(timer);
    };
  }, [active, tick]);
  return active && stalledAt === tick;
}
