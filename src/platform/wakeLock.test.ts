// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdWakeLock } from './wakeLock';

/** Installs a fake `navigator.wakeLock` whose requests are recorded. */
function fakeWakeLock(fail = false) {
  const release = vi.fn(() => Promise.resolve());
  const request = vi.fn(() =>
    fail ? Promise.reject(new Error('no')) : Promise.resolve({ release }),
  );
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
  return { request, release };
}

/** Pretends the page is hidden or visible and tells the listeners. */
function setVisibility(state: 'hidden' | 'visible'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'wakeLock');
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('holdWakeLock', () => {
  it('asks again when the page becomes visible, until released', async () => {
    const { request, release } = fakeWakeLock();
    const stop = await holdWakeLock();
    expect(request).toHaveBeenCalledTimes(1);
    setVisibility('hidden');
    expect(request).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);
    stop();
    stop();
    expect(release).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('ignores a failed request and does nothing without the API', async () => {
    fakeWakeLock(true);
    const stop = await holdWakeLock();
    setVisibility('visible');
    expect(() => {
      stop();
    }).not.toThrow();
    Reflect.deleteProperty(navigator, 'wakeLock');
    expect(() => {
      void holdWakeLock();
    }).not.toThrow();
  });
});
