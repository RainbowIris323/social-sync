/**
 * Requests a screen wake lock so a phone does not sleep mid-export. Failures are ignored: without
 * the lock the export still runs.
 *
 * @returns A function that releases the lock; it does nothing if no lock was granted.
 */
export async function holdWakeLock(): Promise<() => void> {
  try {
    const wakeLock = (navigator as { wakeLock?: WakeLock }).wakeLock;
    const sentinel = await wakeLock?.request('screen');
    return () => {
      void sentinel?.release().catch(() => undefined);
    };
  } catch {
    return () => undefined;
  }
}
