// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../tests/support/fakePlayer';
import {
  ExportCancelledError,
  ExportInterruptedError,
  exportProject,
} from '../../engine/exportProject';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { recordError } from '../../platform/errorLog';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { createMemorySources } from '../../platform/memorySources';
import { revealFile } from '../../platform/revealFile';
import { saveFile } from '../../platform/saveFile';
import { holdWakeLock } from '../../platform/wakeLock';
import { sampleProject } from '../../project/sampleProject';
import { defined } from '../../project/testHelpers';
import { EditorScreen } from '../editor/EditorScreen';

vi.mock('../../engine/previewPlayer', () => ({ createPreviewPlayer: vi.fn() }));
vi.mock('../../engine/poster', () => ({
  renderPoster: vi.fn(() => Promise.resolve(new Blob())),
}));
vi.mock('../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(),
}));
vi.mock('../../engine/proofExport', () => ({ probeMp4: vi.fn() }));
vi.mock('../../engine/exportProject', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/exportProject')>()),
  exportProject: vi.fn(),
}));
vi.mock('../../platform/errorLog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/errorLog')>()),
  recordError: vi.fn(),
}));
vi.mock('../../platform/wakeLock', () => ({ holdWakeLock: vi.fn() }));
vi.mock('../../platform/saveFile', () => ({ saveFile: vi.fn() }));
vi.mock('../../platform/revealFile', () => ({ revealFile: vi.fn() }));

/** A 2.4 MB result for the sample project, which is 5 seconds long. */
const RESULT = {
  file: new Blob([new Uint8Array(2_400_000)], { type: 'video/mp4' }),
  durationSeconds: 5,
  plan: { ok: true },
};

let releaseWakeLock = vi.fn();
let createUrl = vi.fn();
let revokeUrl = vi.fn();

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
  releaseWakeLock = vi.fn();
  vi.mocked(holdWakeLock).mockResolvedValue(releaseWakeLock);
  let urls = 0;
  createUrl = vi.fn(() => `blob:result-${String((urls += 1))}`);
  revokeUrl = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeUrl });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 10 }),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'canShare');
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(document, 'visibilityState');
});

/**
 * Opens the sample project in the editor, with every media file present except the named ones.
 *
 * @param options - The platform, any media files to leave out, and whether to use `StrictMode`.
 */
async function openEditor(
  options: {
    platform?: string;
    without?: string[];
    strict?: boolean;
    /** Keeps every media lookup pending until this promise settles. */
    hold?: Promise<void>;
  } = {},
): Promise<void> {
  const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  for (const [name, title] of [
    ['m1.mp4', 'talk.mp4'],
    ['m2.mp4', 'clip.mp4'],
  ] as const) {
    if (!options.without?.includes(name)) {
      storage.files.set(name, new File(['v'], title));
    }
  }
  await storage.saveProject('p1', sampleProject());
  const { hold } = options;
  if (hold) {
    const lookup = storage.accessMedia.bind(storage);
    storage.accessMedia = async (...args) => {
      await hold;
      return lookup(...args);
    };
  }
  const screenEl = (
    <EditorScreen
      projectId="p1"
      storage={storage}
      sources={createMemorySources()}
      platform={options.platform ?? 'windows'}
    />
  );
  render(options.strict ? <StrictMode>{screenEl}</StrictMode> : screenEl);
  await screen.findByRole('group', { name: 'Timeline' });
  if (hold) {
    return;
  }
  const present = 2 - (options.without?.length ?? 0);
  await waitFor(() => {
    const sources = thePlayer().setSources.mock.calls.at(-1)?.[0];
    expect(sources?.size).toBe(present);
  });
}

function thePlayer(): FakePlayer {
  return defined(vi.mocked(createPreviewPlayer).mock.results.at(-1)?.value as FakePlayer);
}

const topBarExport = (): HTMLElement =>
  within(screen.getByRole('banner')).getByRole('button', { name: 'Export' });
