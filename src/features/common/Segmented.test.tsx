// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Segmented } from './Segmented';

afterEach(cleanup);

const OPTIONS = [
  { value: 'file', label: 'From file', icon: 'file' },
  { value: 'link', label: 'From link', icon: 'link' },
  { value: 'images', label: 'Images' },
] as const;

describe('Segmented', () => {
  it('marks the chosen option as pressed and reports a change', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Segmented label="Where from" options={OPTIONS} value="file" onChange={onChange} />,
    );
    const group = screen.getByRole('group', { name: 'Where from' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['From file', 'From link', 'Images']);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    fireEvent.click(within(group).getByRole('button', { name: 'From link' }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('link');

    rerender(<Segmented label="Where from" options={OPTIONS} value="link" onChange={onChange} />);
    expect(within(group).getByRole('button', { name: 'From link' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(group).getByRole('button', { name: 'From file' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    onChange.mockClear();
    rerender(
      <Segmented label="Where from" options={OPTIONS} value="link" onChange={onChange} disabled />,
    );
    for (const button of within(group).getAllByRole('button')) {
      expect(button).toBeDisabled();
    }
    fireEvent.click(within(group).getByRole('button', { name: 'Images' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('draws an icon only for the options that have one', () => {
    render(<Segmented label="Where from" options={OPTIONS} value="file" onChange={vi.fn()} />);
    const icons = (name: string) =>
      screen.getByRole('button', { name }).querySelectorAll('svg.ic').length;
    expect(icons('From file')).toBe(1);
    expect(icons('From link')).toBe(1);
    expect(icons('Images')).toBe(0);
  });
});
