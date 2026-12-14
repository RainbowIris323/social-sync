// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer } from '../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { sampleProject } from '../../project/sampleProject';
import type { Project } from '../../project/schema';
import { EditorScreen } from './EditorScreen';
import { useEditorContext } from './EditorContext';
import { editorClosing } from './editorClosing';
import { AUTOSAVE_DELAY_MS, useAutosave } from './useAutosave';

vi.mock('../../engine/previewPlayer', () => ({ createPreviewPlayer: vi.fn() }));
vi.mock('../../engine/poster', () => ({
  renderPoster: vi.fn(() => Promise.resolve(new Blob())),
}));
vi.mock('../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(),
}));

/** A stand-in Text sheet that renames the project as it opens: an edit to save. */
function RenamingSheet() {
  const { dispatch } = useEditorContext();
  useEffect(() => {
    dispatch({ type: 'edit', action: { type: 'rename', name: 'Renamed' } });
  }, [dispatch]);
  return null;
}
vi.mock('./sheets', () => ({ SHEETS: { text: RenamingSheet } }));

const renamed = (project: Project, name: string): Project => ({ ...project, name });

/**
 * Sets what `document.visibilityState` reports.
 *
 * @param state - The state.
 */
function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setVisibility('visible');
  vi.clearAllMocks();
});

describe('useAutosave', () => {
  it('saves an edit once, 800 ms after it, with the time of the save', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(50_000);
    const storage = createMemoryStorage();
    const save = vi.spyOn(storage, 'saveProject');
    const first = sampleProject();
    const { result, rerender } = renderHook(({ project }) => useAutosave(project, storage), {
      initialProps: { project: first },
    });
    expect(result.current).toBe('saved');
    expect(AUTOSAVE_DELAY_MS).toBe(800);

    rerender({ project: renamed(first, 'One') });
    expect(result.current).toBe('saving');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    rerender({ project: renamed(first, 'Two') });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(799);
    });
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ name: 'Two', updatedAt: 51_200 }),
    );
    expect(result.current).toBe('saved');
  });

  it('saves at once when the page is hidden with an edit pending', async () => {
    vi.useFakeTimers();
    const storage = createMemoryStorage();
    const save = vi.spyOn(storage, 'saveProject');
    const first = sampleProject();
    const { rerender } = renderHook(({ project }) => useAutosave(project, storage), {
      initialProps: { project: first },
    });
    rerender({ project: renamed(first, 'Hidden') });
    setVisibility('hidden');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith('p1', expect.objectContaining({ name: 'Hidden' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 2);
    });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('saves nothing when there is no change, even when hidden', async () => {
    const storage = createMemoryStorage();
    const save = vi.spyOn(storage, 'saveProject');
    renderHook(() => useAutosave(sampleProject(), storage));
    setVisibility('hidden');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
      await Promise.resolve();
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('reports an error for a failed save and tries again on the next change', async () => {
    vi.useFakeTimers();
    const storage = createMemoryStorage();
    const save = vi
      .spyOn(storage, 'saveProject')
      .mockRejectedValueOnce(new Error('disk full'))
      .mockResolvedValue(undefined);
    const first = sampleProject();
    const { result, rerender } = renderHook(({ project }) => useAutosave(project, storage), {
      initialProps: { project: first },
    });
    rerender({ project: renamed(first, 'A') });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });
    expect(result.current).toBe('error');
    rerender({ project: renamed(first, 'B') });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current).toBe('saved');
  });

  it('shows a failed save in the editor', async () => {
    const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
    storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
    storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
    await storage.saveProject('p1', sampleProject());
    vi.spyOn(storage, 'saveProject').mockRejectedValue(new Error('disk full'));
    render(<EditorScreen projectId="p1" storage={storage} platform="windows" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Text' }));
    expect(await screen.findByText('Saving…')).toBeInTheDocument();
    expect(
      await screen.findByText("Couldn't save your changes", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
  });

  it('saves a pending edit at once when the editor closes, and holds the home until it is written', async () => {
    const storage = createMemoryStorage();
    let finish: () => void = () => undefined;
    const save = vi.spyOn(storage, 'saveProject').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const first = sampleProject();
    const { rerender, unmount } = renderHook(({ project }) => useAutosave(project, storage), {
      initialProps: { project: first },
    });
    rerender({ project: renamed(first, 'Leaving') });
    unmount();
    await vi.waitFor(() => {
      expect(save).toHaveBeenCalledTimes(1);
    });
    expect(save).toHaveBeenCalledWith('p1', expect.objectContaining({ name: 'Leaving' }));

    const closing = editorClosing();
    expect(closing).not.toBeNull();
    let settled = false;
    void closing?.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish();
    await vi.waitFor(() => {
      expect(settled).toBe(true);
    });
  });
});
