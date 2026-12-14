// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiagnosticsScreen } from '../features/dev/DiagnosticsScreen';
import { getErrors, recordError, subscribeErrors } from './errorLog';

vi.mock('./appInfo', () => ({
  DESKTOP_PLATFORMS: ['windows'],
  getAppInfo: vi.fn(() => Promise.resolve({ version: '0.1.0', platform: 'windows' })),
}));

afterEach(cleanup);

describe('errorLog', () => {
  it('keeps the last 50 errors', () => {
    for (let i = 1; i <= 51; i += 1) {
      recordError(`error ${String(i)}`);
    }
    const errors = getErrors();
    expect(errors).toHaveLength(50);
    expect(errors[0]?.message).toBe('error 2');
    expect(errors.at(-1)?.message).toBe('error 51');
  });

  it('tells subscribers about each new error until they unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeErrors(listener);
    recordError('one');
    unsubscribe();
    recordError('two');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('is listed newest first on the diagnostics screen', async () => {
    recordError('older problem');
    recordError('newer problem');
    render(createElement(DiagnosticsScreen));
    const items = within(screen.getByRole('list', { name: 'Recorded errors' })).getAllByRole(
      'listitem',
    );
    expect(items[0]).toHaveTextContent('newer problem');
    expect(items[1]).toHaveTextContent('older problem');
    act(() => {
      recordError('newest problem');
    });
    expect(
      within(screen.getByRole('list', { name: 'Recorded errors' })).getAllByRole('listitem')[0],
    ).toHaveTextContent('newest problem');
    expect(await screen.findByText(/0\.1\.0/)).toBeInTheDocument();
  });
});
