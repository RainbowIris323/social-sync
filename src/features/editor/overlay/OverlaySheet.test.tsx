// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../../tests/support/fakePlayer';
import { grabFrame } from '../../../engine/grabFrame';
import { openMediaInput } from '../../../engine/mediaSource';
import { renderPoster } from '../../../engine/poster';
import { createPreviewPlayer } from '../../../engine/previewPlayer';
import { probeImage, probeVideo } from '../../../engine/probe';
import { createMemoryStorage } from '../../../platform/memoryStorage';
import { createMemorySources } from '../../../platform/memorySources';
import type { ImageResult, ImageSearchPage } from '../../../platform/sources';
import { installDropGuard } from '../../../platform/dropGuard';
import { abortError, type FetchOptions, StorageError } from '../../../platform/storage';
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
    probeImage: vi.fn(),
    probeVideo: vi.fn(),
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

/** What the memory storage's `fetchMedia` answers in the next editor opened. */
let fetches: Record<string, File | Error> = {};
/** What the memory sources' searches answer in the next editor opened, page by page. */
let pages: ImageSearchPage[] = [];
/** The automation origin the memory sources report in the next editor opened. */
let automationOrigin: string | null = null;

beforeEach(() => {
  fetches = {};
  pages = [];
  automationOrigin = null;
  vi.mocked(probeImage).mockResolvedValue({
    kind: 'image',
    durationSeconds: 0,
    codedSize: { width: 1600, height: 1200 },
    rotation: 0,
    hasAudio: false,
    videoCodec: null,
    audioCodec: null,
    videoDecodable: true,
    audioDecodable: false,
    hdr: false,
  });
  vi.mocked(probeVideo).mockResolvedValue({
    kind: 'video',
    durationSeconds: 6,
    codedSize: { width: 320, height: 180 },
    rotation: 0,
    hasAudio: false,
    videoCodec: 'avc1.64001f',
    audioCodec: null,
    videoDecodable: true,
    audioDecodable: false,
    hdr: false,
  });
  vi.mocked(openMediaInput).mockReturnValue({ dispose: vi.fn() } as unknown as ReturnType<
    typeof openMediaInput
  >);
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
  storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}`, fetches });
  storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
  storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
  storage.files.set('m4.png', new File(['v'], 'photo.png'));
  await storage.saveProject('p1', project);
  const editor = (
    <EditorScreen
      projectId="p1"
      storage={storage}
      sources={createMemorySources({ pages, automationOrigin })}
      platform="ios"
    />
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

/** The link field's name. */
const LINK_FIELD = 'Link to a video or image file';

/** One of the sheet's ways in. */
function ways(sheet: HTMLElement, name: string): HTMLElement {
  const group = within(sheet).getByRole('group', { name: 'Where the overlay comes from' });
  return within(group).getByRole('button', { name });
}

/** Lets the sheet's question to the sources about the automation origin, asked as it opens, settle. */
async function originAsked(): Promise<void> {
  await act(
    () =>
      new Promise<void>((done) => {
        setTimeout(done, 0);
      }),
  );
}

/** Chooses "From link", types a link and presses Fetch. */
function fetchLink(sheet: HTMLElement, link: string): void {
  fireEvent.click(ways(sheet, 'From link'));
  fireEvent.change(within(sheet).getByRole('textbox', { name: LINK_FIELD }), {
    target: { value: link },
  });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Fetch' }));
}

/**
 * Makes the storage's fetches wait until they are aborted.
 *
 * @returns The `fetchMedia` spy.
 */
function endlessFetches() {
  return vi.spyOn(storage, 'fetchMedia').mockImplementation(
    (_projectId: string, _mediaId: string, _from, options?: FetchOptions) =>
      new Promise((_, reject) => {
        options?.signal?.addEventListener('abort', () => {
          reject(abortError());
        });
      }),
  );
}

/** One of the buttons in the sheet's footer (the fetch card has a Cancel of its own). */
const footerButton = (sheet: HTMLElement, name: string): HTMLElement =>
  within(defined(sheet.querySelector<HTMLElement>('.sh-f'))).getByRole('button', { name });

describe('OverlaySheet: adding', () => {
  it('opens as "Add overlay" with the file pane chosen', async () => {
    const sheet = await openSheet();
    expect(ways(sheet, 'From file')).toHaveAttribute('aria-pressed', 'true');
    expect(within(sheet).getByText('MP4, MOV, WebM, JPG or PNG from this device')).toBeVisible();
    expect(within(sheet).getByText('Recent on this device')).toBeVisible();
    expect(within(sheet).queryByRole('textbox', { name: LINK_FIELD })).not.toBeInTheDocument();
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
    // The way in cannot change while the file is copied.
    expect(ways(sheet, 'From link')).toBeDisabled();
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

describe('OverlaySheet: from a link', () => {
  const CLIP_URL = 'https://www.example.com/clip.mp4';
  const WEB_PAGE =
    'This link is a web page or another kind of file, not a video or image. Download the file yourself, then use From file.';

  it('shows the three ways in when adding, and none when editing', async () => {
    const sheet = await openSheet();
    const group = within(sheet).getByRole('group', { name: 'Where the overlay comes from' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['From file', 'From link', 'Images']);
    fireEvent.click(ways(sheet, 'From link'));
    expect(ways(sheet, 'From link')).toHaveAttribute('aria-pressed', 'true');
    expect(ways(sheet, 'From file')).toHaveAttribute('aria-pressed', 'false');
    expect(within(sheet).getByRole('textbox', { name: LINK_FIELD })).toBeInTheDocument();
    expect(
      within(sheet).queryByRole('button', { name: 'Choose a video or image' }),
    ).not.toBeInTheDocument();
    fireEvent.click(ways(sheet, 'Images'));
    expect(within(sheet).getByRole('searchbox', { name: 'Search for an image' })).toBeVisible();
    expect(within(sheet).queryByRole('textbox', { name: LINK_FIELD })).not.toBeInTheDocument();
    expect(
      within(sheet).queryByRole('button', { name: 'Choose a video or image' }),
    ).not.toBeInTheDocument();
    fireEvent.click(ways(sheet, 'From file'));
    expect(within(sheet).getByRole('button', { name: 'Choose a video or image' })).toBeVisible();
    cleanup();

    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Overlay 1: Channel A clip, 0:01\.0 / }));
    fireEvent.click(tool('Overlay'));
    const edit = screen.getByRole('dialog', { name: 'Edit overlay' });
    expect(within(edit).queryByRole('group', { name: 'Where the overlay comes from' })).toBeNull();
    expect(within(edit).queryByRole('textbox', { name: LINK_FIELD })).toBeNull();
  });

  it('fetches a link and makes a draft credited to its host', async () => {
    fetches = { [CLIP_URL]: new File(['v'], 'clip.mp4', { type: 'video/mp4' }) };
    const sheet = await openSheet(3);
    fetchLink(sheet, CLIP_URL);
    const credit = await within(sheet).findByRole('textbox', { name: /^Source credit/ });
    expect(credit).toHaveValue('example.com');
    await waitFor(() => {
      expect(added()).toHaveLength(1);
    });
    expect(added()[0]).toMatchObject({ credit: 'example.com', start: 3, end: 5 });
    const media = defined(current().media.find((m) => m.id === added()[0]?.mediaId));
    expect(media).toMatchObject({ kind: 'video', name: 'clip.mp4', sourceUrl: CLIP_URL });
    // The part to use shows, as for a chosen video, and the link stays in its field.
    expect(within(sheet).getByRole('group', { name: 'Part to use' })).toBeInTheDocument();
    expect(within(sheet).getByRole('textbox', { name: LINK_FIELD })).toHaveValue(CLIP_URL);
    fireEvent.click(footerButton(sheet, 'Add to slot'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(added()).toHaveLength(1);
    expect(added()[0]).toMatchObject({ credit: 'example.com' });
    fireEvent.click(topBar('Undo'));
    expect(current()).toEqual(LOADED);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('leaves no media entry in the project on Cancel after a fetched draft', async () => {
    fetches = { [CLIP_URL]: new File(['v'], 'clip.mp4', { type: 'video/mp4' }) };
    const sheet = await openSheet(3);
    fetchLink(sheet, CLIP_URL);
    await within(sheet).findByRole('textbox', { name: /^Source credit/ });
    await waitFor(() => {
      expect(added()).toHaveLength(1);
    });
    expect(current().media.some((m) => m.sourceUrl === CLIP_URL)).toBe(true);
    fireEvent.click(footerButton(sheet, 'Cancel'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(current().media.some((m) => m.sourceUrl === CLIP_URL)).toBe(false);
    expect(current()).toEqual(LOADED);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('shows a refusal from the link and keeps the sheet usable', async () => {
    const PAGE = 'https://www.youtube.com/watch?v=x';
    fetches = { [PAGE]: new StorageError('refused', WEB_PAGE) };
    const sheet = await openSheet(3);
    const fetchSpy = vi.spyOn(storage, 'fetchMedia');
    fetchLink(sheet, PAGE);
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(WEB_PAGE);
    expect(
      within(sheet).queryByRole('textbox', { name: /^Source credit/ }),
    ).not.toBeInTheDocument();
    expect(added()).toHaveLength(0);
    expect(ways(sheet, 'From file')).toBeEnabled();
    const fetchButton = within(sheet).getByRole('button', { name: 'Fetch' });
    expect(fetchButton).toBeEnabled();
    fireEvent.click(fetchButton);
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(WEB_PAGE);
    // Nothing fetched stays behind.
    expect([...storage.files.keys()]).toEqual(['m1.mp4', 'm2.mp4', 'm4.png']);
  });

  it('clears a refusal from the link when another pane is chosen', async () => {
    const PAGE = 'https://www.youtube.com/watch?v=x';
    fetches = { [PAGE]: new StorageError('refused', WEB_PAGE) };
    const sheet = await openSheet(3);
    fetchLink(sheet, PAGE);
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(WEB_PAGE);
    fireEvent.click(ways(sheet, 'Images'));
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(ways(sheet, 'From link'));
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('clears a refused file when another pane is chosen', async () => {
    vi.mocked(importMedia).mockResolvedValue({ ok: false, message: 'This file is empty.' });
    const sheet = await openSheet(3);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('This file is empty.');
    fireEvent.click(ways(sheet, 'From link'));
    fireEvent.click(ways(sheet, 'From file'));
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('refuses a bad link without asking the core', async () => {
    const sheet = await openSheet(3);
    const fetchSpy = vi.spyOn(storage, 'fetchMedia');
    fetchLink(sheet, 'http://example.com/clip.mp4');
    expect(within(sheet).getByRole('alert')).toHaveTextContent(
      'Only links that start with https:// can be fetched.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fetches an http link on the automation origin the sources report', async () => {
    const link = 'http://127.0.0.1:8123/files/clip.mp4';
    automationOrigin = 'http://127.0.0.1:8123';
    fetches = { [link]: new File(['v'], 'clip.mp4', { type: 'video/mp4' }) };
    const sheet = await openSheet(3);
    await originAsked();
    fetchLink(sheet, link);
    const credit = await within(sheet).findByRole('textbox', { name: /^Source credit/ });
    expect(credit).toHaveValue('127.0.0.1');
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('refuses the same http link when the sources report no automation origin', async () => {
    const sheet = await openSheet(3);
    await originAsked();
    const fetchSpy = vi.spyOn(storage, 'fetchMedia');
    fetchLink(sheet, 'http://127.0.0.1:8123/files/clip.mp4');
    expect(within(sheet).getByRole('alert')).toHaveTextContent(
      'Only links that start with https:// can be fetched.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses a pasted link that is too long rather than cutting it short', async () => {
    const user = userEvent.setup();
    const sheet = await openSheet(3);
    const fetchSpy = vi.spyOn(storage, 'fetchMedia');
    fireEvent.click(ways(sheet, 'From link'));
    const field = within(sheet).getByRole('textbox', { name: LINK_FIELD });
    await user.click(field);
    await user.paste('https://example.com/' + 'a'.repeat(2080));
    expect(field).toHaveValue('https://example.com/' + 'a'.repeat(2080));
    await user.click(within(sheet).getByRole('button', { name: 'Fetch' }));
    expect(within(sheet).getByRole('alert')).toHaveTextContent(
      'This is not a link the app can read.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('cancels a fetch when the sheet closes', async () => {
    const sheet = await openSheet(3);
    const fetchSpy = endlessFetches();
    fetchLink(sheet, CLIP_URL);
    expect(await within(sheet).findByText('Fetching the file')).toBeInTheDocument();
    const signal = defined(fetchSpy.mock.calls[0]?.[3]?.signal);
    expect(signal.aborted).toBe(false);
    fireEvent.click(footerButton(sheet, 'Cancel'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(signal.aborted).toBe(true);
    await act(async () => {
      await Promise.resolve();
    });
    expect(current()).toEqual(LOADED);
    expect([...storage.files.keys()]).toEqual(['m1.mp4', 'm2.mp4', 'm4.png']);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('cannot switch pane while a fetch runs', async () => {
    const sheet = await openSheet(3);
    endlessFetches();
    fetchLink(sheet, CLIP_URL);
    expect(await within(sheet).findByText('Fetching the file')).toBeInTheDocument();
    for (const name of ['From file', 'From link', 'Images']) {
      expect(ways(sheet, name)).toBeDisabled();
    }
    expect(within(sheet).getByRole('button', { name: 'Fetch' })).toBeDisabled();
    fireEvent.click(ways(sheet, 'From file'));
    expect(within(sheet).getByRole('textbox', { name: LINK_FIELD })).toBeInTheDocument();
    // The fetch card's own Cancel stops it, and the ways in come back.
    const card = defined(within(sheet).getByText('Fetching the file').closest<HTMLElement>('.gen'));
    fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(ways(sheet, 'From file')).toBeEnabled();
    });
    expect(within(sheet).queryByText('Fetching the file')).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('OverlaySheet: from an image search', () => {
  const LAKE: ImageResult = {
    source: 'commons',
    id: 'c1',
    title: 'Lake at dawn',
    creator: 'Ann Lee',
    licence: 'CC BY 2.0',
    credit: 'Ann Lee · CC BY 2.0',
    attribution: '"Lake at dawn" by Ann Lee, CC BY 2.0, via Wikimedia Commons',
    landingUrl: 'https://commons.wikimedia.org/wiki/File:Lake.jpg',
    thumbnailUrl: 'https://upload.wikimedia.org/thumb/Lake.jpg',
    width: 1600,
    height: 1200,
    pick: { kind: 'commons', title: 'File:Lake.jpg' },
  };
  const PIER: ImageResult = {
    ...LAKE,
    source: 'openverse',
    id: 'o1',
    title: 'Old pier',
    credit: 'Bo Ek · CC0 1.0',
    attribution: '"Old pier" by Bo Ek, CC0 1.0, via Openverse',
    landingUrl: 'https://openverse.org/image/o1',
    pick: { kind: 'openverse', url: 'https://example.org/pier.jpg' },
  };
  const REFUSED = 'This file is too large to fetch.';

  beforeEach(() => {
    pages = [{ results: [LAKE, PIER], more: false, problems: [] }];
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:thumb'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  });

  afterEach(() => {
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  });

  /** Chooses "Images", searches for a lake and waits for the results. */
  async function searchLake(sheet: HTMLElement): Promise<void> {
    fireEvent.click(ways(sheet, 'Images'));
    fireEvent.change(within(sheet).getByRole('searchbox', { name: 'Search for an image' }), {
      target: { value: 'lake' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Search' }));
    await within(sheet).findByRole('button', { name: 'Lake at dawn, Ann Lee · CC BY 2.0' });
  }

  const result = (sheet: HTMLElement, name: RegExp): HTMLElement =>
    within(sheet).getByRole('button', { name });

  it('adds a picked image as a draft with its credit, source and attribution', async () => {
    fetches = { 'File:Lake.jpg': new File(['j'], 'Lake.jpg', { type: 'image/jpeg' }) };
    const sheet = await openSheet(3);
    await searchLake(sheet);
    fireEvent.click(result(sheet, /^Lake at dawn/));
    const credit = await within(sheet).findByRole('textbox', { name: /^Source credit/ });
    expect(credit).toHaveValue('Ann Lee · CC BY 2.0');
    // The grid stays, so that another result can replace the draft.
    expect(result(sheet, /^Old pier/)).toBeEnabled();
    fireEvent.click(footerButton(sheet, 'Add to slot'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(added()).toHaveLength(1);
    expect(added()[0]).toMatchObject({ credit: 'Ann Lee · CC BY 2.0', start: 3 });
    const media = defined(current().media.find((m) => m.id === added()[0]?.mediaId));
    expect(media).toMatchObject({
      kind: 'image',
      name: 'Lake.jpg',
      sourceUrl: LAKE.landingUrl,
      attribution: LAKE.attribution,
    });
    fireEvent.click(topBar('Undo'));
    expect(current()).toEqual(LOADED);
  });

  /** The media entries of the project that the sample project does not have. */
  const fetchedMedia = () =>
    current().media.filter((m) => !LOADED.media.some((loaded) => loaded.id === m.id));

  it('leaves no media entry in the project on Cancel after a picked image', async () => {
    fetches = { 'File:Lake.jpg': new File(['j'], 'Lake.jpg', { type: 'image/jpeg' }) };
    const sheet = await openSheet(3);
    await searchLake(sheet);
    fireEvent.click(result(sheet, /^Lake at dawn/));
    await within(sheet).findByRole('textbox', { name: /^Source credit/ });
    await waitFor(() => {
      expect(fetchedMedia()).toHaveLength(1);
    });
    fireEvent.click(footerButton(sheet, 'Cancel'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fetchedMedia()).toEqual([]);
    expect(current()).toEqual(LOADED);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('replaces the draft with a second picked image, keeping one media entry', async () => {
    fetches = {
      'File:Lake.jpg': new File(['j'], 'Lake.jpg', { type: 'image/jpeg' }),
      'https://example.org/pier.jpg': new File(['j'], 'pier.jpg', { type: 'image/jpeg' }),
    };
    const sheet = await openSheet(3);
    await searchLake(sheet);
    fireEvent.click(result(sheet, /^Lake at dawn/));
    const credit = await within(sheet).findByRole('textbox', { name: /^Source credit/ });
    await waitFor(() => {
      expect(fetchedMedia()).toHaveLength(1);
    });
    fireEvent.click(result(sheet, /^Old pier/));
    await waitFor(() => {
      expect(credit).toHaveValue('Bo Ek · CC0 1.0');
    });
    await waitFor(() => {
      expect(fetchedMedia().map((m) => m.name)).toEqual(['pier.jpg']);
    });
    expect(added()).toHaveLength(1);
    expect(added()[0]).toMatchObject({ mediaId: fetchedMedia()[0]?.id });
    fireEvent.click(footerButton(sheet, 'Add to slot'));
    expect(fetchedMedia().map((m) => m.name)).toEqual(['pier.jpg']);
    expect(added()).toHaveLength(1);
  });

  it('shows a refusal when the picked image cannot be fetched and lets another be picked', async () => {
    fetches = {
      'File:Lake.jpg': new StorageError('refused', REFUSED),
      'https://example.org/pier.jpg': new File(['j'], 'pier.jpg', { type: 'image/jpeg' }),
    };
    const sheet = await openSheet(3);
    await searchLake(sheet);
    fireEvent.click(result(sheet, /^Lake at dawn/));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(REFUSED);
    expect(added()).toHaveLength(0);
    expect([...storage.files.keys()]).toEqual(['m1.mp4', 'm2.mp4', 'm4.png']);
    fireEvent.click(result(sheet, /^Old pier/));
    const credit = await within(sheet).findByRole('textbox', { name: /^Source credit/ });
    expect(credit).toHaveValue('Bo Ek · CC0 1.0');
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(added()).toHaveLength(1);
    });
  });

  it('clears a refused pick when a new search answers', async () => {
    fetches = { 'File:Lake.jpg': new StorageError('refused', REFUSED) };
    const sheet = await openSheet(3);
    await searchLake(sheet);
    fireEvent.click(result(sheet, /^Lake at dawn/));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(REFUSED);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
    });
    expect(result(sheet, /^Lake at dawn/)).toBeInTheDocument();
  });

  it('cannot switch pane or pick again while a picked image is fetched, until Cancel', async () => {
    const sheet = await openSheet(3);
    await searchLake(sheet);
    const fetchSpy = endlessFetches();
    fireEvent.click(result(sheet, /^Lake at dawn/));
    expect(await within(sheet).findByText('Fetching the image')).toBeInTheDocument();
    expect(ways(sheet, 'From file')).toBeDisabled();
    expect(result(sheet, /^Old pier/)).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: 'Search' })).toBeDisabled();
    const card = defined(
      within(sheet).getByText('Fetching the image').closest<HTMLElement>('.gen'),
    );
    fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }));
    expect(defined(fetchSpy.mock.calls[0]?.[3]?.signal).aborted).toBe(true);
    await waitFor(() => {
      expect(result(sheet, /^Old pier/)).toBeEnabled();
    });
    expect(ways(sheet, 'From file')).toBeEnabled();
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
    expect(added()).toHaveLength(0);
  });
});

/**
 * Pastes or drops files on the page, as the web view sends them (jsdom has no DataTransfer).
 *
 * @returns The event, to see whether its default was prevented.
 */
function arrive(type: 'paste' | 'dragover' | 'drop', files: File[]): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, type === 'paste' ? 'clipboardData' : 'dataTransfer', {
    value: { files, items: [], types: files.length > 0 ? ['Files'] : [], dropEffect: 'none' },
  });
  fireEvent(document.body, event);
  return event;
}

describe('OverlaySheet: paste and drop', () => {
  let removeGuard: () => void = () => undefined;

  beforeEach(() => {
    // As `main.tsx` installs it before the app renders.
    removeGuard = installDropGuard();
  });

  afterEach(() => {
    removeGuard();
  });

  const png = new File(['p'], 'photo.png', { type: 'image/png' });
  const mp4 = new File(['v'], 'b-roll.mp4', { type: 'video/mp4' });
  const pdf = new File(['d'], 'notes.pdf', { type: 'application/pdf' });
  const CLOSE_FIRST = 'Close this panel first, then paste or drop again.';

  /** The files the mocked import was given, in order. */
  const imported = () => vi.mocked(importMedia).mock.calls.map(([args]) => args.file);

  it('opens the overlay sheet with a pasted image as the draft', async () => {
    await openEditor();
    seek(3);
    expect(arrive('paste', [png]).defaultPrevented).toBe(true);
    const sheet = screen.getByRole('dialog', { name: 'Add overlay' });
    expect(ways(sheet, 'From file')).toHaveAttribute('aria-pressed', 'true');
    expect(await within(sheet).findByRole('slider', { name: 'Crop zoom' })).toBeInTheDocument();
    expect(imported()).toEqual([png]);
    await waitFor(() => {
      expect(added()).toHaveLength(1);
    });
    expect(added()[0]).toMatchObject({ mediaId: 'm4', start: 3 });
    fireEvent.click(footerButton(sheet, 'Add to slot'));
    expect(added()).toHaveLength(1);
    fireEvent.click(topBar('Undo'));
    expect(current()).toEqual(LOADED);
  });

  it('makes exactly one import for one paste, under StrictMode', async () => {
    await openEditor(undefined, true);
    arrive('paste', [png]);
    const sheet = screen.getByRole('dialog', { name: 'Add overlay' });
    await within(sheet).findByRole('slider', { name: 'Crop zoom' });
    await waitFor(() => {
      expect(added()).toHaveLength(1);
    });
    expect(imported()).toEqual([png]);
  });

  it('adds a dropped video the same way', async () => {
    vi.mocked(importMedia).mockResolvedValue({ ok: true, media: BROLL, warnings: [] });
    await openEditor();
    seek(3);
    expect(arrive('dragover', [mp4]).defaultPrevented).toBe(true);
    expect(arrive('drop', [mp4]).defaultPrevented).toBe(true);
    const sheet = screen.getByRole('dialog', { name: 'Add overlay' });
    expect(await within(sheet).findByRole('group', { name: 'Part to use' })).toBeInTheDocument();
    expect(imported()).toEqual([mp4]);
    await waitFor(() => {
      expect(added()).toHaveLength(1);
    });
    expect(added()[0]).toMatchObject({ mediaId: 'm5', start: 3 });
  });

  it('opens to add, not to edit, when an overlay is selected on the timeline', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Overlay 1: Channel A clip, 0:01\.0 / }));
    arrive('paste', [png]);
    const sheet = screen.getByRole('dialog', { name: 'Add overlay' });
    await within(sheet).findByRole('slider', { name: 'Crop zoom' });
    await waitFor(() => {
      expect(added()).toHaveLength(1);
    });
    expect(defined(current().overlays.find((o) => o.id === 'o1'))).toEqual(LOADED.overlays[0]);
  });

  it('switches to From file when a file arrives on another pane', async () => {
    const sheet = await openSheet(3);
    fireEvent.click(ways(sheet, 'Images'));
    arrive('drop', [png]);
    expect(await within(sheet).findByRole('slider', { name: 'Crop zoom' })).toBeInTheDocument();
    expect(ways(sheet, 'From file')).toHaveAttribute('aria-pressed', 'true');
    expect(imported()).toEqual([png]);
  });

  it('replaces the draft with a second file, in the same gesture', async () => {
    const sheet = await openSheet(3);
    await choose(sheet);
    vi.mocked(importMedia).mockResolvedValue({ ok: true, media: BROLL, warnings: [] });
    arrive('paste', [mp4]);
    await within(sheet).findByRole('group', { name: 'Part to use' });
    await waitFor(() => {
      expect(added()).toHaveLength(1);
      expect(added()[0]).toMatchObject({ mediaId: 'm5' });
    });
    fireEvent.click(footerButton(sheet, 'Add to slot'));
    fireEvent.click(topBar('Undo'));
    expect(current()).toEqual(LOADED);
  });

  it('asks to close another panel first', async () => {
    await openEditor();
    fireEvent.click(tool('Text'));
    expect(screen.getByRole('dialog', { name: /text/i })).toBeInTheDocument();
    arrive('paste', [png]);
    expect(await screen.findByText(CLOSE_FIRST)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Add overlay' })).not.toBeInTheDocument();
    await act(async () => {
      await Promise.resolve();
    });
    expect(importMedia).not.toHaveBeenCalled();
    expect(current().media).toEqual(LOADED.media);
  });

  it('asks to close the panel when an overlay is being edited', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Overlay 1: Channel A clip, 0:01\.0 / }));
    fireEvent.click(tool('Overlay'));
    const sheet = screen.getByRole('dialog', { name: 'Edit overlay' });
    arrive('drop', [png]);
    expect(await screen.findByText(CLOSE_FIRST)).toBeInTheDocument();
    expect(sheet).toBeInTheDocument();
    expect(importMedia).not.toHaveBeenCalled();
    fireEvent.click(footerButton(sheet, 'Cancel'));
    expect(current()).toEqual(LOADED);
  });

  it('asks to wait while a file is fetched', async () => {
    const sheet = await openSheet(3);
    endlessFetches();
    fetchLink(sheet, 'https://www.example.com/clip.mp4');
    expect(await within(sheet).findByText('Fetching the file')).toBeInTheDocument();
    arrive('paste', [png]);
    expect(await screen.findByText('Wait for the current file to finish.')).toBeInTheDocument();
    expect(importMedia).not.toHaveBeenCalled();
    expect(ways(sheet, 'From link')).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows a refusal for a dropped PDF as a toast', async () => {
    await openEditor();
    expect(arrive('drop', [pdf]).defaultPrevented).toBe(true);
    expect(
      await screen.findByText('Only a video or an image can be added this way.'),
    ).toBeInTheDocument();
    arrive('paste', [png, mp4]);
    expect(await screen.findByText('Add one file at a time.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(importMedia).not.toHaveBeenCalled();
  });

  it('says nothing about a drop of text, and never lets the window open it', async () => {
    await openEditor();
    expect(arrive('drop', []).defaultPrevented).toBe(true);
    expect(arrive('paste', []).defaultPrevented).toBe(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // No toast was shown.
    expect(document.querySelector('.toast.on')).toBeNull();
  });

  it('stops listening when the editor closes', async () => {
    await openEditor();
    cleanup();
    arrive('paste', [png]);
    arrive('drop', [png]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(importMedia).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('waits for a file being chosen rather than losing a pasted one', async () => {
    vi.mocked(chooseFile).mockReturnValue(new Promise(() => undefined));
    const sheet = await openSheet(3);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    arrive('paste', [png]);
    expect(await screen.findByText('Wait for the current file to finish.')).toBeInTheDocument();
    expect(importMedia).not.toHaveBeenCalled();
  });
});

describe('OverlaySheet: the Paste an image button', () => {
  const NO_IMAGE = 'There is no image to paste.';
  const UNREADABLE =
    'The clipboard could not be read. Copy the image again, or use the file chooser.';

  /** An item on the clipboard with the given types, each read as a small blob of that type. */
  const item = (...types: string[]) =>
    ({
      types,
      getType: vi.fn((type: string) => Promise.resolve(new Blob(['x'], { type }))),
    }) as unknown as ClipboardItem;

  /** Gives the page a clipboard that `read` answers, or one without `read`. */
  function stubClipboard(read?: () => Promise<ClipboardItem[]>): void {
    Object.defineProperty(navigator, 'clipboard', {
      value: read ? { read } : {},
      configurable: true,
    });
  }

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  const pasteButton = (sheet: HTMLElement) =>
    within(sheet).getByRole('button', { name: 'Paste an image' });

  it.each([
    ['image/png', 'pasted-image.png'],
    ['image/jpeg', 'pasted-image.jpg'],
    ['image/webp', 'pasted-image.webp'],
  ])('pastes an image from the button (%s)', async (type, name) => {
    const read = vi.fn(() => Promise.resolve([item('text/plain'), item('text/html', type)]));
    stubClipboard(read);
    const sheet = await openSheet(3);
    fireEvent.click(pasteButton(sheet));
    expect(await within(sheet).findByRole('slider', { name: 'Crop zoom' })).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(1);
    const file = defined(vi.mocked(importMedia).mock.calls[0]?.[0].file);
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe(name);
    expect(file.type).toBe(type);
    await waitFor(() => {
      expect(added()).toHaveLength(1);
    });
  });

  it('says when the clipboard has no image, and when it cannot be read', async () => {
    const read = vi.fn(() => Promise.resolve([item('text/plain')]));
    stubClipboard(read);
    const sheet = await openSheet(3);
    fireEvent.click(pasteButton(sheet));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(NO_IMAGE);
    read.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
    fireEvent.click(pasteButton(sheet));
    await waitFor(() => {
      expect(within(sheet).getByRole('alert')).toHaveTextContent(UNREADABLE);
    });
    expect(importMedia).not.toHaveBeenCalled();
    // The next attempt clears the sentence: the chooser, or a file dropped on the editor.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    await within(sheet).findByRole('slider', { name: 'Crop zoom' });
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(pasteButton(sheet));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(UNREADABLE);
    arrive('drop', [new File(['v'], 'b-roll.mp4', { type: 'video/mp4' })]);
    await waitFor(() => {
      expect(vi.mocked(importMedia)).toHaveBeenCalledTimes(2);
    });
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('is disabled while the clipboard is read, and drops an answer that comes after the pane went', async () => {
    let answer: (items: ClipboardItem[]) => void = () => undefined;
    stubClipboard(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const sheet = await openSheet(3);
    fireEvent.click(pasteButton(sheet));
    expect(pasteButton(sheet)).toBeDisabled();
    fireEvent.click(ways(sheet, 'Images'));
    await act(async () => {
      answer([item('image/png')]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(importMedia).not.toHaveBeenCalled();
    fireEvent.click(ways(sheet, 'From file'));
    expect(pasteButton(sheet)).toBeEnabled();
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says to wait when a file is being chosen', async () => {
    stubClipboard(() => Promise.resolve([item('image/png')]));
    vi.mocked(chooseFile).mockReturnValue(new Promise(() => undefined));
    const sheet = await openSheet(3);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    fireEvent.click(pasteButton(sheet));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(
      'Wait for the current file to finish.',
    );
    expect(importMedia).not.toHaveBeenCalled();
  });

  it('disables the button while a file is copied', async () => {
    stubClipboard(() => Promise.resolve([item('image/png')]));
    vi.mocked(importMedia).mockReturnValue(new Promise(() => undefined));
    const sheet = await openSheet(3);
    expect(pasteButton(sheet)).toBeEnabled();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Choose a video or image' }));
    await within(sheet).findByRole('progressbar');
    expect(pasteButton(sheet)).toBeDisabled();
  });

  it('hides the paste button where the clipboard cannot be read', async () => {
    const sheet = await openSheet(3);
    expect(within(sheet).queryByRole('button', { name: 'Paste an image' })).toBeNull();
    cleanup();
    stubClipboard();
    const again = await openSheet(3);
    expect(within(again).queryByRole('button', { name: 'Paste an image' })).toBeNull();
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
