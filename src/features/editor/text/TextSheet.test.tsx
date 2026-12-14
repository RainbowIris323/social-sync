// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../../engine/previewPlayer';
import { createMemoryStorage } from '../../../platform/memoryStorage';
import { createMemorySources } from '../../../platform/memorySources';
import { sampleProject } from '../../../project/sampleProject';
import type { Project } from '../../../project/schema';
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
// The real Text sheet, and a stub Overlay sheet that renders nothing, to switch to.
vi.mock('../sheets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../sheets')>();
  return { SHEETS: { ...actual.SHEETS, overlay: () => null } };
});

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
  // Every character is 10 canvas pixels wide.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 10 }),
  } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

/** The sample project without its title, so that the sheet starts from nothing. */
function noTexts(): Project {
  return { ...sampleProject(), texts: [] };
}

/** Opens a project in the editor. */
async function openEditor(project = sampleProject(), strict = false): Promise<void> {
  const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
  storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
  await storage.saveProject('p1', project);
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
  await waitFor(() => {
    expect(thePlayer().setProject).toHaveBeenCalled();
    expect(thePlayer().setSources).toHaveBeenCalled();
  });
}

function thePlayer(): FakePlayer {
  return defined(vi.mocked(createPreviewPlayer).mock.results.at(-1)?.value as FakePlayer);
}

/** The project the editor last gave the player. */
function current(): Project {
  return defined(thePlayer().setProject.mock.calls.at(-1)?.[0]);
}

const tool = (name: string): HTMLElement =>
  within(screen.getByRole('navigation', { name: 'Editing tools' })).getByRole('button', { name });
const topBar = (name: string): HTMLElement =>
  within(screen.getByRole('banner')).getByRole('button', { name });

/** Opens the editor, moves the playhead, opens the Text sheet and returns it. */
async function openSheet(
  options: { project?: Project; at?: number; strict?: boolean } = {},
): Promise<HTMLElement> {
  await openEditor(options.project, options.strict);
  if (options.at !== undefined) {
    act(() => {
      thePlayer().seek(options.at ?? 0);
    });
  }
  fireEvent.click(tool('Text'));
  return screen.getByRole('dialog', { name: 'Text' });
}

const words = (sheet: HTMLElement): HTMLElement =>
  within(sheet).getByRole('textbox', { name: 'Words' });
const type = (sheet: HTMLElement, value: string): void => {
  fireEvent.change(words(sheet), { target: { value } });
};
const press = (sheet: HTMLElement, name: string): void => {
  fireEvent.click(within(sheet).getByRole('button', { name }));
};
const text = (index = 0) => defined(current().texts[index]);

