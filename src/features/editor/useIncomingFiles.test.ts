// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDropGuard } from '../../platform/dropGuard';
import { type Incoming, incomingFrom, useHeldFile, useIncomingFiles } from './useIncomingFiles';

const png = new File(['p'], 'a.png', { type: 'image/png' });
const jpg = new File(['j'], 'b.jpg', { type: 'image/jpeg' });
const mp4 = new File(['v'], 'c.mp4', { type: 'video/mp4' });
const pdf = new File(['d'], 'd.pdf', { type: 'application/pdf' });

/** What a paste or a drop carries, as far as the editor reads it (jsdom has no DataTransfer). */
function carrying(files: File[], text = ''): DataTransfer {
  return {
    files,
    types: [...(files.length > 0 ? ['Files'] : []), ...(text === '' ? [] : ['text/plain'])],
    items: [],
    getData: (type: string) => (type === 'text/plain' ? text : ''),
    dropEffect: 'none',
  } as unknown as DataTransfer;
}

/**
 * Sends an event of a type to the window, as the web view would, from an element in the page.
 *
 * @returns The event, to see whether its default was prevented.
 */
function send(type: 'paste' | 'dragover' | 'drop', data: DataTransfer): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, type === 'paste' ? 'clipboardData' : 'dataTransfer', {
    value: data,
  });
  document.body.dispatchEvent(event);
  return event;
}

/** Listens as the editor does, with spies for both callbacks. */
function listen() {
  const onFile = vi.fn<(file: File) => void>();
  const onRefused = vi.fn<(message: string) => void>();
  const view = renderHook(() => {
    useIncomingFiles(onFile, onRefused);
  });
  return { onFile, onRefused, unmount: view.unmount };
}

afterEach(() => {
  cleanup();
});

describe('incomingFrom', () => {
  it.each<[File[], Incoming]>([
    [[], { kind: 'nothing' }],
    [[png, jpg], { kind: 'refused', message: 'Add one file at a time.' }],
    [[pdf], { kind: 'refused', message: 'Only a video or an image can be added this way.' }],
  ])('judges what arrived', (files, expected) => {
    expect(incomingFrom(carrying(files))).toEqual(expected);
  });

  it('takes one image or one video', () => {
    expect(incomingFrom(carrying([png]))).toEqual({ kind: 'file', file: png });
    expect(incomingFrom(carrying([mp4]))).toEqual({ kind: 'file', file: mp4 });
  });

  it('finds nothing when there is no data', () => {
    expect(incomingFrom(null)).toEqual({ kind: 'nothing' });
  });
});

describe('useHeldFile', () => {
  it('hands a held file over once', () => {
    const { result } = renderHook(() => useHeldFile());
    act(() => {
      result.current.hold(png);
    });
    expect(result.current.held).toBe(png);
    let first: File | null = null;
    let second: File | null = png;
    act(() => {
      first = result.current.take();
      second = result.current.take();
    });
    expect(first).toBe(png);
    expect(second).toBeNull();
    expect(result.current.held).toBeNull();
  });
});

