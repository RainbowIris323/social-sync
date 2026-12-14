// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { createMemorySources } from '../../platform/memorySources';
import { sampleProject } from '../../project/sampleProject';
import type { MediaEntry } from '../../project/schema';
import { defined } from '../../project/testHelpers';
import { chooseFile } from './chooseFile';
import { EditorScreen } from './EditorScreen';
import { importMedia } from './importFlow';

vi.mock('../../engine/previewPlayer', () => ({ createPreviewPlayer: vi.fn() }));
vi.mock('../../engine/poster', () => ({
  renderPoster: vi.fn(() => Promise.resolve(new Blob())),
}));
vi.mock('../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(),
}));
vi.mock('./chooseFile', () => ({ chooseFile: vi.fn() }));
vi.mock('./importFlow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./importFlow')>();
  return { ...actual, importMedia: vi.fn() };
});
vi.mock('./sheets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./sheets')>();
  return { SHEETS: { ...actual.SHEETS, reframe: () => null } };
});

/** The video the mocked import returns. */
const BROLL: MediaEntry = {
  id: 'm5',
  kind: 'video',
  name: 'b-roll.mp4',
  durationSeconds: 4,
  codedSize: { width: 1920, height: 1080 },
  rotation: 0,
  hasAudio: true,
  storage: { kind: 'stored', file: 'm5.mp4' },
};

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
  vi.mocked(chooseFile).mockResolvedValue(new File(['v'], 'b-roll.mp4'));
  vi.mocked(importMedia).mockResolvedValue({ ok: true, media: BROLL, warnings: [] });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Opens the sample project, with a text that starts at 3 s, in the editor. */
async function openEditor(): Promise<void> {
  const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
  storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
  storage.files.set('m5.mp4', new File(['v'], 'b-roll.mp4'));
  const project = sampleProject();
  project.texts.push({
    ...defined(project.texts[0]),
    id: 't2',
    role: 'text',
    text: 'Later',
    start: 3,
    end: 5,
  });
  await storage.saveProject('p1', project);
  render(
    <EditorScreen
      projectId="p1"
      storage={storage}
      sources={createMemorySources()}
      platform="ios"
    />,
  );
  await screen.findByRole('group', { name: 'Timeline' });
}

/** The player the editor made. */
function thePlayer(): FakePlayer {
  return defined(vi.mocked(createPreviewPlayer).mock.results.at(-1)?.value as FakePlayer);
}

/** The project the editor last gave the player. */
function current() {
  return defined(thePlayer().setProject.mock.calls.at(-1)?.[0]);
}

