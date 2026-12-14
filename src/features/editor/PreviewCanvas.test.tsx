// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { createMemorySources } from '../../platform/memorySources';
import { ABOVE_HEAD_SLOT } from '../../project/layout';
import { sampleProject } from '../../project/sampleProject';
import { defined } from '../../project/testHelpers';
import { useEditorContext } from './EditorContext';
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
// A stub Reframe sheet that holds a gesture open while it shows, as the real one does.
vi.mock('./sheets', () => ({
  SHEETS: {
    reframe: function StubSheet() {
      const { dispatch } = useEditorContext();
      useEffect(() => {
        dispatch({ type: 'gestureStart' });
      }, [dispatch]);
      return null;
    },
  },
}));

/** The preview's width on screen, as the stubbed canvas reports it. */
let previewWidth = 360;
/** What the stubbed resize observers were told to watch, to call after a resize. */
const observers: (() => void)[] = [];

beforeEach(() => {
  previewWidth = 360;
  observers.length = 0;
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
  // jsdom has no layout: the canvas is 360 px wide at the window's origin.
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => previewWidth,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ left: 0, top: 0, width: previewWidth, height: (previewWidth * 16) / 9 }) as DOMRect,
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: () => void) {}
      observe(): void {
        observers.push(this.callback);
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
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'clientWidth');
});

/** Opens the sample project in the editor. */
async function openEditor(project = sampleProject()): Promise<void> {
  const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
  storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
  await storage.saveProject('p1', project);
  render(
    <EditorScreen
      projectId="p1"
      storage={storage}
      sources={createMemorySources()}
      platform="windows"
    />,
  );
  await screen.findByRole('group', { name: 'Timeline' });
}

/** The player the editor made. */
function thePlayer(): FakePlayer {
  return defined(vi.mocked(createPreviewPlayer).mock.results.at(-1)?.value as FakePlayer);
}

/** An overlay's frame in the project the player last got; the first overlay's by default. */
function frame(id = 'o1') {
  const overlays = defined(thePlayer().setProject.mock.calls.at(-1)?.[0]).overlays;
  return defined(overlays.find((o) => o.id === id)).frame;
}

/** The layer that takes taps on the preview. */
function layer(): Element {
  return defined(document.querySelector('.canvas-tap'));
}

/**
 * Taps a canvas point, as a click at the matching place on screen.
 *
 * @param x - The canvas x.
 * @param y - The canvas y.
 */
function tap(x: number, y: number): void {
  const scale = 1080 / previewWidth;
  fireEvent.click(layer(), { clientX: x / scale, clientY: y / scale });
}

