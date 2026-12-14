// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../../tests/support/fakePlayer';
import { grabFrame } from '../../../engine/grabFrame';
import { renderPoster } from '../../../engine/poster';
import { createPreviewPlayer } from '../../../engine/previewPlayer';
import { createMemoryStorage } from '../../../platform/memoryStorage';
import { createMemorySources } from '../../../platform/memorySources';
import { sampleProject } from '../../../project/sampleProject';
import type { MediaEntry, OverlayItem, Project } from '../../../project/schema';
import { defined } from '../../../project/testHelpers';
import { chooseFile } from '../chooseFile';
import { EditorScreen } from '../EditorScreen';
import { importMedia } from '../importFlow';
import { withoutUnusedMedia } from '../mediaSession';

vi.mock('../../../engine/previewPlayer', () => ({ createPreviewPlayer: vi.fn() }));
vi.mock('../../../engine/poster', () => ({
  renderPoster: vi.fn(() => Promise.resolve(new Blob())),
}));
vi.mock('../../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(),
}));
vi.mock('../../../engine/probe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../engine/probe')>();
  return {
    ...actual,
    loadImageLayer: vi.fn(() => Promise.resolve({ width: 320, height: 180, close: vi.fn() })),
  };
});
vi.mock('../../../engine/grabFrame', () => ({ grabFrame: vi.fn() }));
vi.mock('../chooseFile', () => ({ chooseFile: vi.fn() }));
vi.mock('../importFlow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../importFlow')>();
  return { ...actual, importMedia: vi.fn() };
});

/** The sample project as the editor holds it once loaded: media nothing uses is dropped. */
const LOADED = withoutUnusedMedia(sampleProject());

/** The image the mocked import returns first. */
const PHOTO: MediaEntry = {
  id: 'm4',
  kind: 'image',
  name: 'photo.png',
  durationSeconds: 0,
  codedSize: { width: 320, height: 180 },
  rotation: 0,
  hasAudio: false,
  storage: { kind: 'stored', file: 'm4.png' },
};

/** A second file, for choosing again. */
const BROLL: MediaEntry = {
  ...PHOTO,
  id: 'm5',
  kind: 'video',
  name: 'b-roll.mp4',
  durationSeconds: 6,
  storage: { kind: 'stored', file: 'm5.mp4' },
};

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
  vi.mocked(chooseFile).mockResolvedValue(new File(['v'], 'photo.png', { type: 'image/png' }));
  vi.mocked(importMedia).mockResolvedValue({ ok: true, media: PHOTO, warnings: [] });
  vi.mocked(grabFrame).mockResolvedValue({ width: 320, height: 180, close: vi.fn() });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

/** A project with extra overlays: o2 and o3 copy o1's media and look. */
function withOverlays(extra: Partial<OverlayItem>[]): Project {
  const project = sampleProject();
  const o1 = defined(project.overlays[0]);
  extra.forEach((patch, i) => {
    project.overlays.push({ ...o1, id: `o${String(i + 2)}`, ...patch });
  });
  return project;
}

/** The storage of the project the editor last opened. */
let storage: ReturnType<typeof createMemoryStorage>;

/** Opens a project in the editor. */
async function openEditor(project: Project = sampleProject(), strict = false): Promise<void> {
  storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
  storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
  storage.files.set('m4.png', new File(['v'], 'photo.png'));
  await storage.saveProject('p1', project);
  const editor = (
    <EditorScreen projectId="p1" storage={storage} sources={createMemorySources()} platform="ios" />
  );
  render(strict ? <StrictMode>{editor}</StrictMode> : editor);
  await screen.findByRole('group', { name: 'Timeline' });
  await waitFor(() => {
    expect(thePlayer().setProject).toHaveBeenCalled();
    expect(thePlayer().setSources).toHaveBeenCalled();
  });
}

function thePlayer(): FakePlayer {
  return defined(vi.mocked(createPreviewPlayer).mock.results.at(-1)?.value as FakePlayer);
}

/** The project the editor last gave the player. */
function current() {
  return defined(thePlayer().setProject.mock.calls.at(-1)?.[0]);
}

const tool = (name: string): HTMLElement =>
  within(screen.getByRole('navigation', { name: 'Editing tools' })).getByRole('button', { name });
const topBar = (name: string): HTMLElement =>
  within(screen.getByRole('banner')).getByRole('button', { name });

/** Moves the playhead. */
function seek(time: number): void {
  act(() => {
    thePlayer().seek(time);
  });
}

