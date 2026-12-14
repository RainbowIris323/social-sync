/**
 * Requests a screen wake lock so a phone does not sleep mid-export, and asks for it again when
 * the page becomes visible after being hidden (the browser drops the lock while the page is
 * hidden). Failures, first or later, are ignored: without the lock the export still runs.
 *
 * @returns A function that releases the lock and stops asking again. It is safe to call twice.
 */
export async function holdWakeLock(): Promise<() => void> {
  const wakeLock = (navigator as { wakeLock?: WakeLock }).wakeLock;
  if (!wakeLock) {
    return () => undefined;
  }
  let held = true;
  let sentinel: WakeLockSentinel | null = null;

  /** Asks for the lock; a lock that arrives after the hold ended is let go at once. */
  const request = async (): Promise<void> => {
    try {
      const granted = await wakeLock.request('screen');
      if (held) {
        sentinel = granted;
      } else {
        await granted.release();
      }
    } catch {
      // No lock is not an error.
    }
  };
  const onVisible = (): void => {
    if (held && document.visibilityState === 'visible') {
      void request();
    }
  };

  await request();
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    if (!held) {
      return;
    }
    held = false;
    document.removeEventListener('visibilitychange', onVisible);
    void sentinel?.release().catch(() => undefined);
    sentinel = null;
  };
}
