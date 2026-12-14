// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { grabFrame } from '../../engine/grabFrame';
import type { MediaAccess } from '../../platform/storage';
import { sampleProject } from '../../project/sampleProject';
import { EditorContext } from './EditorContext';
import { SourceFrame } from './SourceFrame';
import type { EditorHandle } from './useEditor';
import type { MediaStatus } from './mediaSession';

vi.mock('../../engine/grabFrame', () => ({ grabFrame: vi.fn() }));

const access: MediaAccess = {
  url: 'blob:m1',
  sizeBytes: 1,
  transport: 'url',
  read: () => Promise.resolve(new Uint8Array()),
};

beforeEach(() => {
  vi.mocked(grabFrame).mockResolvedValue({
    width: 320,
    height: 180,
    close: vi.fn(),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Renders a frame inside a stand-in editor whose media m1 has the given status. */
function renderFrame(
  status: MediaStatus,
  onDrag: (id: string, dx: number, dy: number) => void = vi.fn(),
  onDragEnd?: (id: string, cancelled: boolean) => void,
): void {
  const editor = {
    project: sampleProject(),
    media: new Map([['m1', status]]),
  } as unknown as EditorHandle;
  const props = {
    mediaId: 'm1',
    sourceTime: 3.5,
    windows: [{ id: 'w', rect: { x: 0.25, y: 0, width: 0.5, height: 1 }, tag: '9:16' }],
    onDrag,
  };
  render(
    <EditorContext.Provider value={editor}>
      <SourceFrame {...props} {...(onDragEnd ? { onDragEnd } : {})} />
    </EditorContext.Provider>,
  );
}

describe('SourceFrame', () => {
  it('places a window by its fractions and reports a drag as fractions of the frame', async () => {
    const onDrag = vi.fn();
    renderFrame({ state: 'ready', access, source: { kind: 'video', url: 'blob:m1' } }, onDrag);
    const frame = screen.getByTestId('source-frame');
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 320, 180));
    const win = screen.getByRole('button', { name: '9:16 frame' });
    expect(win.style.left).toBe('25%');
    expect(win.style.width).toBe('50%');
    fireEvent.pointerDown(win, { pointerId: 1, clientX: 100, clientY: 50 });
    fireEvent.pointerMove(win, { pointerId: 1, clientX: 132, clientY: 68 });
    expect(onDrag).toHaveBeenLastCalledWith('w', 0.1, 0.1);
    fireEvent.pointerUp(win, { pointerId: 1, clientX: 132, clientY: 68 });
    await waitFor(() => {
      expect(grabFrame).toHaveBeenCalledWith(access, 'video', 3.5, expect.any(Number));
    });
  });

  it('shows a placeholder, and keeps the windows, when the media is not ready', () => {
    renderFrame({ state: 'missing' });
    expect(grabFrame).not.toHaveBeenCalled();
    expect(screen.getByText('Missing media')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '9:16 frame' })).toBeInTheDocument();
  });
});