/** Presses, moves in two steps, and then releases, cancels or stays down. */
function drag(
  element: Element,
  dx: number,
  dy: number,
  end: 'up' | 'cancel' | 'none' = 'up',
): void {
  fireEvent.pointerDown(element, { pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(element, { pointerId: 1, clientX: 100 + dx / 2, clientY: 100 + dy / 2 });
  fireEvent.pointerMove(element, { pointerId: 1, clientX: 100 + dx, clientY: 100 + dy });
  if (end === 'up') {
    fireEvent.pointerUp(element, { pointerId: 1, clientX: 100 + dx, clientY: 100 + dy });
  } else if (end === 'cancel') {
    fireEvent.pointerCancel(element, { pointerId: 1 });
  }
}

/** The top bar's Undo. */
const undo = (): HTMLElement =>
  within(screen.getByRole('banner')).getByRole('button', { name: 'Undo' });

/** Opens the editor at time 2 with o1 selected by tapping it. */
async function withSelection(): Promise<void> {
  await openEditor();
  act(() => {
    thePlayer().seek(2);
  });
  tap(540, 300);
}

const move = (): HTMLElement => screen.getByRole('button', { name: 'Move selection' });

describe('Preview selection', () => {
  it('selects the overlay under a tap and clears the selection on nothing', async () => {
    await openEditor();
    act(() => {
      thePlayer().seek(2);
    });
    expect(screen.queryByRole('group', { name: 'Selection' })).not.toBeInTheDocument();
    tap(540, 300);
    expect(screen.getByRole('group', { name: 'Selection' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Overlay 1: Channel A clip, / })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    tap(540, 1500);
    expect(screen.queryByRole('group', { name: 'Selection' })).not.toBeInTheDocument();
  });

  it('hit tests at the playhead as it is when tapped, also while it plays', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => {
      thePlayer().advance(2);
    });
    tap(540, 300);
    expect(screen.getByRole('group', { name: 'Selection' })).toBeInTheDocument();
  });

  it('moves the frame by the drag, from where it began, as one undo step', async () => {
    await withSelection();
    drag(move(), 10, 10);
    expect(frame()).toEqual({ x: 90, y: 150, width: 960, height: 540 });
    expect(undo()).toBeEnabled();
    fireEvent.click(undo());
    expect(frame()).toEqual(ABOVE_HEAD_SLOT);
    expect(undo()).toBeDisabled();
  });

  it('resizes from the se corner', async () => {
    await withSelection();
    drag(screen.getByRole('button', { name: 'Resize selection, bottom right' }), -160, 0);
    expect(frame()).toEqual({ x: 60, y: 120, width: 480, height: 270 });
    fireEvent.click(undo());
    expect(frame()).toEqual(ABOVE_HEAD_SLOT);
  });

  it('applies each move to the frame as it was when the drag began', async () => {
    await withSelection();
    fireEvent.pointerDown(move(), { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(move(), { pointerId: 1, clientX: 140, clientY: 100 });
    fireEvent.pointerMove(move(), { pointerId: 1, clientX: 110, clientY: 100 });
    expect(frame().x).toBe(90);
    fireEvent.pointerUp(move(), { pointerId: 1, clientX: 110, clientY: 100 });
  });

  it('shows no box where the selected overlay is not active, and again when it is', async () => {
    await withSelection();
    act(() => {
      thePlayer().seek(4);
    });
    expect(screen.queryByRole('group', { name: 'Selection' })).not.toBeInTheDocument();
    act(() => {
      thePlayer().seek(2);
    });
    expect(screen.getByRole('group', { name: 'Selection' })).toBeInTheDocument();
  });

  it('follows the playhead during playback', async () => {
    await withSelection();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => {
      thePlayer().advance(3.5);
    });
    expect(screen.queryByRole('group', { name: 'Selection' })).not.toBeInTheDocument();
  });

  it('changes nothing for a tap on the box body, and adds no undo step', async () => {
    await withSelection();
    drag(move(), 2, 1);
    fireEvent.click(move(), { clientX: 180, clientY: 100 });
    expect(frame()).toEqual(ABOVE_HEAD_SLOT);
    expect(undo()).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Selection' })).toBeInTheDocument();
  });

  it('puts the frame back when the system cancels the drag', async () => {
    await withSelection();
    drag(move(), 40, 40, 'cancel');
    expect(frame()).toEqual(ABOVE_HEAD_SLOT);
    expect(undo()).toBeDisabled();
  });

  it('puts the frame back when the box goes away mid-drag', async () => {
    await withSelection();
    drag(move(), 40, 40, 'none');
    act(() => {
      thePlayer().seek(4);
    });
    expect(frame()).toEqual(ABOVE_HEAD_SLOT);
    expect(undo()).toBeDisabled();
  });

  it('ignores Delete and Backspace mid-drag, and heeds them after', async () => {
    await withSelection();
    drag(move(), 40, 40, 'none');
    fireEvent.keyDown(window, { key: 'Delete' });
    fireEvent.keyDown(window, { key: 'Backspace' });
    expect(thePlayer().setProject.mock.calls.at(-1)?.[0].overlays).toHaveLength(1);
    fireEvent.pointerUp(move(), { pointerId: 1, clientX: 140, clientY: 140 });
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(thePlayer().setProject.mock.calls.at(-1)?.[0].overlays).toHaveLength(0);
  });

  it('clears the drag flag when the editor goes away mid-drag', async () => {
    await withSelection();
    drag(move(), 40, 40, 'none');
    cleanup();
    const { isTimelineDragging } = await import('./dragState');
    expect(isTimelineDragging()).toBe(false);
  });

  it('follows a resize of the window', async () => {
    await withSelection();
    expect(screen.getByRole('group', { name: 'Selection' })).toHaveStyle({
      left: '20px',
      width: '320px',
    });
    previewWidth = 180;
    act(() => {
      observers.forEach((callback) => {
        callback();
      });
    });
    expect(screen.getByRole('group', { name: 'Selection' })).toHaveStyle({
      left: '10px',
      width: '160px',
    });
    // A drag now counts 6 canvas pixels per CSS pixel.
    drag(move(), 10, 0);
    expect(frame().x).toBe(120);
  });

  describe('with a sheet that holds a gesture open', () => {
    it('does not change the selection on a tap', async () => {
      await withSelection();
      fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
      tap(540, 1500);
      expect(screen.getByRole('group', { name: 'Selection' })).toBeInTheDocument();
    });

    it('moves the frame inside the sheet gesture, adding no step of its own', async () => {
      await withSelection();
      fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
      drag(move(), 10, 10);
      expect(frame()).toEqual({ x: 90, y: 150, width: 960, height: 540 });
      // The gesture is still the sheet's: nothing can be undone until it closes.
      expect(undo()).toBeDisabled();
    });

    it('puts the frame back by one edit when the drag is cancelled, leaving the gesture open', async () => {
      await withSelection();
      fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
      drag(move(), 40, 40, 'cancel');
      expect(frame()).toEqual(ABOVE_HEAD_SLOT);
      // Still open: a further move is not a separate step either.
      drag(move(), 10, 10);
      expect(frame().x).toBe(90);
      expect(undo()).toBeDisabled();
    });
  });

  it('keeps the selection when a handle is clicked outside the frame', async () => {
    await withSelection();
    drag(screen.getByRole('button', { name: 'Resize selection, bottom right' }), -160, 0);
    // The handle reaches outside the frame; a click there is not a tap on the preview behind it.
    const handle = screen.getByRole('button', { name: 'Resize selection, bottom right' });
    fireEvent.click(handle, { clientX: 100, clientY: 400 });
    expect(screen.getByRole('group', { name: 'Selection' })).toBeInTheDocument();
  });

  it('draws the box outside the canvas element that clips', async () => {
    await withSelection();
    const box = screen.getByRole('group', { name: 'Selection' });
    expect(box.closest('.canvas')).toBeNull();
    expect(box.closest('.cvwrap')).not.toBeNull();
  });

  it('cancels a drag when another overlay is selected, and does not carry it over', async () => {
    const project = sampleProject();
    const o1 = defined(project.overlays[0]);
    project.overlays.push({
      ...o1,
      id: 'o2',
      layer: 1,
      credit: 'Channel B',
      frame: { x: 540, y: 1000, width: 480, height: 270 },
    });
    await openEditor(project);
    act(() => {
      thePlayer().seek(2);
    });
    fireEvent.click(screen.getByRole('button', { name: /^Overlay 1: Channel A clip, / }));
    fireEvent.pointerDown(move(), { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(move(), { pointerId: 1, clientX: 110, clientY: 100 });
    expect(frame('o1').x).toBe(90);
    fireEvent.click(screen.getByRole('button', { name: /^Overlay 2: Channel B clip, / }));
    expect(frame('o1')).toEqual(ABOVE_HEAD_SLOT);
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 200, clientY: 100 });
    expect(frame('o1')).toEqual(ABOVE_HEAD_SLOT);
    expect(frame('o2')).toEqual({ x: 540, y: 1000, width: 480, height: 270 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 200, clientY: 100 });
    expect(undo()).toBeDisabled();
  });

  it('follows only the first pointer while two are down, as one undo step', async () => {
    await withSelection();
    fireEvent.pointerDown(move(), { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 110, clientY: 100 });
    expect(frame().x).toBe(90);
    const corner = screen.getByRole('button', { name: 'Resize selection, bottom right' });
    fireEvent.pointerDown(corner, { pointerId: 2, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 200, clientY: 300 });
    fireEvent.pointerUp(window, { pointerId: 2, clientX: 200, clientY: 300 });
    expect(frame()).toEqual({ x: 90, y: 120, width: 960, height: 540 });
    // The drag flag is still set: Delete is ignored while the first finger is down.
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(thePlayer().setProject.mock.calls.at(-1)?.[0].overlays).toHaveLength(1);
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 120, clientY: 100 });
    expect(frame().x).toBe(120);
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 120, clientY: 100 });
    fireEvent.click(undo());
    expect(frame()).toEqual(ABOVE_HEAD_SLOT);
    expect(undo()).toBeDisabled();
  });

  describe('free text', () => {
    /** The sample project with free text 'hello' from 0 to 5 s, and 10 canvas pixels a character. */
    async function openWithText(): Promise<void> {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        save: vi.fn(),
        restore: vi.fn(),
        measureText: (line: string) => ({ width: line.length * 10 }),
      } as unknown as CanvasRenderingContext2D);
      const project = sampleProject();
      project.texts.push({
        id: 't2',
        role: 'text',
        text: 'hello',
        start: 0,
        end: 5,
        center: { x: 540, y: 820 },
        scale: 1,
        styleId: 'tape',
      });
      await openEditor(project);
    }

    /** The free text in the project the player last got. */
    function item() {
      const texts = defined(thePlayer().setProject.mock.calls.at(-1)?.[0]).texts;
      return defined(texts.find((t) => t.id === 't2'));
    }

    /** The box is 104 by 88.34 canvas pixels, centred on the text. */
    const BOX_WIDTH = 104;

    it('selects free text under a tap, and the title selects nothing', async () => {
      await openWithText();
      tap(540, 660);
      expect(screen.queryByRole('group', { name: 'Selection' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Text: Title banner, / })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      tap(540, 820);
      expect(screen.getByRole('group', { name: 'Selection' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Text: hello, / })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      // The box is where the text is: 104 canvas pixels wide at 3 canvas pixels per CSS pixel.
      expect(screen.getByRole('group', { name: 'Selection' })).toHaveStyle({
        left: `${String((540 - BOX_WIDTH / 2) / 3)}px`,
        width: `${String(BOX_WIDTH / 3)}px`,
      });
      tap(540, 1500);
      expect(screen.queryByRole('group', { name: 'Selection' })).not.toBeInTheDocument();
    });

    it('moves the centre by the drag, as one undo step', async () => {
      await openWithText();
      tap(540, 820);
      drag(move(), 10, 10);
      expect(item().center).toEqual({ x: 570, y: 850 });
      fireEvent.click(undo());
      expect(item().center).toEqual({ x: 540, y: 820 });
      expect(undo()).toBeDisabled();
    });

    it('keeps the centre inside the canvas', async () => {
      await openWithText();
      tap(540, 820);
      drag(move(), 900, -900);
      expect(item().center).toEqual({ x: 1080, y: 0 });
    });

    it('scales about the centre from a corner, by the outward distance', async () => {
      await openWithText();
      tap(540, 820);
      const corner = screen.getByRole('button', { name: 'Resize selection, bottom right' });
      drag(corner, BOX_WIDTH / 8 / 3, 0);
      expect(item().scale).toBeCloseTo(1.25, 9);
      expect(item().center).toEqual({ x: 540, y: 820 });
      fireEvent.click(undo());
      expect(item().scale).toBe(1);
      // From the left, outward is leftward; and the scale stays between 0.5 and 3.
      drag(
        screen.getByRole('button', { name: 'Resize selection, top left' }),
        -BOX_WIDTH / 8 / 3,
        0,
      );
      expect(item().scale).toBeCloseTo(1.25, 9);
      fireEvent.click(undo());
      drag(screen.getByRole('button', { name: 'Resize selection, bottom right' }), 500, 0);
      expect(item().scale).toBe(3);
      fireEvent.click(undo());
      drag(screen.getByRole('button', { name: 'Resize selection, bottom right' }), -500, 0);
      expect(item().scale).toBe(0.5);
    });

    it('changes nothing for a tap on the box, and puts a cancelled drag back', async () => {
      await openWithText();
      tap(540, 820);
      drag(move(), 2, 1);
      expect(item().center).toEqual({ x: 540, y: 820 });
      expect(undo()).toBeDisabled();
      drag(move(), 40, 40, 'cancel');
      expect(item().center).toEqual({ x: 540, y: 820 });
      expect(undo()).toBeDisabled();
    });

    it('shows the box only while the text is showing, and sets the drag flag during a drag', async () => {
      await openWithText();
      tap(540, 820);
      drag(move(), 40, 40, 'none');
      const { isTimelineDragging } = await import('./dragState');
      expect(isTimelineDragging()).toBe(true);
      fireEvent.pointerUp(move(), { pointerId: 1, clientX: 140, clientY: 140 });
      expect(isTimelineDragging()).toBe(false);
      act(() => {
        thePlayer().seek(5);
      });
      expect(screen.queryByRole('group', { name: 'Selection' })).not.toBeInTheDocument();
    });

    it('puts the text back by one edit when a drag inside a sheet gesture is cancelled', async () => {
      await openWithText();
      tap(540, 820);
      fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
      drag(move(), 10, 10);
      expect(item().center).toEqual({ x: 570, y: 850 });
      expect(undo()).toBeDisabled();
      drag(move(), 40, 40, 'cancel');
      expect(item().center).toEqual({ x: 570, y: 850 });
    });
  });
});
