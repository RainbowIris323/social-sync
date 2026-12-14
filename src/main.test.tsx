// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('./App', () => ({ default: () => null }));

it('guards against drops before the app renders', async () => {
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  await act(async () => {
    await import('./main');
  });
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: { files: [new File(['v'], 'take.mp4', { type: 'video/mp4' })], types: ['Files'] },
  });
  root.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});
