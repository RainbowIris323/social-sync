// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RangeSlider } from './RangeSlider';
import { handleAreas } from './rangeMath';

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

describe('handleAreas', () => {
  it('centres each 44 px area on its line when the lines are 44 px or more apart', () => {
    expect(handleAreas(100, 200)).toEqual({
      start: { left: 78, line: 22 },
      end: { left: 178, line: 22 },
    });
  });

  it('stops each area at the midpoint when the lines are close, and keeps it 44 px wide', () => {
    const { start, end } = handleAreas(100, 105);
    // Start's area reaches 2.5 px past its line, to the midpoint; End's begins there.
    expect(start.left + 44).toBe(102.5);
    expect(start.left + start.line).toBe(100);
    expect(end.left).toBe(102.5);
    expect(end.left + end.line).toBe(105);
  });
});

describe('RangeSlider', () => {
  it('places the touch areas apart when the handles are 5 px apart, and Start still drags', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 480, 52),
    );
    const onChange = vi.fn();
    render(
      <RangeSlider
        duration={48}
        start={12}
        end={12.5}
        minLength={0.5}
        maxLength={20}
        onChange={onChange}
      />,
    );
    const start = screen.getByRole('slider', { name: 'Start' });
    const end = screen.getByRole('slider', { name: 'End' });
    // 10 px per second: the lines are at 120 and 125, the midpoint at 122.5.
    expect(Number.parseFloat(start.style.left) + 44).toBe(122.5);
    expect(Number.parseFloat(end.style.left)).toBe(122.5);
    expect(start.style.getPropertyValue('--line')).toBe('41.5px');
    fireEvent.pointerDown(start, { pointerId: 1, clientX: 120, clientY: 20 });
    fireEvent.pointerMove(start, { pointerId: 1, clientX: 100, clientY: 20 });
    expect(onChange).toHaveBeenLastCalledWith(10, 12.5);
  });

  it('lets two fingers move the two handles without undoing each other', () => {
    const calls: [number, number][] = [];
    const view = render(
      <RangeSlider
        duration={48}
        start={12}
        end={19.5}
        minLength={0.5}
        maxLength={20}
        onChange={(a, b) => calls.push([a, b])}
      />,
    );
    vi.spyOn(
      screen.getByRole('group', { name: 'Part to use' }),
      'getBoundingClientRect',
    ).mockReturnValue(new DOMRect(0, 0, 480, 52));
    const start = screen.getByRole('slider', { name: 'Start' });
    const end = screen.getByRole('slider', { name: 'End' });
    fireEvent.pointerDown(start, { pointerId: 1, clientX: 120, clientY: 20 });
    fireEvent.pointerDown(end, { pointerId: 2, clientX: 195, clientY: 20 });
    fireEvent.pointerMove(start, { pointerId: 1, clientX: 100, clientY: 20 });
    expect(calls.at(-1)).toEqual([10, 19.5]);
    // The parent applies the change; the other finger then moves End from its own start.
    view.rerender(
      <RangeSlider
        duration={48}
        start={10}
        end={19.5}
        minLength={0.5}
        maxLength={20}
        onChange={(a, b) => calls.push([a, b])}
      />,
    );
    fireEvent.pointerMove(end, { pointerId: 2, clientX: 215, clientY: 20 });
    expect(calls.at(-1)).toEqual([10, 21.5]);
  });

  it('moves with ArrowUp and ArrowDown, and to the allowed ends with Home and End', () => {
    const onChange = renderRange(20, 19.5);
    const start = screen.getByRole('slider', { name: 'Start' });
    const end = screen.getByRole('slider', { name: 'End' });
    fireEvent.keyDown(start, { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(12.5, 19.5);
    fireEvent.keyDown(end, { key: 'ArrowDown' });
    expect(onChange).toHaveBeenLastCalledWith(12, 19);
    fireEvent.keyDown(start, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith(0, 19.5);
    fireEvent.keyDown(start, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith(19, 19.5);
    fireEvent.keyDown(end, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith(12, 12.5);
    fireEvent.keyDown(end, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith(12, 32);
  });

  it('gives values without floating-point tails', () => {
    render(
      <RangeSlider
        duration={48}
        start={0.1 + 0.2}
        end={0.1 + 0.2 + 7.5}
        minLength={0.5}
        maxLength={20}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole('slider', { name: 'Start' })).toHaveAttribute('aria-valuenow', '0.3');
    expect(screen.getByRole('slider', { name: 'End' })).toHaveAttribute('aria-valuenow', '7.8');
  });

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
