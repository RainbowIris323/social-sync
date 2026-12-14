// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RangeSlider } from './RangeSlider';

beforeEach(() => {
  // jsdom has no pointer capture; the drag hook asks for it on the pressed handle.
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Renders a 48 s source, 480 px wide, with the part 12 to 19.5 s. */
function renderRange(maxLength = 20, end = 19.5, onChange = vi.fn()) {
  render(
    <RangeSlider
      duration={48}
      start={12}
      end={end}
      minLength={0.5}
      maxLength={maxLength}
      onChange={onChange}
    />,
  );
  vi.spyOn(
    screen.getByRole('group', { name: 'Part to use' }),
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(0, 0, 480, 52));
  return onChange;
}

describe('RangeSlider', () => {
  it('names its handles and gives their values in seconds', () => {
    renderRange();
    const start = screen.getByRole('slider', { name: 'Start' });
    const end = screen.getByRole('slider', { name: 'End' });
    expect(start).toHaveAttribute('aria-valuenow', '12');
    expect(end).toHaveAttribute('aria-valuenow', '19.5');
    expect(start).toHaveAttribute('aria-valuemin', '0');
    expect(start).toHaveAttribute('aria-valuemax', '19');
    expect(end).toHaveAttribute('aria-valuemax', '32');
    expect(start).toHaveAttribute('tabindex', '0');
  });

  it('moves End by the distance dragged', () => {
    const onChange = renderRange();
    const end = screen.getByRole('slider', { name: 'End' });
    fireEvent.pointerDown(end, { pointerId: 1, clientX: 200, clientY: 20 });
    fireEvent.pointerMove(end, { pointerId: 1, clientX: 152, clientY: 20 });
    expect(onChange).toHaveBeenLastCalledWith(12, 14.7);
    fireEvent.pointerUp(end, { pointerId: 1, clientX: 152, clientY: 20 });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('puts the part back where it was when the pointer is cancelled', () => {
    const onChange = renderRange();
    const end = screen.getByRole('slider', { name: 'End' });
    fireEvent.pointerDown(end, { pointerId: 1, clientX: 200, clientY: 20 });
    fireEvent.pointerMove(end, { pointerId: 1, clientX: 152, clientY: 20 });
    fireEvent.pointerCancel(end, { pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(12, 19.5);
  });

  it('does not change anything for a press that barely moves', () => {
    const onChange = renderRange();
    const end = screen.getByRole('slider', { name: 'End' });
    fireEvent.pointerDown(end, { pointerId: 1, clientX: 200, clientY: 20 });
    fireEvent.pointerMove(end, { pointerId: 1, clientX: 202, clientY: 20 });
    fireEvent.pointerUp(end, { pointerId: 1, clientX: 202, clientY: 20 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('moves a handle by half a second with the arrow keys', () => {
    const onChange = renderRange();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Start' }), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(12.5, 19.5);
    fireEvent.keyDown(screen.getByRole('slider', { name: 'End' }), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith(12, 19);
  });

  it('keeps Start at least minLength before End', () => {
    const onChange = renderRange();
    const start = screen.getByRole('slider', { name: 'Start' });
    fireEvent.pointerDown(start, { pointerId: 1, clientX: 120, clientY: 20 });
    fireEvent.pointerMove(start, { pointerId: 1, clientX: 400, clientY: 20 });
    expect(onChange).toHaveBeenLastCalledWith(19, 19.5);
  });

  it('keeps End within maxLength of Start', () => {
    const onChange = renderRange(5, 16.5);
    const end = screen.getByRole('slider', { name: 'End' });
    fireEvent.pointerDown(end, { pointerId: 1, clientX: 165, clientY: 20 });
    fireEvent.pointerMove(end, { pointerId: 1, clientX: 300, clientY: 20 });
    expect(onChange).toHaveBeenLastCalledWith(12, 17);
    fireEvent.pointerUp(end, { pointerId: 1, clientX: 300, clientY: 20 });
    fireEvent.keyDown(end, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(12, 17);
  });
});
