// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { sampleProject } from '../../project/sampleProject';
import { defined } from '../../project/testHelpers';
import { EditorScreen } from './EditorScreen';

vi.mock('../../engine/previewPlayer', () => ({ createPreviewPlayer: vi.fn() }));
vi.mock('../../engine/poster', () => ({
  renderPoster: vi.fn(() => Promise.resolve(new Blob())),
}));
vi.mock('../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(),
}));
// A stub Reframe sheet: opening it holds a gesture, as the real one will.
vi.mock('./sheets', () => ({ SHEETS: { reframe: () => null } }));

/** The width the stubbed scroll container reports: 24 px of end padding and 60 px per second. */
const SCROLLER_WIDTH = 5 * 60 + 24;

const originalClientWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
  // jsdom has no layout: give the scroll container a width, tell the timeline about it, and give
  // elements the pointer capture calls they lack.
  Object.defineProperty(Element.prototype, 'clientWidth', {
    configurable: true,
    get(this: Element) {
      return this.classList.contains('scr') ? SCROLLER_WIDTH : 0;
    },
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: () => void) {}
      observe(): void {
        this.callback();
      }
      disconnect(): void {
        // Nothing to release.
      }
    },
  );
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  if (originalClientWidth) {
    Object.defineProperty(Element.prototype, 'clientWidth', originalClientWidth);
  }
});

/** Opens the sample project in the editor. */
async function openEditor(): Promise<void> {
  const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
  storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
  await storage.saveProject('p1', sampleProject());
  render(<EditorScreen projectId="p1" storage={storage} platform="windows" />);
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

/** The Video clips as source ranges. */
function segments(): { sourceStart: number; sourceEnd: number }[] {
  return current().segments.map(({ sourceStart, sourceEnd }) => ({ sourceStart, sourceEnd }));
}

/** The first overlay. */
function overlay() {
  return defined(current().overlays[0]);
}

/**
 * Presses on an element, moves the pointer by a distance along x in two steps, and releases.
 *
 * @param element - The element pressed.
 * @param dx - The distance, in CSS pixels.
 * @param release - Whether to release the pointer at the end; `true` by default.
 */
function drag(element: Element, dx: number, release = true): void {
  fireEvent.pointerDown(element, { pointerId: 1, clientX: 100, clientY: 20 });
  fireEvent.pointerMove(element, { pointerId: 1, clientX: 100 + dx / 2, clientY: 20 });
  fireEvent.pointerMove(element, { pointerId: 1, clientX: 100 + dx, clientY: 20 });
  if (release) {
    fireEvent.pointerUp(element, { pointerId: 1, clientX: 100 + dx, clientY: 20 });
  }
}

/**
 * Finds a clip button of the timeline by its row and label.
 *
 * @param name - For example `Video: Take 1`.
 * @returns The clip.
 */
function clip(name: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`^${name}, `) });
}

/** Selects a clip by tapping it. */
function select(name: string): void {
  fireEvent.click(clip(name));
}

/** The tool bar's buttons. */
const tool = (name: string): HTMLElement =>
  within(screen.getByRole('navigation', { name: 'Editing tools' })).getByRole('button', { name });

/** The top bar's Undo and Redo, as opposed to the toast's Undo. */
const topBar = (name: string): HTMLElement =>
  within(screen.getByRole('banner')).getByRole('button', { name });