describe('useIncomingFiles', () => {
  it('takes a pasted file and prevents the default', () => {
    const { onFile, onRefused } = listen();
    const event = send('paste', carrying([png]));
    expect(event.defaultPrevented).toBe(true);
    expect(onFile).toHaveBeenCalledExactlyOnceWith(png);
    expect(onRefused).not.toHaveBeenCalled();
  });

  it('leaves a paste of text to the focused field', () => {
    const { onFile, onRefused } = listen();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: carrying([], 'hello') });
    field.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(onFile).not.toHaveBeenCalled();
    expect(onRefused).not.toHaveBeenCalled();
    field.remove();
  });

  it('leaves a paste of text and a picture to a text field', () => {
    const { onFile, onRefused } = listen();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: carrying([png], 'A1 B1') });
    field.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(onFile).not.toHaveBeenCalled();
    expect(onRefused).not.toHaveBeenCalled();
    field.remove();
  });

  it('takes the picture of a paste of text and a picture outside a text field', () => {
    const { onFile } = listen();
    const event = send('paste', carrying([png], 'A1 B1'));
    expect(event.defaultPrevented).toBe(true);
    expect(onFile).toHaveBeenCalledExactlyOnceWith(png);
  });

  it('takes a pasted file without text even in a text field', () => {
    const { onFile } = listen();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: carrying([png]) });
    field.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(onFile).toHaveBeenCalledExactlyOnceWith(png);
    field.remove();
  });

  it('tells a refused paste', () => {
    const { onFile, onRefused } = listen();
    const event = send('paste', carrying([png, mp4]));
    expect(event.defaultPrevented).toBe(true);
    expect(onRefused).toHaveBeenCalledExactlyOnceWith('Add one file at a time.');
    expect(onFile).not.toHaveBeenCalled();
  });

  it('acts on what a drop carried and leaves the defaults to the drop guard', () => {
    const { onFile, onRefused } = listen();
    const over = carrying([png]);
    // The drop guard alone decides the defaults and the cursor (see `installDropGuard`).
    expect(send('dragover', over).defaultPrevented).toBe(false);
    expect(over.dropEffect).toBe('none');
    send('drop', carrying([pdf]));
    expect(onRefused).toHaveBeenCalledExactlyOnceWith(
      'Only a video or an image can be added this way.',
    );
    // A drop of text or a link is nothing to tell.
    send('drop', carrying([], 'https://example.com/'));
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onFile).not.toHaveBeenCalled();
    send('drop', carrying([mp4]));
    expect(onFile).toHaveBeenCalledExactlyOnceWith(mp4);
  });

  describe('with the drop guard', () => {
    let removeGuard: () => void = () => undefined;

    beforeEach(() => {
      removeGuard = installDropGuard();
    });

    afterEach(() => {
      removeGuard();
      document.body.replaceChildren();
    });

    /** Starts a drag on a picture in the page, as dragging a search result would. */
    function dragFromPage(): HTMLImageElement {
      const picture = document.createElement('img');
      document.body.append(picture);
      picture.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
      return picture;
    }

    it('ignores a drop whose drag began in the page', () => {
      const { onFile, onRefused } = listen();
      dragFromPage();
      expect(send('drop', carrying([png])).defaultPrevented).toBe(true);
      expect(onFile).not.toHaveBeenCalled();
      expect(onRefused).not.toHaveBeenCalled();
    });

    it('shows no sentence for a refused drop whose drag began in the page', () => {
      const { onFile, onRefused } = listen();
      dragFromPage();
      send('drop', carrying([pdf]));
      expect(onFile).not.toHaveBeenCalled();
      expect(onRefused).not.toHaveBeenCalled();
    });

    it('takes a drop that came from outside the page', () => {
      const { onFile } = listen();
      send('drop', carrying([png]));
      expect(onFile).toHaveBeenCalledExactlyOnceWith(png);
    });

    it('takes a drop from outside again once a drag in the page has ended', () => {
      const { onFile } = listen();
      const picture = dragFromPage();
      picture.dispatchEvent(new Event('dragend', { bubbles: true }));
      send('drop', carrying([png]));
      expect(onFile).toHaveBeenCalledExactlyOnceWith(png);
    });

    it('takes a drop from outside again after a drop that began in the page', async () => {
      const { onFile } = listen();
      dragFromPage();
      send('drop', carrying([png]));
      await new Promise((resolve) => setTimeout(resolve, 0));
      send('drop', carrying([mp4]));
      expect(onFile).toHaveBeenCalledExactlyOnceWith(mp4);
    });
  });

  it('calls the latest callbacks', () => {
    const first = vi.fn<(file: File) => void>();
    const second = vi.fn<(file: File) => void>();
    const view = renderHook(
      ({ onFile }) => {
        useIncomingFiles(onFile, vi.fn());
      },
      { initialProps: { onFile: first } },
    );
    view.rerender({ onFile: second });
    send('drop', carrying([png]));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledExactlyOnceWith(png);
  });

  it('stops listening when the editor closes', () => {
    const { onFile, onRefused, unmount } = listen();
    unmount();
    expect(send('paste', carrying([png])).defaultPrevented).toBe(false);
    send('drop', carrying([png]));
    expect(onFile).not.toHaveBeenCalled();
    expect(onRefused).not.toHaveBeenCalled();
  });
});
