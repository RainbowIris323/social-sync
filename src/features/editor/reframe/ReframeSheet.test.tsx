// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../../tests/support/fakePlayer';
import { grabFrame } from '../../../engine/grabFrame';
import { createPreviewPlayer } from '../../../engine/previewPlayer';
import { createMemoryStorage } from '../../../platform/memoryStorage';
import { createMemorySources } from '../../../platform/memorySources';
import { reframeFor } from '../../../project/reframe';
import { sampleProject } from '../../../project/sampleProject';
import { defined } from '../../../project/testHelpers';
import { EditorScreen } from '../EditorScreen';

vi.mock('../../../engine/previewPlayer', () => ({ createPreviewPlayer: vi.fn() }));
vi.mock('../../../engine/poster', () => ({
  renderPoster: vi.fn(() => Promise.resolve(new Blob())),
}));
vi.mock('../../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(),
}));
vi.mock('../../../engine/grabFrame', () => ({ grabFrame: vi.fn() }));
// The real Reframe sheet, and a stub Overlay sheet that renders nothing, to switch to.
vi.mock('../sheets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../sheets')>();
  return { SHEETS: { ...actual.SHEETS, overlay: () => null } };
});

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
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
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

/** Opens the sample project in the editor. */
async function openEditor(strict = false): Promise<void> {
  const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
  storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
  await storage.saveProject('p1', sampleProject());
  const screenEl = (
    <EditorScreen
      projectId="p1"
      storage={storage}
      sources={createMemorySources()}
      platform="windows"
    />
  );
  render(strict ? <StrictMode>{screenEl}</StrictMode> : screenEl);
  await screen.findByRole('group', { name: 'Timeline' });
  // Wait for the loaded project to reach the player, and for the media to be found.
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

/** Opens the Reframe sheet and returns it. */
async function openSheet(strict = false): Promise<HTMLElement> {
  await openEditor(strict);
  fireEvent.click(tool('Reframe'));
  return screen.getByRole('dialog', { name: 'Reframe' });
}

/** Moves the playhead, then opens the Reframe sheet and returns it. */
async function openSheetAt(time: number): Promise<HTMLElement> {
  await openEditor();
  act(() => {
    thePlayer().seek(time);
  });
  fireEvent.click(tool('Reframe'));
  return screen.getByRole('dialog', { name: 'Reframe' });
}

/** Sets the frame's size as the browser would measure it. */
function sizeFrame(): void {
  vi.spyOn(screen.getByTestId('source-frame'), 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 320, 180),
  );
}

const reframeOf = (index: number) => defined(current().segments[index]).reframe;
const FILL = sampleProject().segments[0]?.reframe;

