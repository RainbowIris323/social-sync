/**
 * Tells an export when to wait: on a phone the app may be sent to the background, where the
 * system pauses or stops WebCodecs work, so the export waits until it is back.
 */
export interface PauseGate {
  /** Whether the export should wait now. */
  readonly paused: boolean;
  /** How many times the gate has paused since it was made, counting a start in the paused state. */
  readonly interruptions: number;
  /**
   * Waits until the gate is open.
   *
   * @returns A promise that settles at once when the gate is open, or when it next opens.
   */
  whenResumed(): Promise<void>;
}

/**
 * Makes a pause gate that is paused while the page is hidden (`visibilityState === 'hidden'`),
 * as it is when the app goes to the background.
 *
 * @param doc - The document to watch, usually `document`.
 * @returns The gate, with `dispose()` to stop watching; call it when the export ends.
 */
export function createVisibilityPauseGate(
  doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>,
): PauseGate & { dispose(): void } {
  let paused = doc.visibilityState === 'hidden';
  // Starting hidden counts as an interruption: the export waits from its first step.
  let interruptions = paused ? 1 : 0;
  let waiters: (() => void)[] = [];

  const onChange = (): void => {
    const hidden = doc.visibilityState === 'hidden';
    if (hidden && !paused) {
      interruptions++;
    }
    paused = hidden;
    if (!paused) {
      const resume = waiters;
      waiters = [];
      for (const resolve of resume) {
        resolve();
      }
    }
  };
  doc.addEventListener('visibilitychange', onChange);

  return {
    get paused() {
      return paused;
    },
    get interruptions() {
      return interruptions;
    },
    whenResumed() {
      if (!paused) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    },
    dispose() {
      doc.removeEventListener('visibilitychange', onChange);
      // Nothing will open the gate any more, so nobody is left waiting on it.
      paused = false;
      const resume = waiters;
      waiters = [];
      for (const resolve of resume) {
        resolve();
      }
    },
  };
}

/**
 * Waits until a gate opens or a signal aborts, whichever comes first. A signal that has already
 * aborted ends the wait at once.
 *
 * @param gate - The gate.
 * @param signal - The signal, if any.
 * @returns A promise that settles when the gate is open or the signal has aborted; the caller
 * checks which.
 */
export async function whenResumedOrAborted(
  gate: PauseGate,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (!signal) {
    await gate.whenResumed();
    return;
  }
  if (signal.aborted) {
    return;
  }
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<void>((resolve) => {
    onAbort = resolve;
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    await Promise.race([gate.whenResumed(), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
