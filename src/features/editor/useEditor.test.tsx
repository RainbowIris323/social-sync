// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer } from '../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { getErrors } from '../../platform/errorLog';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { createMemorySources } from '../../platform/memorySources';
import { sampleProject } from '../../project/sampleProject';
import { LOAD_TOLERANCE, type Project } from '../../project/schema';
import { defined } from '../../project/testHelpers';
import { useEditor } from './useEditor';

vi.mock('../../engine/previewPlayer', () => ({ createPreviewPlayer: vi.fn() }));
vi.mock('../../engine/poster', () => ({
  renderPoster: vi.fn(() => Promise.resolve(new Blob())),
}));
vi.mock('../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/**
 * Makes copy-mode storage holding a project and, copied into it, the sample's three media files
 * (m1.mp4, m2.mp4 and m3.png) and one that no media entry names (m7.mp4).
 *
 * @param project - What the project file holds.
 * @returns The storage.
 */
async function storageWith(project: unknown) {
  const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  await storage.copyMedia('p1', 'm1', new File(['v'], 'talk.mp4'));
  await storage.copyMedia('p1', 'm2', new File(['v'], 'clip.mp4'));
  await storage.copyMedia('p1', 'm3', new File(['i'], 'card.png'));
  await storage.copyMedia('p1', 'm7', new File(['v'], 'old.mp4'));
  await storage.saveProject('p1', project);
  return storage;
}

describe('useEditor, opening a project', () => {
  it('sweeps the stored files with exactly those of the media the project uses', async () => {
    // The sample's image m3 is in the media table but nothing uses it.
    const storage = await storageWith(sampleProject());
    const sweep = vi.spyOn(storage, 'sweepMedia');
    const { result } = renderHook(() => useEditor('p1', storage, createMemorySources()));
    await waitFor(() => {
      expect(sweep).toHaveBeenCalledTimes(1);
    });
    expect(sweep).toHaveBeenCalledWith('p1', ['m1.mp4', 'm2.mp4']);
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect([...storage.files.keys()].sort()).toEqual(['m1.mp4', 'm2.mp4']);
  });

  it('sweeps nothing when the project cannot be read', async () => {
    const storage = await storageWith({ ...sampleProject(), segments: [] });
    const sweep = vi.spyOn(storage, 'sweepMedia');
    const { result } = renderHook(() => useEditor('p1', storage, createMemorySources()));
    await waitFor(() => {
      expect(result.current.status).toBe('failed');
    });
    expect(sweep).not.toHaveBeenCalled();
    expect(storage.files.size).toBe(4);
  });

  it('opens a project with rounding errors repaired, notes it, and sweeps against it', async () => {
    const before = getErrors().length;
    const sample = sampleProject();
    const o1 = defined(sample.overlays[0]);
    // As an earlier build could save it: o1's source start a rounding error below 0.
    const written: Project = {
      ...sample,
      overlays: [{ ...o1, sourceStart: -LOAD_TOLERANCE / 10 }],
    };
    const storage = await storageWith(written);
    const sweep = vi.spyOn(storage, 'sweepMedia');
    const { result } = renderHook(() => useEditor('p1', storage, createMemorySources()));
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    const editor = result.current;
    if (editor.status !== 'ready') {
      throw new Error('The editor did not open.');
    }
    expect(defined(editor.project.overlays[0]).sourceStart).toBe(0);
    await waitFor(() => {
      expect(sweep).toHaveBeenCalledWith('p1', ['m1.mp4', 'm2.mp4']);
    });
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(
      getErrors()
        .slice(before)
        .map((e) => e.message),
    ).toEqual(['The project had rounding errors, now repaired: overlays.0.sourceStart']);
  });
});

describe('useEditor, a pasted or dropped file', () => {
  const png = new File(['p'], 'a.png', { type: 'image/png' });

  /** Opens the sample project and returns the hook's result once it is ready. */
  async function openReady() {
    const storage = await storageWith(sampleProject());
    const view = renderHook(() => useEditor('p1', storage, createMemorySources()));
    await waitFor(() => {
      expect(view.result.current.status).toBe('ready');
    });
    const ready = () => {
      const editor = view.result.current;
      if (editor.status !== 'ready') {
        throw new Error('The editor did not open.');
      }
      return editor;
    };
    return ready;
  }

  it('holds the file and opens the overlay sheet to add it', async () => {
    const editor = await openReady();
    act(() => {
      editor().select({ track: 'overlay', id: 'o1' });
    });
    expect(editor().selection).toEqual({ track: 'overlay', id: 'o1' });
    act(() => {
      editor().receiveFile(png);
    });
    expect(editor().sheet).toBe('overlay');
    expect(editor().selection).toBeNull();
    expect(editor().incoming).toBe(png);
  });

  it('drops a held file when the sheet closes before taking it', async () => {
    const editor = await openReady();
    act(() => {
      editor().receiveFile(png);
    });
    act(() => {
      editor().openSheet(null);
    });
    expect(editor().incoming).toBeNull();
    let taken: File | null = png;
    act(() => {
      taken = editor().takeIncoming();
    });
    expect(taken).toBeNull();
  });

  it('does not hold the file while another sheet is open', async () => {
    const editor = await openReady();
    act(() => {
      editor().openSheet('text');
    });
    act(() => {
      editor().receiveFile(png);
    });
    expect(editor().sheet).toBe('text');
    expect(editor().incoming).toBeNull();
    expect(editor().toastMessage?.message).toBe(
      'Close this panel first, then paste or drop again.',
    );
  });
});
