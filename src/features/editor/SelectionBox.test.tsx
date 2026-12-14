// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleInset, SelectionBox } from './SelectionBox';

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

  it('ignores a second pointer while a drag is open', () => {
    const { onMove, onResize, onGesture } = setup();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Move selection' }), {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
    });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 120, clientY: 100 });
    const corner = screen.getByRole('button', { name: 'Resize selection, bottom right' });
    fireEvent.pointerDown(corner, { pointerId: 2, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 360, clientY: 300 });
    fireEvent.pointerUp(window, { pointerId: 2, clientX: 360, clientY: 300 });
    expect(onResize).not.toHaveBeenCalled();
    expect(onGesture.mock.calls).toEqual([['start']]);
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 130, clientY: 100 });
    expect(onMove).toHaveBeenLastCalledWith(90, 0);
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 130, clientY: 100 });
    expect(onGesture.mock.calls).toEqual([['start'], ['end']]);
  });

  describe('on a small box', () => {
    // 120 by 67.5 canvas px at scale 3: 40 by 22.5 CSS px, the smallest a frame can be.
    const small = { x: 300, y: 300, width: 120, height: 67.5 };

    it('keeps each handle 44 px square, reaching at most a quarter of the box inwards', () => {
      render(
        <SelectionBox
          frame={small}
          scale={3}
          corners
          onMove={vi.fn()}
          onResize={vi.fn()}
          onGesture={vi.fn()}
        />,
      );
      const inset = handleInset(40, 22.5);
      expect(inset).toBe(5.625);
      const handles = screen.getAllByRole('button', { name: /^Resize selection/ });
      expect(handles).toHaveLength(4);
      for (const handle of handles) {
        expect(handle.style.width).toBe('44px');
        expect(handle.style.height).toBe('44px');
        // Inwards, the area reaches 44 minus how far it lies outside the box.
        const outside = [
          handle.style.left,
          handle.style.right,
          handle.style.top,
          handle.style.bottom,
        ]
          .filter((value) => value !== '')
          .map((value) => -Number.parseFloat(value));
        expect(outside).toEqual([44 - inset, 44 - inset]);
      }
      expect(inset).toBeLessThanOrEqual(40 / 4);
      expect(inset).toBeLessThanOrEqual(22.5 / 4);
    });

    it('starts a move, not a resize, from a press on the body', () => {
      const onMove = vi.fn();
      const onResize = vi.fn();
      render(
        <SelectionBox
          frame={small}
          scale={3}
          corners
          onMove={onMove}
          onResize={onResize}
          onGesture={vi.fn()}
        />,
      );
      drag(screen.getByRole('button', { name: 'Move selection' }), 20, 0);
      expect(onMove).toHaveBeenCalled();
      expect(onResize).not.toHaveBeenCalled();
    });

    it('lets a large box reach 22 px inwards', () => {
      expect(handleInset(320, 180)).toBe(22);
    });
  });
});