/** A promise settled from outside, for an import that finishes when the test says. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('Add video', () => {
  it('adds the video at the end when nothing is selected, and Undo removes it with its media', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Add video' }));
    const added = await screen.findByRole('button', { name: 'Video: Take 3, 0:05.0 to 0:09.0' });
    expect(added).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Added b-roll.mp4')).toBeInTheDocument();
    expect(vi.mocked(importMedia)).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'base', accept: 'video', projectId: 'p1' }),
    );
    // The player is given the project in an effect, which may run just after the clip shows.
    await waitFor(() => {
      expect(current().media.map((m) => m.id)).toContain('m5');
    });
    await waitFor(() => {
      expect(thePlayer().setSources.mock.calls.at(-1)?.[0].has('m5')).toBe(true);
    });
    const toast = defined(screen.getByText('Added b-roll.mp4').parentElement);
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(current().segments).toHaveLength(2);
      expect(current().media.map((m) => m.id)).not.toContain('m5');
    });
  });

  it('adds it after the selected clip and moves later items by its length', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 1, / }));
    fireEvent.click(screen.getByRole('button', { name: 'Add video' }));
    expect(
      await screen.findByRole('button', { name: 'Video: Take 2, 0:03.0 to 0:07.0' }),
    ).toHaveAttribute('aria-pressed', 'true');
    // The player is given the project in an effect, which may run just after the clip shows.
    await waitFor(() => {
      expect(current().segments).toHaveLength(3);
    });
    const project = current();
    expect(project.overlays[0]).toMatchObject({ start: 1, end: 3 });
    expect(project.texts.find((t) => t.id === 't2')).toMatchObject({ start: 7 });
    expect(defined(project.segments[1])).toMatchObject({
      mediaId: 'm5',
      sourceStart: 0,
      sourceEnd: 4,
    });
  });

  it('shows a refused import and adds nothing', async () => {
    vi.mocked(importMedia).mockResolvedValue({
      ok: false,
      message: 'This video uses HEVC, which this device cannot play.',
    });
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Add video' }));
    expect(
      await screen.findByText('This video uses HEVC, which this device cannot play.'),
    ).toBeInTheDocument();
    expect(current().segments).toHaveLength(2);
    expect(screen.queryByText(/^Added /)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('adds nothing when no file is chosen', async () => {
    vi.mocked(chooseFile).mockResolvedValue(null);
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Add video' }));
    await waitFor(() => {
      expect(chooseFile).toHaveBeenCalledWith('video');
    });
    expect(importMedia).not.toHaveBeenCalled();
  });

  it('shows the copy progress with Cancel while importing', async () => {
    let report: ((fraction: number) => void) | undefined;
    let signal: AbortSignal | undefined;
    vi.mocked(importMedia).mockImplementation((args) => {
      report = args.onProgress;
      signal = args.signal;
      return new Promise(() => undefined);
    });
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Add video' }));
    await screen.findByRole('progressbar', { name: 'Copying your video' });
    expect(screen.getByRole('button', { name: 'Add video' })).toBeDisabled();
    report?.(0.5);
    expect(await screen.findByRole('progressbar', { name: 'Copying your video' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(signal?.aborted).toBe(true);
  });

  it('is disabled while a sheet that holds a gesture is open', async () => {
    await openEditor();
    expect(screen.getByRole('button', { name: 'Add video' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
    expect(screen.getByRole('button', { name: 'Add video' })).toBeDisabled();
  });

  it('holds an import that finishes during a timeline drag until the drag ends', async () => {
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    const pending = deferred<Awaited<ReturnType<typeof importMedia>>>();
    vi.mocked(importMedia).mockReturnValue(pending.promise);
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 1, / }));
    fireEvent.click(screen.getByRole('button', { name: 'Add video' }));
    await screen.findByRole('progressbar', { name: 'Copying your video' });
    const handle = screen.getByRole('button', { name: 'Trim end of Take 1' });
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 100, clientY: 20 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 80, clientY: 20 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 60, clientY: 20 });
    await act(async () => {
      pending.resolve({ ok: true, media: BROLL, warnings: [] });
      await pending.promise;
    });
    expect(current().segments).toHaveLength(2);
    expect(screen.queryByText('Added b-roll.mp4')).not.toBeInTheDocument();
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 60, clientY: 20 });
    expect(await screen.findByText('Added b-roll.mp4')).toBeInTheDocument();
    await waitFor(() => {
      expect(current().segments).toHaveLength(3);
    });
    const toast = defined(screen.getByText('Added b-roll.mp4').parentElement);
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    // Only the clip and its media go; the trim is its own step.
    await waitFor(() => {
      expect(current().segments).toHaveLength(2);
      expect(current().media.map((m) => m.id)).not.toContain('m5');
      expect(defined(current().segments[0]).sourceEnd).toBeLessThan(5);
    });
  });

  it('holds an import that finishes while a gesture sheet is open until it closes', async () => {
    const pending = deferred<Awaited<ReturnType<typeof importMedia>>>();
    vi.mocked(importMedia).mockReturnValue(pending.promise);
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Add video' }));
    await screen.findByRole('progressbar', { name: 'Copying your video' });
    fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
    await act(async () => {
      pending.resolve({ ok: true, media: BROLL, warnings: [] });
      await pending.promise;
    });
    expect(current().segments).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
    expect(await screen.findByText('Added b-roll.mp4')).toBeInTheDocument();
    await waitFor(() => {
      expect(current().segments).toHaveLength(3);
    });
  });

  it('stops an import in progress when the editor closes, and adds nothing', async () => {
    const pending = deferred<Awaited<ReturnType<typeof importMedia>>>();
    let signal: AbortSignal | undefined;
    vi.mocked(importMedia).mockImplementation((args) => {
      signal = args.signal;
      return pending.promise;
    });
    await openEditor();
    const player = thePlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Add video' }));
    await screen.findByRole('progressbar', { name: 'Copying your video' });
    cleanup();
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      pending.resolve({ ok: true, media: BROLL, warnings: [] });
      await pending.promise;
    });
    expect(defined(player.setProject.mock.calls.at(-1)?.[0]).segments).toHaveLength(2);
  });

  it('opens one chooser for two quick presses', async () => {
    const chosen = deferred<File | null>();
    vi.mocked(chooseFile).mockReturnValue(chosen.promise);
    await openEditor();
    const button = screen.getByRole('button', { name: 'Add video' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(chooseFile).toHaveBeenCalledTimes(1);
    await act(async () => {
      chosen.resolve(null);
      await chosen.promise;
    });
  });
});
