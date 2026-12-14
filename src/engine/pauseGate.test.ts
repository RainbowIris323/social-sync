import { describe, expect, it, vi } from 'vitest';
import { createVisibilityPauseGate, type PauseGate, whenResumedOrAborted } from './pauseGate';

/** A stand-in for `document`: its visibility can be changed and its listeners counted. */
class FakeDocument {
  /** The page's visibility. */
  visibilityState: DocumentVisibilityState = 'visible';

  /** The `visibilitychange` listeners added and not removed. */
  readonly listeners = new Set<EventListenerOrEventListenerObject>();

  /**
   * Adds a listener.
   *
   * @param type - The event type; only `visibilitychange` is kept.
   * @param listener - The listener.
   */
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type === 'visibilitychange') {
      this.listeners.add(listener);
    }
  }

  /**
   * Removes a listener.
   *
   * @param type - The event type.
   * @param listener - The listener.
   */
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type === 'visibilitychange') {
      this.listeners.delete(listener);
    }
  }

  /**
   * Changes the visibility and tells the listeners.
   *
   * @param state - The new visibility.
   */
  set(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    const event = new Event('visibilitychange');
    for (const listener of [...this.listeners]) {
      if (typeof listener === 'function') {
        listener(event);
      } else {
        listener.handleEvent(event);
      }
    }
  }
}

/**
 * Makes a gate over a fake document.
 *
 * @returns The document and the gate.
 */
function setup(): { doc: FakeDocument; gate: ReturnType<typeof createVisibilityPauseGate> } {
  const doc = new FakeDocument();
  const gate = createVisibilityPauseGate(doc);
  return { doc, gate };
}

/**
 * Tells whether a promise has settled, after letting pending callbacks run.
 *
 * @param promise - The promise.
 * @returns Whether it settled.
 */
async function hasSettled(promise: Promise<void>): Promise<boolean> {
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return settled;
}

describe('createVisibilityPauseGate', () => {
  it('is paused while the page is hidden', () => {
    const { doc, gate } = setup();
    expect(gate.paused).toBe(false);
    doc.set('hidden');
    expect(gate.paused).toBe(true);
    doc.set('visible');
    expect(gate.paused).toBe(false);
    gate.dispose();
  });

  it('starts paused when the page is already hidden', () => {
    const doc = new FakeDocument();
    doc.visibilityState = 'hidden';
    const gate = createVisibilityPauseGate(doc);
    expect(gate.paused).toBe(true);
    // The export waits from its first step, which counts as an interruption.
    expect(gate.interruptions).toBe(1);
    doc.set('visible');
    doc.set('hidden');
    expect(gate.interruptions).toBe(2);
    gate.dispose();
  });

  it('settles whenResumed only once the page is visible again', async () => {
    const { doc, gate } = setup();
    expect(await hasSettled(gate.whenResumed())).toBe(true);

    doc.set('hidden');
    const waiting = gate.whenResumed();
    expect(await hasSettled(waiting)).toBe(false);
    doc.set('hidden');
    expect(await hasSettled(waiting)).toBe(false);
    doc.set('visible');
    expect(await hasSettled(waiting)).toBe(true);
    gate.dispose();
  });

  it('counts each time the page became hidden', () => {
    const { doc, gate } = setup();
    expect(gate.interruptions).toBe(0);
    doc.set('hidden');
    doc.set('hidden');
    expect(gate.interruptions).toBe(1);
    doc.set('visible');
    doc.set('hidden');
    expect(gate.interruptions).toBe(2);
    gate.dispose();
  });

  it('leaves no listener after dispose', () => {
    const { doc, gate } = setup();
    expect(doc.listeners.size).toBe(1);
    gate.dispose();
    expect(doc.listeners.size).toBe(0);
  });
});

describe('whenResumedOrAborted', () => {
  /** A gate that stays paused until `open` is called. */
  function closedGate(): PauseGate & { open(): void } {
    let resume: () => void = () => undefined;
    const resumed = new Promise<void>((resolve) => {
      resume = resolve;
    });
    return {
      paused: true,
      interruptions: 1,
      whenResumed: () => resumed,
      open: () => {
        resume();
      },
    };
  }

  it('settles at once for a signal that has already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const listen = vi.spyOn(controller.signal, 'addEventListener');
    expect(await hasSettled(whenResumedOrAborted(closedGate(), controller.signal))).toBe(true);
    expect(listen).not.toHaveBeenCalled();
  });

  it('settles when the signal aborts while the gate stays closed', async () => {
    const controller = new AbortController();
    const waiting = whenResumedOrAborted(closedGate(), controller.signal);
    expect(await hasSettled(waiting)).toBe(false);
    controller.abort();
    expect(await hasSettled(waiting)).toBe(true);
  });

  it('settles when the gate opens', async () => {
    const gate = closedGate();
    const waiting = whenResumedOrAborted(gate, new AbortController().signal);
    expect(await hasSettled(waiting)).toBe(false);
    gate.open();
    expect(await hasSettled(waiting)).toBe(true);
  });
});
