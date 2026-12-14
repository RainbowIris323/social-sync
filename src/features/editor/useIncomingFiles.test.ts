// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('tells a refused paste', () => {
    const { onFile, onRefused } = listen();
    const event = send('paste', carrying([png, mp4]));
    expect(event.defaultPrevented).toBe(true);
    expect(onRefused).toHaveBeenCalledExactlyOnceWith('Add one file at a time.');
    expect(onFile).not.toHaveBeenCalled();
  });

  it('always prevents the default of dragover and drop', () => {
    const { onFile, onRefused } = listen();
    expect(send('dragover', carrying([pdf])).defaultPrevented).toBe(true);
    expect(send('dragover', carrying([], 'https://example.com/')).defaultPrevented).toBe(true);
    // A refused drop, and a drop of text, still do not let the window open what was dropped.
    expect(send('drop', carrying([pdf])).defaultPrevented).toBe(true);
    expect(onRefused).toHaveBeenCalledExactlyOnceWith(
      'Only a video or an image can be added this way.',
    );
    expect(send('drop', carrying([], 'https://example.com/')).defaultPrevented).toBe(true);
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onFile).not.toHaveBeenCalled();
    expect(send('drop', carrying([mp4])).defaultPrevented).toBe(true);
    expect(onFile).toHaveBeenCalledExactlyOnceWith(mp4);
  });

  it('shows a copy cursor while a file is dragged over', () => {
    listen();
    const data = carrying([png]);
    send('dragover', data);
    expect(data.dropEffect).toBe('copy');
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
    expect(send('dragover', carrying([png])).defaultPrevented).toBe(false);
    expect(send('drop', carrying([png])).defaultPrevented).toBe(false);
    expect(onFile).not.toHaveBeenCalled();
    expect(onRefused).not.toHaveBeenCalled();
  });
});
