// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Switch } from './Switch';

afterEach(cleanup);

describe('Switch', () => {
  it('is a named switch that shows its state and asks for the opposite on a press', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Switch label="Sound" checked={false} onChange={onChange} />);
    const button = screen.getByRole('switch', { name: 'Sound' });
    expect(button).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(button);
    expect(onChange).toHaveBeenLastCalledWith(true);
    rerender(<Switch label="Sound" checked onChange={onChange} />);
    expect(screen.getByRole('switch', { name: 'Sound' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('switch', { name: 'Sound' }));
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('describes itself with its second line', () => {
    render(<Switch label="Duck" hint="Dips under speech" checked onChange={vi.fn()} />);
    expect(screen.getByRole('switch', { name: 'Duck' })).toHaveAccessibleDescription(
      'Dips under speech',
    );
  });
});