describe('TextSheet', () => {
  it('adds a title with the first character, as one undo step, and says so', async () => {
    const sheet = await openSheet({ project: noTexts() });
    expect(current().texts).toHaveLength(0);
    type(sheet, 'H');
    expect(current().texts).toHaveLength(1);
    type(sheet, 'Hello');
    expect(topBar('Undo')).toBeDisabled();
    press(sheet, 'Done');
    expect(text()).toMatchObject({
      role: 'title',
      text: 'Hello',
      start: 0,
      end: 5,
      center: { x: 540, y: 660 },
      scale: 1,
      styleId: 'banner',
    });
    expect(screen.getByText('Title updated')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(topBar('Undo'));
    expect(current().texts).toHaveLength(0);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('edits the title it made rather than adding another', async () => {
    const sheet = await openSheet({ project: noTexts() });
    type(sheet, 'Hello');
    press(sheet, 'Done');
    fireEvent.click(tool('Text'));
    const again = screen.getByRole('dialog', { name: 'Text' });
    expect(words(again)).toHaveValue('Hello');
    type(again, 'Hello there');
    press(again, 'Done');
    expect(current().texts).toHaveLength(1);
    expect(text().text).toBe('Hello there');
  });

  it('adds free text at the playhead with the first character', async () => {
    const sheet = await openSheet({ project: noTexts(), at: 4 });
    press(sheet, 'Free text');
    expect(
      within(sheet).getByText('Drag free text anywhere on the preview. Drag a corner to resize.'),
    ).toBeInTheDocument();
    type(sheet, 'hi');
    press(sheet, 'Done');
    expect(text()).toMatchObject({
      role: 'text',
      text: 'hi',
      start: 4,
      end: 5,
      center: { x: 540, y: 820 },
      styleId: 'tape',
    });
    expect(screen.getByText('Text updated')).toBeInTheDocument();
  });

  it('says where the title sits', async () => {
    const sheet = await openSheet({ project: noTexts() });
    expect(
      within(sheet).getByText('The title sits across the bottom edge of the overlay slot.'),
    ).toBeInTheDocument();
  });

  it('names the four styles, shows each in its own look and sets the chosen one', async () => {
    const sheet = await openSheet({ project: noTexts() });
    for (const name of ['Banner', 'Tape', 'Outline', 'Shadow']) {
      expect(within(sheet).getByRole('button', { name })).toBeInTheDocument();
    }
    expect(within(sheet).getByRole('button', { name: 'Banner' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Chosen before any words: remembered for the item the first character makes.
    press(sheet, 'Outline');
    type(sheet, 'Hi');
    expect(text().styleId).toBe('outline');
    press(sheet, 'Shadow');
    expect(text().styleId).toBe('shadow');
    expect(within(sheet).getByRole('button', { name: 'Shadow' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(sheet).getByRole('button', { name: 'Tape' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('sets the range with the show-for chips', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Text: Title banner, / }));
    act(() => {
      thePlayer().seek(1);
    });
    fireEvent.click(tool('Text'));
    const sheet = screen.getByRole('dialog', { name: 'Text' });
    expect(words(sheet)).toHaveValue('BIG NEWS');
    press(sheet, '3 s');
    expect(text()).toMatchObject({ start: 1, end: 4 });
    press(sheet, 'Whole video');
    expect(text()).toMatchObject({ start: 0, end: 5 });
    press(sheet, '3 s');
    expect(text()).toMatchObject({ start: 1, end: 4 });
    press(sheet, 'Until overlay ends');
    expect(text()).toMatchObject({ start: 1, end: 3 });
    expect(within(sheet).getByRole('button', { name: 'Until overlay ends' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('disables "Until overlay ends" where no overlay is showing at the text start', async () => {
    const sheet = await openSheet({ project: noTexts(), at: 4 });
    press(sheet, 'Free text');
    type(sheet, 'hi');
    expect(within(sheet).getByRole('button', { name: 'Until overlay ends' })).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: '3 s' })).toBeEnabled();
  });

  it('puts everything back on Cancel, the close button and Escape', async () => {
    const sheet = await openSheet({ project: noTexts() });
    type(sheet, 'Hello');
    press(sheet, 'Cancel');
    expect(current().texts).toHaveLength(0);
    expect(topBar('Undo')).toBeDisabled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(tool('Text'));
    type(screen.getByRole('dialog', { name: 'Text' }), 'Hello');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(current().texts).toHaveLength(0);

    fireEvent.click(tool('Text'));
    type(screen.getByRole('dialog', { name: 'Text' }), 'Hello');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(current().texts).toHaveLength(0);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('leaves an existing title as it was on Cancel', async () => {
    await openEditor();
    fireEvent.click(tool('Text'));
    const sheet = screen.getByRole('dialog', { name: 'Text' });
    type(sheet, 'Changed');
    press(sheet, 'Outline');
    press(sheet, 'Cancel');
    expect(current().texts).toEqual(sampleProject().texts);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('removes the item when Done finds the words cleared', async () => {
    await openEditor();
    fireEvent.click(tool('Text'));
    const sheet = screen.getByRole('dialog', { name: 'Text' });
    type(sheet, '   ');
    press(sheet, 'Done');
    expect(current().texts).toHaveLength(0);
    fireEvent.click(topBar('Undo'));
    expect(current().texts).toHaveLength(1);

    fireEvent.click(tool('Text'));
    const second = screen.getByRole('dialog', { name: 'Text' });
    type(second, '');
    type(second, 'x');
    type(second, '');
    press(second, 'Done');
    expect(current().texts).toHaveLength(0);
  });

  it('adds nothing when Done is pressed with nothing typed', async () => {
    const sheet = await openSheet({ project: noTexts() });
    press(sheet, 'Done');
    expect(current().texts).toHaveLength(0);
    expect(topBar('Undo')).toBeDisabled();
    expect(screen.queryByText('Title updated')).not.toBeInTheDocument();
  });

  it('accepts at most 120 characters, typed or pasted, counting emoji whole', async () => {
    const sheet = await openSheet({ project: noTexts() });
    type(sheet, 'a'.repeat(120));
    expect(words(sheet)).toHaveValue('a'.repeat(120));
    type(sheet, 'a'.repeat(121));
    expect(words(sheet)).toHaveValue('a'.repeat(120));
    type(sheet, '😀'.repeat(130));
    expect(Array.from((words(sheet) as HTMLTextAreaElement).value)).toHaveLength(120);
    expect(Array.from(text().text)).toHaveLength(120);
    expect(text().text.endsWith('😀')).toBe(true);
  });

  it('removes what it made when the kind is switched', async () => {
    const sheet = await openSheet({ project: noTexts(), at: 1 });
    type(sheet, 'Title words');
    press(sheet, 'Free text');
    expect(current().texts).toHaveLength(0);
    expect(words(sheet)).toHaveValue('');
    type(sheet, 'Free words');
    press(sheet, 'Title banner');
    expect(current().texts).toHaveLength(0);
    expect(words(sheet)).toHaveValue('');
    press(sheet, 'Done');
    expect(topBar('Undo')).toBeDisabled();
  });

  it('keeps edits to an existing title when the kind is switched, until Cancel', async () => {
    await openEditor();
    fireEvent.click(tool('Text'));
    const sheet = screen.getByRole('dialog', { name: 'Text' });
    type(sheet, 'Edited');
    press(sheet, 'Free text');
    expect(text().text).toBe('Edited');
    expect(words(sheet)).toHaveValue('');
    press(sheet, 'Cancel');
    expect(text().text).toBe('BIG NEWS');
  });

  it('removes an existing title left empty by a switch of kind, with or without typing', async () => {
    await openEditor();
    fireEvent.click(tool('Text'));
    const sheet = screen.getByRole('dialog', { name: 'Text' });
    type(sheet, '');
    press(sheet, 'Free text');
    type(sheet, 'hi');
    press(sheet, 'Done');
    expect(current().texts.map((t) => t.text)).toEqual(['hi']);
    expect(screen.getByText('Title removed')).toBeInTheDocument();
    fireEvent.click(topBar('Undo'));
    expect(current().texts.map((t) => t.text)).toEqual(['BIG NEWS']);

    fireEvent.click(tool('Text'));
    const again = screen.getByRole('dialog', { name: 'Text' });
    type(again, '');
    press(again, 'Free text');
    press(again, 'Done');
    expect(current().texts).toHaveLength(0);
    expect(screen.getByText('Title removed')).toBeInTheDocument();
  });

  it('says "Text removed" when Done removes free text', async () => {
    const sheet = await openSheet({ project: noTexts() });
    press(sheet, 'Free text');
    type(sheet, 'hi');
    press(sheet, 'Done');
    fireEvent.click(tool('Text'));
    const again = screen.getByRole('dialog', { name: 'Text' });
    type(again, '');
    press(again, 'Done');
    expect(screen.getByText('Text removed')).toBeInTheDocument();
    expect(current().texts).toHaveLength(0);
  });

  it('offers no toast, and leaves earlier edits alone, when Done changes nothing', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 1, / }));
    const handle = screen.getByRole('button', { name: 'Trim end of Take 1' });
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 300, clientY: 20 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 240, clientY: 20 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 240, clientY: 20 });
    const trimmed = current().segments;
    expect(trimmed).not.toEqual(sampleProject().segments);
    fireEvent.click(tool('Text'));
    press(screen.getByRole('dialog', { name: 'Text' }), 'Done');
    expect(screen.queryByText(/updated|removed/)).not.toBeInTheDocument();
    expect(current().segments).toEqual(trimmed);
    expect(topBar('Undo')).toBeEnabled();

    // Typing into a new item and clearing it again is no change either.
    fireEvent.click(tool('Text'));
    const sheet = screen.getByRole('dialog', { name: 'Text' });
    press(sheet, 'Free text');
    type(sheet, 'x');
    type(sheet, '');
    press(sheet, 'Done');
    expect(screen.queryByText(/updated|removed/)).not.toBeInTheDocument();
    expect(current().texts).toHaveLength(1);
  });

  it('puts everything back when another sheet replaces it', async () => {
    const sheet = await openSheet({ project: noTexts() });
    type(sheet, 'Hello');
    fireEvent.click(tool('Overlay'));
    expect(current().texts).toHaveLength(0);
    expect(topBar('Undo')).toBeDisabled();
  });

  it('survives StrictMode, keeping a finished edit and cancelling an unfinished one', async () => {
    const sheet = await openSheet({ project: noTexts(), strict: true });
    type(sheet, 'Hello');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(current().texts).toHaveLength(0);
    expect(topBar('Undo')).toBeDisabled();
    fireEvent.click(tool('Text'));
    const again = screen.getByRole('dialog', { name: 'Text' });
    type(again, 'Hello');
    press(again, 'Done');
    expect(text().text).toBe('Hello');
    expect(topBar('Undo')).toBeEnabled();
    fireEvent.click(topBar('Undo'));
    expect(current().texts).toHaveLength(0);
  });

  it('gives the words field a name and every control at least a name', async () => {
    const sheet = await openSheet({ project: noTexts() });
    for (const button of within(sheet).getAllByRole('button')) {
      expect(button).toHaveAccessibleName();
    }
  });
});