describe('Timeline editing', () => {
  it('splits the selected clip at the playhead and offers Undo in the toast', async () => {
    await openEditor();
    expect(tool('Split')).toBeDisabled();
    select('Video: Take 1');
    act(() => {
      thePlayer().seek(1);
    });
    expect(tool('Split')).toBeEnabled();
    fireEvent.click(tool('Split'));
    expect(screen.getAllByRole('button', { name: /^Video: Take \d/ })).toHaveLength(3);
    for (const label of ['Take 1', 'Take 2', 'Take 3']) {
      expect(screen.getByRole('button', { name: new RegExp(`^Video: ${label}, `) })).toBeVisible();
    }
    const toast = screen.getByRole('status', { name: '' });
    expect(within(toast).getByText('Split at 0:01.0')).toBeInTheDocument();
    expect(topBar('Undo')).toBeEnabled();
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    expect(current().segments).toHaveLength(2);
  });

  it('reads the playhead at the moment of Split, also while it is playing', async () => {
    await openEditor();
    select('Video: Take 1');
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => {
      thePlayer().advance(2);
    });
    fireEvent.click(tool('Split'));
    expect(segments()).toEqual([
      { sourceStart: 2, sourceEnd: 4 },
      { sourceStart: 4, sourceEnd: 5 },
      { sourceStart: 8, sourceEnd: 10 },
    ]);
  });

  it('trims the end of a clip with its handle as one undo step', async () => {
    await openEditor();
    select('Video: Take 1');
    drag(screen.getByRole('button', { name: 'Trim end of Take 1' }), -60);
    expect(segments()).toEqual([
      { sourceStart: 2, sourceEnd: 4 },
      { sourceStart: 8, sourceEnd: 10 },
    ]);
    fireEvent.click(topBar('Undo'));
    expect(segments()).toEqual([
      { sourceStart: 2, sourceEnd: 5 },
      { sourceStart: 8, sourceEnd: 10 },
    ]);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('brings back items rippled away when the handle moves back in the same drag', async () => {
    await openEditor();
    select('Video: Take 1');
    const handle = screen.getByRole('button', { name: 'Trim end of Take 1' });
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 300, clientY: 20 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 180, clientY: 20 });
    expect(current().overlays).toHaveLength(0);
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 240, clientY: 20 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 240, clientY: 20 });
    expect(overlay()).toMatchObject({ start: 1, end: 2 });
    expect(segments()[0]).toEqual({ sourceStart: 2, sourceEnd: 4 });
    fireEvent.click(topBar('Undo'));
    expect(overlay()).toMatchObject({ start: 1, end: 3 });
  });

  it('trims the start of a later clip back past where the one before it ends', async () => {
    await openEditor();
    select('Video: Take 2');
    drag(screen.getByRole('button', { name: 'Trim start of Take 2' }), -240);
    expect(segments()).toEqual([
      { sourceStart: 2, sourceEnd: 5 },
      { sourceStart: 4, sourceEnd: 10 },
    ]);
  });

  it('leaves no undo step when a drag ends where it began, and ends on pointercancel', async () => {
    await openEditor();
    select('Video: Take 1');
    const handle = screen.getByRole('button', { name: 'Trim end of Take 1' });
    drag(handle, 60, false);
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 100, clientY: 20 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(topBar('Undo')).toBeDisabled();
    drag(handle, -60, false);
    fireEvent.pointerCancel(handle, { pointerId: 1 });
    // The gesture is closed: its change is one undo step.
    expect(topBar('Undo')).toBeEnabled();
  });

  it('shows no handles and disables Split and Delete while a gesture sheet is open', async () => {
    await openEditor();
    select('Video: Take 1');
    act(() => {
      thePlayer().seek(1);
    });
    expect(screen.getByRole('button', { name: 'Trim end of Take 1' })).toBeInTheDocument();
    fireEvent.click(tool('Reframe'));
    expect(screen.queryByRole('button', { name: /^Trim / })).not.toBeInTheDocument();
    expect(tool('Split')).toBeDisabled();
    expect(tool('Delete')).toBeDisabled();
    // Clips can still be selected.
    select('Video: Take 2');
    expect(clip('Video: Take 2')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(current().segments).toHaveLength(2);
  });

  it('deletes the selected clip with a toast, and not the only Video clip', async () => {
    await openEditor();
    expect(tool('Delete')).toBeDisabled();
    select('Video: Take 1');
    fireEvent.click(tool('Delete'));
    expect(current().segments).toHaveLength(1);
    expect(screen.getByText('Deleted Take 1')).toBeInTheDocument();
    expect(clip('Video: Take 1')).toHaveAttribute('aria-pressed', 'false');
    select('Video: Take 1');
    expect(tool('Delete')).toBeDisabled();
  });

  it('moves a selected overlay by its body and trims it by its handle', async () => {
    await openEditor();
    select('Overlay 1: Channel A clip');
    const body = clip('Overlay 1: Channel A clip');
    drag(body, 30);
    expect(overlay()).toMatchObject({ start: 1.5, end: 3.5 });
    // The click that follows a drag does not clear the selection.
    fireEvent.click(body);
    expect(body).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(topBar('Undo'));
    expect(overlay()).toMatchObject({ start: 1, end: 3 });
    drag(screen.getByRole('button', { name: 'Trim start of Channel A clip' }), 30);
    expect(overlay()).toMatchObject({ start: 1.5, sourceStart: 4.5 });
  });

  it('does not drag an unselected clip or a Video clip', async () => {
    await openEditor();
    drag(clip('Overlay 1: Channel A clip'), 30);
    expect(overlay()).toMatchObject({ start: 1, end: 3 });
    select('Video: Take 2');
    drag(clip('Video: Take 2'), 60);
    expect(segments()).toEqual([
      { sourceStart: 2, sourceEnd: 5 },
      { sourceStart: 8, sourceEnd: 10 },
    ]);
  });

  it('deletes a selected overlay', async () => {
    await openEditor();
    select('Overlay 1: Channel A clip');
    fireEvent.click(tool('Delete'));
    expect(current().overlays).toHaveLength(0);
    expect(screen.getByText('Deleted Channel A clip')).toBeInTheDocument();
  });

  it('selects on a tap without moving the playhead, clears on a second tap', async () => {
    await openEditor();
    select('Video: Take 1');
    expect(clip('Video: Take 1')).toHaveAttribute('aria-pressed', 'true');
    expect(thePlayer().seek).not.toHaveBeenCalled();
    select('Video: Take 1');
    expect(clip('Video: Take 1')).toHaveAttribute('aria-pressed', 'false');
  });

  it('clears the selection and seeks when an empty part of a row is tapped', async () => {
    await openEditor();
    select('Video: Take 1');
    const lane = screen.getByRole('group', { name: 'Overlay 1' });
    fireEvent.click(lane, { clientX: 240 });
    expect(thePlayer().seek).toHaveBeenLastCalledWith(4);
    expect(clip('Video: Take 1')).toHaveAttribute('aria-pressed', 'false');
  });

  it('scrubs by dragging on the ruler, pausing first', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    const ruler = defined(document.querySelector('.ruler'));
    drag(ruler, 120);
    // The press is at x = 100; the content starts at 0, so 120 px on is 220 px, 3.67 s.
    expect(thePlayer().pause).toHaveBeenCalled();
    expect(thePlayer().seek.mock.calls.at(-1)?.[0]).toBeCloseTo(220 / 60);
  });

  it('seeks to 2 s when a drag on the ruler goes from x = 0 to x = 120', async () => {
    await openEditor();
    const ruler = defined(document.querySelector('.ruler'));
    fireEvent.pointerDown(ruler, { pointerId: 1, clientX: 0, clientY: 10 });
    fireEvent.pointerMove(ruler, { pointerId: 1, clientX: 120, clientY: 10 });
    fireEvent.pointerUp(ruler, { pointerId: 1, clientX: 120, clientY: 10 });
    expect(thePlayer().seek).toHaveBeenLastCalledWith(2);
  });

  it('keeps a scrub inside the timeline', async () => {
    await openEditor();
    const ruler = defined(document.querySelector('.ruler'));
    fireEvent.pointerDown(ruler, { pointerId: 1, clientX: 0, clientY: 10 });
    fireEvent.pointerMove(ruler, { pointerId: 1, clientX: 9000, clientY: 10 });
    expect(thePlayer().seek).toHaveBeenLastCalledWith(5);
    fireEvent.pointerMove(ruler, { pointerId: 1, clientX: -500, clientY: 10 });
    expect(thePlayer().seek).toHaveBeenLastCalledWith(0);
    fireEvent.pointerUp(ruler, { pointerId: 1 });
  });
});

describe('Keyboard shortcuts', () => {
  it('deletes the selected clip with Delete, but not from a text field', async () => {
    await openEditor();
    select('Video: Take 1');
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    fireEvent.keyDown(field, { key: 'Delete' });
    expect(current().segments).toHaveLength(2);
    field.remove();
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(current().segments).toHaveLength(1);
  });

  it('undoes with Ctrl+Z and redoes with Ctrl+Shift+Z', async () => {
    await openEditor();
    select('Video: Take 1');
    fireEvent.click(tool('Delete'));
    expect(current().segments).toHaveLength(1);
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(current().segments).toHaveLength(2);
    fireEvent.keyDown(window, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(current().segments).toHaveLength(1);
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(current().segments).toHaveLength(2);
  });

  it('plays and pauses with Space, and closes a sheet with Escape', async () => {
    await openEditor();
    fireEvent.keyDown(window, { key: ' ' });
    expect(thePlayer().play).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: ' ' });
    expect(thePlayer().pause).toHaveBeenCalledTimes(1);
    fireEvent.click(tool('Reframe'));
    expect(tool('Reframe')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(tool('Reframe')).toHaveAttribute('aria-pressed', 'false');
  });
});