/** Opens the Overlay tool's sheet, with the playhead at a time. */
async function openSheet(time = 0, project?: Project, strict = false): Promise<HTMLElement> {
  await openEditor(project, strict);
  seek(time);
  fireEvent.click(tool('Overlay'));
  return screen.getByRole('dialog', { name: 'Add overlay' });
}

/** Presses "Choose a video or image" and waits for the draft to show. */
async function choose(sheet: HTMLElement): Promise<void> {
  fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
  await within(sheet).findByRole('textbox', { name: /^Source credit/ });
  // The player is given the project in an effect, which may run just after the draft shows.
  await waitFor(() => {
    expect(added()).toHaveLength(1);
  });
}

/** Sets the part-to-use range as the browser would measure it. */
function sizeRange(sheet: HTMLElement): void {
  vi.spyOn(
    within(sheet).getByRole('group', { name: 'Part to use' }),
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(0, 0, 480, 52));
}

/** Finds a readout whose text is split over elements. */
function readout(sheet: HTMLElement, text: string): HTMLElement {
  return within(sheet).getByText(
    (_, element) => element?.tagName === 'SPAN' && element.textContent === text,
  );
}

/** The overlays that are not o1. */
const added = () => current().overlays.filter((o) => o.id !== 'o1');

describe('OverlaySheet: adding', () => {
  it('opens as "Add overlay" with the file pane only', async () => {
    const sheet = await openSheet();
    expect(within(sheet).getByText('MP4, MOV, WebM, JPG or PNG from this device')).toBeVisible();
    expect(within(sheet).getByText('Recent on this device')).toBeVisible();
    expect(screen.queryByText('From link')).not.toBeInTheDocument();
    expect(screen.queryByText('Images')).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('slider')).not.toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Add to slot' })).toBeDisabled();
  });

  it('makes a draft of the chosen file at the playhead and Add keeps it as one undo step', async () => {
    const sheet = await openSheet(3.5);
    await choose(sheet);
    expect(vi.mocked(importMedia)).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'overlay', accept: 'visual', projectId: 'p1' }),
    );
    await waitFor(() => {
      expect(thePlayer().setSources.mock.calls.at(-1)?.[0].has('m4')).toBe(true);
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add to slot' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(added()).toHaveLength(1);
    expect(added()[0]).toMatchObject({
      mediaId: 'm4',
      layer: 0,
      start: 3.5,
      end: 5,
      frame: { x: 60, y: 120, width: 960, height: 540 },
    });
    const toast = defined(screen.getByText('Overlay added at 0:03.5').parentElement);
    expect(screen.getByRole('button', { name: /^Overlay 1: photo\.png/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    expect(current().overlays).toHaveLength(1);
    expect(current().media.map((m) => m.id)).not.toContain('m4');
  });

  it('leaves the project unchanged on Cancel after choosing', async () => {
    const sheet = await openSheet(3.5);
    await choose(sheet);
    expect(added()).toHaveLength(1);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(current()).toEqual(LOADED);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('leaves the project unchanged on the Close button and on Escape, with a draft', async () => {
    for (const close of [
      () => fireEvent.click(screen.getByRole('button', { name: 'Close' })),
      () => fireEvent.keyDown(window, { key: 'Escape' }),
    ]) {
      const sheet = await openSheet(3.5);
      await choose(sheet);
      close();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(current()).toEqual(LOADED);
      expect(topBar('Undo')).toBeDisabled();
      cleanup();
    }
  });

  it('closes cleanly with Escape and with another sheet before there is a draft', async () => {
    const sheet = await openSheet(3.5);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(sheet).not.toBeInTheDocument();
    fireEvent.click(tool('Overlay'));
    fireEvent.click(tool('Reframe'));
    expect(screen.getByRole('dialog', { name: 'Reframe' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(topBar('Undo')).toBeDisabled();
    expect(current()).toEqual(LOADED);
  });

  it('cancels the draft when another sheet replaces the sheet', async () => {
    const sheet = await openSheet(3.5);
    await choose(sheet);
    fireEvent.click(tool('Reframe'));
    expect(screen.getByRole('dialog', { name: 'Reframe' })).toBeInTheDocument();
    expect(current()).toEqual(LOADED);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(topBar('Undo')).toBeDisabled();
  });

  it('is balanced under StrictMode', async () => {
    const sheet = await openSheet(3.5, undefined, true);
    await choose(sheet);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add to slot' }));
    expect(added()).toHaveLength(1);
    fireEvent.click(topBar('Undo'));
    expect(current()).toEqual(LOADED);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('replaces the draft when a second file is chosen, in the same gesture', async () => {
    const sheet = await openSheet(3);
    await choose(sheet);
    vi.mocked(importMedia).mockResolvedValue({ ok: true, media: BROLL, warnings: [] });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    await within(sheet).findByRole('slider', { name: 'Start' });
    await waitFor(() => {
      expect(added()).toHaveLength(1);
      expect(added()[0]).toMatchObject({ mediaId: 'm5', start: 3, end: 5 });
    });
    expect(current().media.map((m) => m.id)).not.toContain('m4');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add to slot' }));
    fireEvent.click(topBar('Undo'));
    expect(current()).toEqual(LOADED);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('puts an overlay on the lowest free layer and shows a new row', async () => {
    const sheet = await openSheet(2);
    await choose(sheet);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add to slot' }));
    expect(added()[0]).toMatchObject({
      layer: 1,
      start: 2,
      end: 5,
      frame: { x: 60, y: 120, width: 960, height: 540 },
    });
    const second = screen.getByRole('group', { name: 'Overlay 2' });
    const first = screen.getByRole('group', { name: 'Overlay 1' });
    expect(second.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('refuses a fifth overlay at the playhead with a toast and makes no draft', async () => {
    const project = withOverlays([{ layer: 1 }, { layer: 2 }, { layer: 3 }]);
    const sheet = await openSheet(2, project);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    expect(
      await screen.findByText(
        'This spot already has 4 overlays, the most that can play at once. Move the playhead or delete one.',
      ),
    ).toBeInTheDocument();
    expect(current().overlays).toHaveLength(4);
    expect(within(sheet).getByRole('button', { name: 'Add to slot' })).toBeDisabled();
    expect(topBar('Undo')).toBeDisabled();
  });

  it('shows a refused import and makes no draft', async () => {
    vi.mocked(importMedia).mockResolvedValue({
      ok: false,
      message: 'This video uses HEVC, which this device cannot play.',
    });
    const sheet = await openSheet(3);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    expect(
      await within(sheet).findByText('This video uses HEVC, which this device cannot play.'),
    ).toBeInTheDocument();
    expect(
      within(sheet).queryByRole('textbox', { name: /^Source credit/ }),
    ).not.toBeInTheDocument();
    expect(current().overlays).toHaveLength(1);
  });

  it('opens one chooser for two quick presses', async () => {
    let choose: (file: File | null) => void = () => undefined;
    vi.mocked(chooseFile).mockReturnValue(
      new Promise((resolve) => {
        choose = resolve;
      }),
    );
    const sheet = await openSheet(3);
    const button = within(sheet).getByRole('button', { name: 'Choose a video or image' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(chooseFile).toHaveBeenCalledTimes(1);
    await act(async () => {
      choose(null);
      await Promise.resolve();
    });
  });

  it('shows copy progress and stops an import that is still going when the sheet closes', async () => {
    let signal: AbortSignal | undefined;
    let finish: (value: Awaited<ReturnType<typeof importMedia>>) => void = () => undefined;
    vi.mocked(importMedia).mockImplementation((args) => {
      signal = args.signal;
      args.onProgress?.(0.25);
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const sheet = await openSheet(3);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    expect(
      await within(sheet).findByRole('progressbar', { name: 'Copying your image' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      finish({ ok: true, media: PHOTO, warnings: [] });
      await Promise.resolve();
    });
    expect(current()).toEqual(LOADED);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('says "video" on the copy card when the file is a video', async () => {
    vi.mocked(chooseFile).mockResolvedValue(new File(['v'], 'a.mp4', { type: 'video/mp4' }));
    vi.mocked(importMedia).mockReturnValue(new Promise(() => undefined));
    const sheet = await openSheet(3);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    expect(
      await within(sheet).findByRole('progressbar', { name: 'Copying your video' }),
    ).toBeInTheDocument();
    expect(within(sheet).getByText('Copying your video')).toBeInTheDocument();
  });

  it('adds nothing when the chooser is answered after the sheet closed', async () => {
    let pick: (file: File | null) => void = () => undefined;
    vi.mocked(chooseFile).mockReturnValue(
      new Promise((resolve) => {
        pick = resolve;
      }),
    );
    const sheet = await openSheet(3);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await act(async () => {
      pick(new File(['v'], 'photo.png'));
      await Promise.resolve();
    });
    expect(importMedia).not.toHaveBeenCalled();
  });

  it('lists the media already in the project, and not what was dropped when it loaded', async () => {
    const sheet = await openSheet(3);
    const recent = within(sheet).getByText('Recent on this device').parentElement;
    expect(within(defined(recent)).getByRole('button', { name: /talk\.mp4/ })).toBeInTheDocument();
    expect(within(defined(recent)).getByRole('button', { name: /clip\.mp4/ })).toBeInTheDocument();
    expect(within(defined(recent)).queryByText(/card\.png/)).not.toBeInTheDocument();
    expect(within(defined(recent)).getByText('0:08, 1920 by 1080')).toBeInTheDocument();
  });

  it('sets the credit on the draft', async () => {
    const sheet = await openSheet(3);
    await choose(sheet);
    fireEvent.change(within(sheet).getByRole('textbox', { name: /^Source credit/ }), {
      target: { value: 'Clips Daily' },
    });
    expect(added()[0]).toMatchObject({ credit: 'Clips Daily' });
  });

  it('drafts a recent video with its part, which the handles and keys change', async () => {
    const sheet = await openSheet(3);
    fireEvent.click(within(sheet).getByRole('button', { name: /clip\.mp4/ }));
    const start = await within(sheet).findByRole('slider', { name: 'Start' });
    const end = within(sheet).getByRole('slider', { name: 'End' });
    await waitFor(() => {
      expect(added()).toHaveLength(1);
    });
    expect(added()[0]).toMatchObject({ mediaId: 'm2', start: 3, end: 5, sourceStart: 0 });
    expect(start).toHaveAttribute('aria-valuenow', '0');
    expect(end).toHaveAttribute('aria-valuenow', '2');
    expect(readout(sheet, 'From 0:00.0 to 0:02.0')).toBeInTheDocument();
    expect(readout(sheet, '2.0 s of 0:08')).toBeInTheDocument();
    sizeRange(sheet);
    fireEvent.pointerDown(end, { pointerId: 1, clientX: 120, clientY: 20 });
    fireEvent.pointerMove(end, { pointerId: 1, clientX: 60, clientY: 20 });
    fireEvent.pointerUp(end, { pointerId: 1, clientX: 60, clientY: 20 });
    expect(added()[0]).toMatchObject({ start: 3, end: 4, sourceStart: 0 });
    fireEvent.keyDown(start, { key: 'ArrowRight' });
    expect(added()[0]).toMatchObject({ start: 3, end: 3.5, sourceStart: 0.5 });
    expect(readout(sheet, 'From 0:00.5 to 0:01.0')).toBeInTheDocument();
    fireEvent.pointerDown(end, { pointerId: 2, clientX: 60, clientY: 20 });
    fireEvent.pointerMove(end, { pointerId: 2, clientX: 600, clientY: 20 });
    fireEvent.pointerUp(end, { pointerId: 2, clientX: 600, clientY: 20 });
    expect(added()[0]).toMatchObject({ start: 3, end: 5, sourceStart: 0.5 });
  });

  it('saves nothing of the draft when the editor is left with the sheet open', async () => {
    const sheet = await openSheet(3.5);
    await choose(sheet);
    expect(added()).toHaveLength(1);
    cleanup();
    // Leaving the editor writes what is pending, after the save already under way.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const saved = (await storage.loadProject('p1')) as Project;
    expect(saved.overlays.map((o) => o.id)).toEqual(['o1']);
    expect(saved.media.map((m) => m.id)).not.toContain('m4');
    // The poster drawn as the editor closes is of the same project.
    const poster = defined(vi.mocked(renderPoster).mock.calls.at(-1)?.[0]);
    expect(poster.overlays.map((o) => o.id)).toEqual(['o1']);
  });

  it('no longer says that a video overlay plays without its sound', async () => {
    const sheet = await openSheet(3);
    fireEvent.click(within(sheet).getByRole('button', { name: /clip\.mp4/ }));
    expect(await within(sheet).findByRole('group', { name: 'Part to use' })).toBeInTheDocument();
    expect(within(sheet).queryByText(/without their sound/)).not.toBeInTheDocument();
  });

  it('says nothing of sound for an image', async () => {
    const sheet = await openSheet(3);
    await choose(sheet);
    expect(within(sheet).queryByText(/without their sound/)).not.toBeInTheDocument();
  });

  it('has no part to use for an image', async () => {
    const sheet = await openSheet(3);
    await choose(sheet);
    expect(within(sheet).queryByRole('slider', { name: 'Start' })).not.toBeInTheDocument();
    expect(within(sheet).queryByText('Part to use')).not.toBeInTheDocument();
  });

  it('zooms the crop with Crop zoom and moves it by dragging its window', async () => {
    const sheet = await openSheet(3);
    await choose(sheet);
    const zoom = within(sheet).getByRole('slider', { name: 'Crop zoom' });
    expect(zoom).toHaveAttribute('min', '100');
    expect(zoom).toHaveAttribute('max', '250');
    fireEvent.change(zoom, { target: { value: '200' } });
    expect(defined(added()[0]).crop.width).toBeCloseTo(0.5, 9);
    vi.spyOn(screen.getByTestId('source-frame'), 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 320, 180),
    );
    const before = defined(added()[0]).crop;
    const window16 = within(sheet).getByRole('group', { name: '16:9 frame' });
    fireEvent.pointerDown(window16, { pointerId: 1, clientX: 100, clientY: 50 });
    fireEvent.pointerMove(window16, { pointerId: 1, clientX: 132, clientY: 50 });
    expect(defined(added()[0]).crop.x).toBeCloseTo(before.x + 0.1, 9);
    fireEvent.pointerCancel(window16, { pointerId: 1 });
    expect(defined(added()[0]).crop).toEqual(before);
  });
});

describe('OverlaySheet: editing and layers', () => {
  /** Selects o1 on the timeline and opens the Overlay tool. */
  async function openEdit(project?: Project, row = 'Overlay 1'): Promise<HTMLElement> {
    await openEditor(project);
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(`^${row}: Channel A clip, 0:01\\.0 `) }),
    );
    fireEvent.click(tool('Overlay'));
    return screen.getByRole('dialog', { name: 'Edit overlay' });
  }

  it('opens as "Edit overlay" from the selected overlay, and Done keeps one undo step', async () => {
    const sheet = await openEdit();
    expect(within(sheet).getByRole('textbox', { name: /^Source credit/ })).toHaveValue('Channel A');
    expect(within(sheet).queryByRole('button', { name: 'Choose a video or image' })).toBeNull();
    fireEvent.change(within(sheet).getByRole('textbox', { name: /^Source credit/ }), {
      target: { value: 'B' },
    });
    fireEvent.change(within(sheet).getByRole('slider', { name: 'Crop zoom' }), {
      target: { value: '150' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(defined(current().overlays[0]).credit).toBe('B');
    fireEvent.click(topBar('Undo'));
    expect(current()).toEqual(LOADED);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('puts the edit back on Cancel', async () => {
    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: /^Source credit/ }), {
      target: { value: 'B' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(current()).toEqual(LOADED);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('is balanced under StrictMode', async () => {
    await openEditor(undefined, true);
    fireEvent.click(screen.getByRole('button', { name: /^Overlay 1: Channel A clip, 0:01\.0 / }));
    fireEvent.click(tool('Overlay'));
    const sheet = screen.getByRole('dialog', { name: 'Edit overlay' });
    fireEvent.change(within(sheet).getByRole('textbox', { name: /^Source credit/ }), {
      target: { value: 'B' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    fireEvent.click(topBar('Undo'));
    expect(current()).toEqual(LOADED);
  });

  it('brings the overlay forward in the sheet, as one undo step once Done is pressed', async () => {
    const sheet = await openEdit(withOverlays([{ layer: 1, start: 2, end: 4 }]));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Bring forward' }));
    expect(current().overlays.map((o) => [o.id, o.layer])).toEqual([
      ['o1', 1],
      ['o2', 0],
    ]);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    fireEvent.click(topBar('Undo'));
    expect(current().overlays.map((o) => [o.id, o.layer])).toEqual([
      ['o1', 0],
      ['o2', 1],
    ]);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('disables Send backward on layer 0 and Bring forward on the top layer', async () => {
    const sheet = await openEdit();
    expect(within(sheet).getByRole('button', { name: 'Send backward' })).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: 'Bring forward' })).toBeEnabled();
    cleanup();
    vi.clearAllMocks();
    const top = withOverlays([]);
    defined(top.overlays[0]).layer = 3;
    const topSheet = await openEdit(top, 'Overlay 4');
    expect(within(topSheet).getByRole('button', { name: 'Bring forward' })).toBeDisabled();
    expect(within(topSheet).getByRole('button', { name: 'Send backward' })).toBeEnabled();
  });

  it('says so when the swap has no room', async () => {
    const project = withOverlays([
      { layer: 1, start: 2, end: 4 },
      { layer: 0, start: 3.5, end: 4.5 },
    ]);
    const sheet = await openEdit(project);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Bring forward' }));
    expect(screen.getByText('Another overlay is in the way on that layer.')).toBeInTheDocument();
    expect(defined(current().overlays[0]).layer).toBe(0);
  });
});
