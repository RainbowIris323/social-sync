// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SelectionBox } from './SelectionBox';

const FRAME = { x: 60, y: 120, width: 960, height: 540 };

beforeEach(() => {
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});
afterEach(cleanup);

/** Renders a box at scale 3 with spies. */
function setup(corners = true) {
  const onMove = vi.fn();
  const onResize = vi.fn();
  const onGesture = vi.fn();
  const view = render(
    <SelectionBox
      frame={FRAME}
      scale={3}
      corners={corners}
      onMove={onMove}
      onResize={onResize}
      onGesture={onGesture}
    />,
  );
  return { onMove, onResize, onGesture, ...view };
}

/** Presses, moves in two steps and optionally releases. */
function drag(
  element: Element,
  dx: number,
  dy: number,
  end: 'up' | 'cancel' | 'none' = 'up',
): void {
  fireEvent.pointerDown(element, { pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(element, { pointerId: 1, clientX: 100 + dx / 2, clientY: 100 + dy / 2 });
  fireEvent.pointerMove(element, { pointerId: 1, clientX: 100 + dx, clientY: 100 + dy });
  if (end === 'up') {
    fireEvent.pointerUp(element, { pointerId: 1, clientX: 100 + dx, clientY: 100 + dy });
  } else if (end === 'cancel') {
    fireEvent.pointerCancel(element, { pointerId: 1 });
  }
}

describe('SelectionBox', () => {
  it('is placed on the preview in CSS pixels', () => {
    setup();
    const box = screen.getByRole('group', { name: 'Selection' });
    expect(box).toHaveStyle({ left: '20px', top: '40px', width: '320px', height: '180px' });
  });

  it('moves by canvas pixels as one gesture', () => {
    const { onMove, onGesture } = setup();
    drag(screen.getByRole('button', { name: 'Move selection' }), 10, -20);
    expect(onMove).toHaveBeenLastCalledWith(30, -60);
    expect(onGesture.mock.calls).toEqual([['start'], ['end']]);
  });

  it('resizes from a corner by canvas pixels as one gesture', () => {
    const { onResize, onGesture } = setup();
    drag(screen.getByRole('button', { name: 'Resize selection, bottom right' }), -10, 0);
    expect(onResize).toHaveBeenLastCalledWith('se', -30);
    expect(onGesture.mock.calls).toEqual([['start'], ['end']]);
  });

  it('has no corner handles when corners is false', () => {
    setup(false);
    expect(screen.queryByRole('button', { name: /^Resize selection/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Move selection' })).toBeInTheDocument();
  });

  it('treats a press that barely moves as a tap: no gesture, no move', () => {
    const { onMove, onResize, onGesture } = setup();
    drag(screen.getByRole('button', { name: 'Move selection' }), 3, 2);
    drag(screen.getByRole('button', { name: 'Resize selection, top left' }), 2, 0);
    expect(onMove).not.toHaveBeenCalled();
    expect(onResize).not.toHaveBeenCalled();
    expect(onGesture).not.toHaveBeenCalled();
  });

  it('sends cancel when the system cancels the drag', () => {
    const { onGesture } = setup();
    drag(screen.getByRole('button', { name: 'Move selection' }), 20, 0, 'cancel');
    expect(onGesture.mock.calls).toEqual([['start'], ['cancel']]);
  });

  it('sends cancel when it unmounts mid-drag', () => {
    const { onGesture, unmount } = setup();
    drag(screen.getByRole('button', { name: 'Move selection' }), 20, 0, 'none');
    unmount();
    expect(onGesture.mock.calls).toEqual([['start'], ['cancel']]);
  });
});