const dialog = (): HTMLElement => screen.getByRole('dialog', { name: 'Export' });
const inDialog = (name: string): HTMLElement => within(dialog()).getByRole('button', { name });
/** The dimmed backdrop behind an open sheet on a phone. */
const scrim = (): Element => defined(document.querySelector('.sheets .scrim'));

/** The options the latest `exportProject` call got. */
function exportOptions(): NonNullable<Parameters<typeof exportProject>[1]> {
  return defined(vi.mocked(exportProject).mock.calls.at(-1)?.[1]);
}

/** Makes `exportProject` wait until the test settles it. */
function holdExport(): {
  succeed: () => Promise<void>;
  fail: (error: unknown) => Promise<void>;
} {
  let succeed: (value: typeof RESULT) => void = () => undefined;
  let fail: (error: unknown) => void = () => undefined;
  vi.mocked(exportProject).mockImplementation(
    (_request, options) =>
      new Promise((resolve, reject) => {
        succeed = resolve as (value: typeof RESULT) => void;
        fail = reject;
        // As the real export does, stop with a cancellation when the signal aborts.
        options?.signal?.addEventListener('abort', () => {
          reject(new ExportCancelledError());
        });
      }),
  );
  return {
    succeed: () =>
      act(async () => {
        succeed(RESULT);
        await Promise.resolve();
      }),
    fail: (error) =>
      act(async () => {
        fail(error);
        await Promise.resolve();
      }),
  };
}

/** Opens the Export sheet and lets the export start. */
async function startExport(): Promise<void> {
  fireEvent.click(topBarExport());
  await waitFor(() => {
    expect(exportProject).toHaveBeenCalled();
  });
}

/** Opens the sheet on a finished export. */
async function finishedExport(options: Parameters<typeof openEditor>[0] = {}): Promise<void> {
  const held = holdExport();
  await openEditor(options);
  await startExport();
  await held.succeed();
  await screen.findByRole('heading', { name: 'Your short is ready' });
}