describe('ReframeSheet', () => {
  it('opens from the enabled tool as a dialog that names the clip', async () => {
    const sheet = await openSheet();
    expect(within(sheet).getByText('Take 1')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Crop to fill' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(sheet).getByText('Move the frame')).toBeInTheDocument();
    expect(within(sheet).getByText('Whole screen shows')).toBeInTheDocument();
    expect(within(sheet).getByText('Two parts, one above the other')).toBeInTheDocument();
    expect(
      within(sheet).getByText('Drag the frame to choose what stays in view'),
    ).toBeInTheDocument();
  });

  it('changes the clip under the playhead and then the selected clip', async () => {
    const sheet = await openSheetAt(1);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fit with blur' }));
    expect(reframeOf(0)).toEqual({ mode: 'fit', background: 'blur' });
    expect(reframeOf(1)).toEqual(FILL);
    expect(within(sheet).getByText('Everything in frame')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Dark' }));
    expect(reframeOf(0)).toEqual({ mode: 'fit', background: 'dark' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(reframeOf(0)).toEqual(FILL);
    expect(topBar('Undo')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 2, / }));
    fireEvent.click(tool('Reframe'));
    const second = screen.getByRole('dialog', { name: 'Reframe' });
    expect(within(second).getByText('Take 2')).toBeInTheDocument();
    fireEvent.click(within(second).getByRole('button', { name: 'Fit with blur' }));
    fireEvent.click(within(second).getByRole('button', { name: 'Dark' }));
    expect(reframeOf(0)).toEqual(FILL);
    expect(reframeOf(1)).toEqual({ mode: 'fit', background: 'dark' });
    // The playhead (1) is outside Take 2, so its frame is the clip's first.
    expect(grabFrame).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'blob:talk.mp4' }),
      'video',
      8,
      expect.any(Number),
    );
  });

  it('shows the frame at the playhead when it is inside the clip', async () => {
    await openSheetAt(1);
    // Take 1 starts at 2 s in m1, so the playhead at 1 s is 3 s into the source.
    expect(grabFrame).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'blob:talk.mp4' }),
      'video',
      3,
      expect.any(Number),
    );
  });

  it('drags one stacked window at a time, ignoring a second finger', async () => {
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stacked' }));
    sizeFrame();
    const start = reframeFor('stacked', { width: 1920, height: 1080 });
    if (start.mode !== 'stacked' || !start.bottom) {
      throw new Error('expected a stacked reframe with two windows');
    }
    const top = within(sheet).getByRole('group', { name: 'Top frame' });
    const bottom = within(sheet).getByRole('group', { name: 'Bottom frame' });
    fireEvent.pointerDown(top, { pointerId: 1, clientX: 100, clientY: 50 });
    fireEvent.pointerMove(top, { pointerId: 1, clientX: 132, clientY: 50 });
    fireEvent.pointerDown(bottom, { pointerId: 2, clientX: 200, clientY: 50 });
    fireEvent.pointerMove(bottom, { pointerId: 2, clientX: 240, clientY: 50 });
    fireEvent.pointerMove(top, { pointerId: 1, clientX: 164, clientY: 50 });
    fireEvent.pointerUp(top, { pointerId: 1, clientX: 164, clientY: 50 });
    fireEvent.pointerMove(bottom, { pointerId: 2, clientX: 260, clientY: 50 });
    fireEvent.pointerUp(bottom, { pointerId: 2, clientX: 260, clientY: 50 });
    const end = reframeOf(0);
    expect(end.mode === 'stacked' && end.top.x).toBeCloseTo(start.top.x + 0.2, 9);
    expect(end.mode === 'stacked' && end.top.y).toBe(start.top.y);
    expect(end.mode === 'stacked' && end.bottom).toEqual(start.bottom);
  });

  it('puts back only the dragged stacked window when its pointer is cancelled', async () => {
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stacked' }));
    sizeFrame();
    const start = reframeFor('stacked', { width: 1920, height: 1080 });
    const top = within(sheet).getByRole('group', { name: 'Top frame' });
    fireEvent.pointerDown(top, { pointerId: 1, clientX: 100, clientY: 50 });
    fireEvent.pointerMove(top, { pointerId: 1, clientX: 132, clientY: 50 });
    fireEvent.pointerCancel(top, { pointerId: 1 });
    expect(reframeOf(0)).toEqual(start);
  });

  it('moves the crop window, zooms, and applies as one undo step', async () => {
    const sheet = await openSheet();
    sizeFrame();
    const win = within(sheet).getByRole('group', { name: '9:16 frame' });
    const x = defined(FILL?.mode === 'fill' ? FILL.crop.x : undefined);
    expect(x).toBe(0.341796875);
    fireEvent.pointerDown(win, { pointerId: 1, clientX: 100, clientY: 50 });
    fireEvent.pointerMove(win, { pointerId: 1, clientX: 132, clientY: 50 });
    fireEvent.pointerUp(win, { pointerId: 1, clientX: 132, clientY: 50 });
    const moved = reframeOf(0);
    expect(moved.mode === 'fill' && moved.crop.x).toBeCloseTo(0.441796875, 9);
    fireEvent.change(within(sheet).getByRole('slider', { name: 'Reframe zoom' }), {
      target: { value: '200' },
    });
    const zoomed = reframeOf(0);
    expect(zoomed.mode === 'fill' && zoomed.crop.height).toBe(0.5);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Apply' }));
    expect(screen.getByText('Reframe applied to Take 1')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(topBar('Undo')).toBeEnabled();
    fireEvent.click(topBar('Undo'));
    expect(reframeOf(0)).toEqual(FILL);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('puts the crop back when the window drag is cancelled, and keeps the sheet open', async () => {
    const sheet = await openSheet();
    sizeFrame();
    const win = within(sheet).getByRole('group', { name: '9:16 frame' });
    fireEvent.pointerDown(win, { pointerId: 1, clientX: 100, clientY: 50 });
    fireEvent.pointerMove(win, { pointerId: 1, clientX: 132, clientY: 50 });
    fireEvent.pointerCancel(win, { pointerId: 1 });
    expect(reframeOf(0)).toEqual(FILL);
    expect(screen.getByRole('dialog', { name: 'Reframe' })).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fit with blur' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(reframeOf(0)).toEqual(FILL);
  });

  it('stacks two windows and lets the lower half be a blurred copy', async () => {
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stacked' }));
    const stacked = reframeFor('stacked', { width: 1920, height: 1080 });
    expect(reframeOf(0)).toEqual(stacked);
    expect(within(sheet).getByRole('group', { name: 'Top frame' })).toBeInTheDocument();
    expect(within(sheet).getByRole('group', { name: 'Bottom frame' })).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Blurred copy' }));
    expect(reframeOf(0)).toMatchObject({ mode: 'stacked', bottom: null });
    expect(within(sheet).queryByRole('group', { name: 'Bottom frame' })).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Second part' }));
    expect(reframeOf(0)).toEqual(stacked);
    expect(within(sheet).getByRole('group', { name: 'Bottom frame' })).toBeInTheDocument();
  });

  it('restores the reframe when another sheet replaces it', async () => {
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fit with blur' }));
    fireEvent.click(tool('Overlay'));
    expect(reframeOf(0)).toEqual(FILL);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('restores an interrupted trim drag and holds its own gesture instead', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 1, / }));
    const before = current();
    const handle = screen.getByRole('button', { name: 'Trim end of Take 1' });
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 300, clientY: 20 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 240, clientY: 20 });
    expect(current()).not.toEqual(before);
    fireEvent.click(tool('Reframe'));
    expect(current()).toEqual(before);
    const sheet = screen.getByRole('dialog', { name: 'Reframe' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fit with blur' }));
    expect(reframeOf(0)).toEqual({ mode: 'fit', background: 'blur' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(current()).toEqual(before);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('cancels with the close button and Escape, and survives StrictMode', async () => {
    const sheet = await openSheet(true);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fit with blur' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(reframeOf(0)).toEqual(FILL);
    expect(topBar('Undo')).toBeDisabled();
    fireEvent.click(tool('Reframe'));
    fireEvent.click(screen.getByRole('button', { name: 'Fit with blur' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(reframeOf(0)).toEqual(FILL);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // An applied edit stays applied through the unmount, in StrictMode too.
    fireEvent.click(tool('Reframe'));
    fireEvent.click(screen.getByRole('button', { name: 'Fit with blur' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(reframeOf(0)).toEqual({ mode: 'fit', background: 'blur' });
    expect(topBar('Undo')).toBeEnabled();
  });
});
