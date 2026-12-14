// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DragHandlers, usePointerDrag } from './usePointerDrag';

const capture = vi.fn();
const release = vi.fn();

beforeEach(() => {
  // jsdom has no pointer capture; the hook asks for it on the pressed element.
  Element.prototype.setPointerCapture = capture;
  Element.prototype.releasePointerCapture = release;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/**
 * A box whose press starts a drag with the given handlers.
 *
 * @param props - The handlers.
 * @returns The box.
 */
function Box(props: { handlers: DragHandlers }) {
  const { onPointerDown } = usePointerDrag(props.handlers);
  return <div data-testid="box" onPointerDown={onPointerDown} />;
}

/** Handlers that record what happens to them. */
function recorder() {
  return { onStart: vi.fn(), onMove: vi.fn(), onEnd: vi.fn() };
}

describe('usePointerDrag', () => {
  it('reports the start, the distance from the start point and a finished drag', () => {
    const handlers = recorder();
    render(<Box handlers={handlers} />);
    const box = screen.getByTestId('box');
    fireEvent.pointerDown(box, { pointerId: 1, clientX: 10, clientY: 10 });
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(1);
    fireEvent.pointerMove(box, { pointerId: 1, clientX: 40, clientY: 25 });
    expect(handlers.onMove).toHaveBeenLastCalledWith(30, 15);
    fireEvent.pointerUp(box, { pointerId: 1, clientX: 40, clientY: 25 });
    expect(handlers.onEnd).toHaveBeenCalledExactlyOnceWith(false);
    expect(release).toHaveBeenCalledWith(1);
    // After the end, further moves are not reported.
    fireEvent.pointerMove(box, { pointerId: 1, clientX: 90, clientY: 90 });
    expect(handlers.onMove).toHaveBeenCalledTimes(1);
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
  });

  it('ends as cancelled on pointercancel', () => {
    const handlers = recorder();
    render(<Box handlers={handlers} />);
    const box = screen.getByTestId('box');
    fireEvent.pointerDown(box, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerCancel(box, { pointerId: 1 });
    expect(handlers.onEnd).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('ignores a second pointer going down while one drags', () => {
    const handlers = recorder();
    render(<Box handlers={handlers} />);
    const box = screen.getByTestId('box');
    fireEvent.pointerDown(box, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerDown(box, { pointerId: 2, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(box, { pointerId: 2, clientX: 210, clientY: 210 });
    fireEvent.pointerUp(box, { pointerId: 2 });
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
    expect(handlers.onMove).not.toHaveBeenCalled();
    expect(handlers.onEnd).not.toHaveBeenCalled();
    fireEvent.pointerMove(box, { pointerId: 1, clientX: 15, clientY: 10 });
    expect(handlers.onMove).toHaveBeenCalledExactlyOnceWith(5, 0);
  });

  it('ends a drag cancelled when the element goes away, and stops listening', () => {
    const handlers = recorder();
    const { unmount } = render(<Box handlers={handlers} />);
    fireEvent.pointerDown(screen.getByTestId('box'), { pointerId: 1, clientX: 0, clientY: 0 });
    unmount();
    expect(handlers.onEnd).toHaveBeenCalledExactlyOnceWith(true);
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 50, clientY: 0 });
    expect(handlers.onMove).not.toHaveBeenCalled();
  });

  it('starts again after a drag has ended', () => {
    const handlers = recorder();
    render(<Box handlers={handlers} />);
    const box = screen.getByTestId('box');
    fireEvent.pointerDown(box, { pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerUp(box, { pointerId: 1 });
    fireEvent.pointerDown(box, { pointerId: 3, clientX: 5, clientY: 5 });
    fireEvent.pointerMove(box, { pointerId: 3, clientX: 8, clientY: 5 });
    expect(handlers.onStart).toHaveBeenCalledTimes(2);
    expect(handlers.onMove).toHaveBeenLastCalledWith(3, 0);
  });
});