describe('ExportSheet', () => {
  it('opens from the top bar and starts exporting at once, pausing the preview', async () => {
    holdExport();
    await openEditor();
    expect(topBarExport()).toBeEnabled();
    await startExport();
    expect(within(dialog()).getByRole('heading', { name: 'Exporting' })).toBeInTheDocument();
    expect(holdWakeLock).toHaveBeenCalled();
    expect(thePlayer().pause).toHaveBeenCalled();
    const [request] = defined(vi.mocked(exportProject).mock.calls.at(-1));
    expect(request.project.name).toBe('My short');
    expect([...request.access.keys()].sort()).toEqual(['m1', 'm2']);
    expect(request.platform).toBe('windows');
    expect(within(dialog()).getByText('1080 by 1920, 30 fps, about 5 MB')).toBeInTheDocument();
  });

  it('shows the progress and the current step', async () => {
    holdExport();
    await openEditor();
    await startExport();
    act(() => {
      exportOptions().onProgress?.(0.5, 'encoding');
    });
    const ring = within(dialog()).getByRole('progressbar', { name: 'Export progress' });
    expect(ring).toHaveAttribute('aria-valuenow', '50');
    expect(within(dialog()).getByText('50%')).toBeInTheDocument();
    const steps = within(dialog()).getAllByRole('listitem');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveTextContent('Checking this device, done');
    expect(steps[1]).toHaveTextContent(/^Rendering video and sound$/);
    expect(steps[2]).toHaveTextContent(/^Writing the file$/);
    expect(steps[0]).toHaveClass('done');
    expect(steps[1]).toHaveClass('now');
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
    expect(steps[2]).not.toHaveClass('done');
    expect(steps[2]).not.toHaveClass('now');
  });

  it('shows the finished short with a player and the description', async () => {
    await finishedExport();
    const player = dialog().querySelector('video');
    expect(player).toHaveAttribute('src', 'blob:result-1');
    expect(within(dialog()).getByText('Ready to post')).toBeInTheDocument();
    expect(within(dialog()).getByText('0:05.0, 2.4 MB')).toBeInTheDocument();
    expect(dialog().querySelector('pre')?.textContent).toBe('My short\n\nClips used:\nChannel A');
    expect(within(dialog()).getByText('31 characters')).toBeInTheDocument();
  });

  it('copies the description, then says Copied', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await finishedExport();
    fireEvent.click(inDialog('Copy'));
    await waitFor(() => {
      expect(inDialog('Copied')).toBeInTheDocument();
    });
    expect(writeText).toHaveBeenCalledWith('My short\n\nClips used:\nChannel A');
  });

  it('selects the text and says Select and copy when copying is refused', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await finishedExport();
    fireEvent.click(inDialog('Copy'));
    await waitFor(() => {
      expect(inDialog('Select and copy')).toBeInTheDocument();
    });
    expect(window.getSelection()?.toString()).toContain('Clips used:');
  });

  it('shares the file where the device can, and offers no Save copy on a phone', async () => {
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    await finishedExport({ platform: 'ios' });
    expect(within(dialog()).queryByRole('button', { name: 'Save copy' })).not.toBeInTheDocument();
    fireEvent.click(inDialog('Share'));
    await waitFor(() => {
      expect(share).toHaveBeenCalledTimes(1);
    });
    const [data] = defined(share.mock.calls[0] as [{ files: File[] }] | undefined);
    expect(data.files).toHaveLength(1);
    expect(data.files[0]?.name).toBe('My short.mp4');
    expect(data.files[0]?.type).toBe('video/mp4');
  });

  it('ignores a closed share sheet and reports another failure', async () => {
    const share = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('closed', 'AbortError'))
      .mockRejectedValueOnce(new Error('no apps'));
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    await finishedExport({ platform: 'android' });
    fireEvent.click(inDialog('Share'));
    await waitFor(() => {
      expect(share).toHaveBeenCalledTimes(1);
    });
    expect(within(dialog()).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(inDialog('Share'));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
      'Could not share: no apps',
    );
  });

  it('says so when the device can neither share nor save the video', async () => {
    // A phone (no Save copy) whose web view cannot share files (no navigator.canShare).
    await finishedExport({ platform: 'android' });
    expect(
      within(dialog()).getByText("This device can't share or save the video from the app yet."),
    ).toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'Save copy' })).not.toBeInTheDocument();
  });

  it('says nothing of the kind where the video can be saved or shared', async () => {
    await finishedExport();
    expect(within(dialog()).queryByText(/can't share or save/)).not.toBeInTheDocument();
  });

  it('saves a copy on desktop, then shows where and offers Show in folder', async () => {
    vi.mocked(saveFile).mockResolvedValue('C:\\out\\a.mp4');
    vi.mocked(revealFile).mockResolvedValue();
    await finishedExport();
    expect(within(dialog()).queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
    fireEvent.click(inDialog('Save copy'));
    expect(await within(dialog()).findByText('Saved to C:\\out\\a.mp4')).toBeInTheDocument();
    expect(saveFile).toHaveBeenCalledWith('My short.mp4', RESULT.file);
    fireEvent.click(inDialog('Show in folder'));
    expect(revealFile).toHaveBeenCalledWith('C:\\out\\a.mp4');
  });

  it('says nothing when the save dialog is cancelled', async () => {
    vi.mocked(saveFile).mockResolvedValue(null);
    await finishedExport();
    fireEvent.click(inDialog('Save copy'));
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalled();
    });
    expect(within(dialog()).queryByText(/Saved to/)).not.toBeInTheDocument();
    expect(within(dialog()).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('refuses to export when a media file is missing, saying which', async () => {
    await openEditor({ without: ['m2.mp4'] });
    fireEvent.click(topBarExport());
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
      'Can\'t export: "clip.mp4" is missing. Locate it or remove it from the project.',
    );
    expect(exportProject).not.toHaveBeenCalled();
    expect(holdWakeLock).not.toHaveBeenCalled();
  });

  it('cancels without an error when the sheet is closed, and lets go of the wake lock', async () => {
    holdExport();
    await openEditor();
    await startExport();
    const { signal } = exportOptions();
    expect(signal?.aborted).toBe(false);
    fireEvent.click(inDialog('Close'));
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Export' })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(releaseWakeLock).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(recordError).not.toHaveBeenCalled();
  });

  it('cancels when Escape is pressed', async () => {
    holdExport();
    await openEditor();
    await startExport();
    const { signal } = exportOptions();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(signal?.aborted).toBe(true);
  });

  it('shows the interruption sentence as written, and Try again starts one new export', async () => {
    const held = holdExport();
    await openEditor();
    await startExport();
    await held.fail(
      new ExportInterruptedError(
        'The export was interrupted when Social Sync went to the background. Keep the app open and try again.',
      ),
    );
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(
      'The export was interrupted when Social Sync went to the background. Keep the app open and try again.',
    );
    await waitFor(() => {
      expect(releaseWakeLock).toHaveBeenCalledTimes(1);
    });
    expect(exportProject).toHaveBeenCalledTimes(1);
    fireEvent.click(inDialog('Try again'));
    await waitFor(() => {
      expect(exportProject).toHaveBeenCalledTimes(2);
    });
    expect(within(dialog()).getByRole('heading', { name: 'Exporting' })).toBeInTheDocument();
    expect(within(dialog()).queryByRole('alert')).not.toBeInTheDocument();
    expect(holdWakeLock).toHaveBeenCalledTimes(2);
  });

  it('shows any other failure as its message', async () => {
    const held = holdExport();
    await openEditor();
    await startExport();
    await held.fail(new Error('Processing the video failed: out of memory'));
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(
      'Processing the video failed: out of memory',
    );
  });

  it('lets go of the wake lock after a success', async () => {
    await finishedExport();
    expect(releaseWakeLock).toHaveBeenCalledTimes(1);
  });

  it('starts one export under StrictMode', async () => {
    holdExport();
    await openEditor({ strict: true });
    fireEvent.click(topBarExport());
    await waitFor(() => {
      expect(exportProject).toHaveBeenCalled();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(exportProject).toHaveBeenCalledTimes(1);
    expect(holdWakeLock).toHaveBeenCalledTimes(1);
    expect(exportOptions().signal?.aborted).toBe(false);
  });

  it('says so when 20 seconds pass without progress', async () => {
    holdExport();
    await openEditor();
    vi.useFakeTimers();
    fireEvent.click(topBarExport());
    await act(async () => {
      await Promise.resolve();
    });
    expect(exportProject).toHaveBeenCalled();
    expect(within(dialog()).queryByRole('status')).not.toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(19_000);
      await Promise.resolve();
    });
    expect(within(dialog()).queryByRole('status')).not.toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(1_000);
      await Promise.resolve();
    });
    expect(within(dialog()).getByRole('status')).toHaveTextContent('No progress for 20 s');
    act(() => {
      exportOptions().onProgress?.(0.1, 'encoding');
    });
    expect(within(dialog()).queryByRole('status')).not.toBeInTheDocument();
  });

  it('revokes its object URL when it unmounts', async () => {
    await finishedExport();
    expect(revokeUrl).not.toHaveBeenCalled();
    fireEvent.click(inDialog('Close'));
    expect(revokeUrl).toHaveBeenCalledWith('blob:result-1');
  });

  it('stays open on a tap beside it, running or finished; Close still closes it', async () => {
    const held = holdExport();
    await openEditor();
    await startExport();
    const { signal } = exportOptions();
    fireEvent.click(scrim());
    expect(dialog()).toBeInTheDocument();
    expect(signal?.aborted).toBe(false);
    await held.succeed();
    await screen.findByRole('heading', { name: 'Your short is ready' });
    fireEvent.click(scrim());
    expect(within(dialog()).getByText('Ready to post')).toBeInTheDocument();
    expect(revokeUrl).not.toHaveBeenCalled();
    fireEvent.click(inDialog('Close'));
    expect(screen.queryByRole('dialog', { name: 'Export' })).not.toBeInTheDocument();
  });

  it('leaves other sheets closing on a tap beside them, after an export too', async () => {
    holdExport();
    await openEditor();
    await startExport();
    fireEvent.click(inDialog('Close'));
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Editing tools' })).getByRole('button', {
        name: 'Text',
      }),
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(scrim());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('replaces another open sheet and exports the project as it is', async () => {
    holdExport();
    await openEditor();
    // The Text sheet is open; opening Export replaces it.
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Editing tools' })).getByRole('button', {
        name: 'Text',
      }),
    );
    await startExport();
    const [request] = defined(vi.mocked(exportProject).mock.calls.at(-1));
    expect(request.project.texts).toHaveLength(1);
  });

  it('lets go of the wake lock and the gate on close even if the export never settles', async () => {
    vi.mocked(exportProject).mockImplementation(() => new Promise(() => undefined));
    const removed = vi.spyOn(document, 'removeEventListener');
    await openEditor();
    await startExport();
    fireEvent.click(inDialog('Close'));
    expect(releaseWakeLock).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    await act(async () => {
      await Promise.resolve();
    });
    expect(releaseWakeLock).toHaveBeenCalledTimes(1);
  });

  it('releases a wake lock that arrives after the sheet closed', async () => {
    let arrive: (release: () => void) => void = () => undefined;
    vi.mocked(holdWakeLock).mockImplementation(
      () =>
        new Promise((resolve) => {
          arrive = resolve;
        }),
    );
    await openEditor();
    fireEvent.click(topBarExport());
    await waitFor(() => {
      expect(holdWakeLock).toHaveBeenCalled();
    });
    fireEvent.click(inDialog('Close'));
    expect(releaseWakeLock).not.toHaveBeenCalled();
    await act(async () => {
      arrive(releaseWakeLock);
      await Promise.resolve();
    });
    expect(releaseWakeLock).toHaveBeenCalledTimes(1);
    expect(exportProject).not.toHaveBeenCalled();
  });

  it('shows a failure before the export starts, and disposes the gate', async () => {
    vi.mocked(holdWakeLock).mockRejectedValue(new Error('no lock today'));
    const removed = vi.spyOn(document, 'removeEventListener');
    await openEditor();
    fireEvent.click(topBarExport());
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('no lock today');
    expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(exportProject).not.toHaveBeenCalled();
  });

  describe('while the media is still being looked for', () => {
    /** Opens the editor with every media lookup held, and presses Export. */
    async function pressExportEarly(without: string[] = []): Promise<() => void> {
      let letThrough: () => void = () => undefined;
      const hold = new Promise<void>((resolve) => {
        letThrough = resolve;
      });
      holdExport();
      await openEditor({ hold, without });
      fireEvent.click(topBarExport());
      await act(async () => {
        await Promise.resolve();
      });
      return letThrough;
    }

    it('waits, saying nothing is missing, then exports once when the media is ready', async () => {
      const letThrough = await pressExportEarly();
      expect(within(dialog()).getByRole('heading', { name: 'Exporting' })).toBeInTheDocument();
      expect(within(dialog()).queryByRole('alert')).not.toBeInTheDocument();
      expect(exportProject).not.toHaveBeenCalled();
      letThrough();
      await waitFor(() => {
        expect(exportProject).toHaveBeenCalledTimes(1);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(exportProject).toHaveBeenCalledTimes(1);
    });

    it('shows the missing message when a file turns out to be missing', async () => {
      const letThrough = await pressExportEarly(['m2.mp4']);
      letThrough();
      expect(await within(dialog()).findByRole('alert')).toHaveTextContent('"clip.mp4" is missing');
      expect(exportProject).not.toHaveBeenCalled();
    });

    it('never exports when the sheet is closed during the wait', async () => {
      const letThrough = await pressExportEarly();
      fireEvent.click(inDialog('Close'));
      letThrough();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(exportProject).not.toHaveBeenCalled();
      expect(holdWakeLock).not.toHaveBeenCalled();
    });
  });

  it('puts a failure after a trip to the background down to the interruption', async () => {
    const held = holdExport();
    await openEditor();
    await startExport();
    for (const state of ['hidden', 'visible'] as const) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }
    await held.fail(new Error('The encoder stopped'));
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(
      'The export was interrupted when Social Sync went to the background. Keep the app open and try again.',
    );
  });
});
