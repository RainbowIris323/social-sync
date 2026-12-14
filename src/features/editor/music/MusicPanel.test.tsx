// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../../engine/previewPlayer';
import { createMemoryStorage } from '../../../platform/memoryStorage';
import { createMemorySources } from '../../../platform/memorySources';
import { sampleProject, sampleProjectWithMusic } from '../../../project/sampleProject';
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

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Opens a project in the editor. */
async function openEditor(project: Project = sampleProjectWithMusic()): Promise<void> {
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

/** The project the editor last gave the player. */
function current() {
  return defined(thePlayer().setProject.mock.calls.at(-1)?.[0]);
}

/** Selects the music clip and opens the clip panel from the transport. */
async function openPanel(project?: Project): Promise<HTMLElement> {
  await openEditor(project);
  fireEvent.click(screen.getByRole('button', { name: /^Music: Artist - Song, / }));
  fireEvent.click(screen.getByRole('button', { name: /^Clip details/ }));
  return screen.getByRole('dialog', { name: 'Selected clip' });
}

/** The top bar's Undo, as opposed to the toast's. */
const undo = (): HTMLElement =>
  within(screen.getByRole('banner')).getByRole('button', { name: 'Undo' });

describe('the Music row', () => {
  it('is absent without music and present with it', async () => {
    await openEditor(sampleProject());
    expect(screen.queryByRole('group', { name: 'Music' })).not.toBeInTheDocument();
    cleanup();
    await openEditor();
    expect(screen.getByRole('group', { name: 'Music' })).toBeInTheDocument();
  });

  it('names a clip by its credit, then by the file when the credit is blank', async () => {
    await openEditor();
    expect(
      screen.getByRole('button', { name: 'Music: Artist - Song, 0:01.0 to 0:04.0' }),
    ).toBeInTheDocument();
    cleanup();
    const project = sampleProjectWithMusic();
    const item = defined(project.music[0]);
    await openEditor({ ...project, music: [{ ...item, credit: ' \nsecond line' }] });
    expect(
      screen.getByRole('button', { name: 'Music: song.mp3, 0:01.0 to 0:04.0' }),
    ).toBeInTheDocument();
  });

  it('uses the first line of a longer credit', async () => {
    const project = sampleProjectWithMusic();
    const item = defined(project.music[0]);
    await openEditor({ ...project, music: [{ ...item, credit: 'Artist - Song\nMore text' }] });
    expect(screen.getByRole('button', { name: /^Music: Artist - Song, / })).toBeInTheDocument();
  });
});

describe('MusicPanel', () => {
  it('shows the file, its length and the credit', async () => {
    const panel = await openPanel();
    expect(within(panel).getByText('Music')).toBeInTheDocument();
    expect(within(panel).getByText('song.mp3')).toBeInTheDocument();
    expect(within(panel).getByText('0:30.0')).toBeInTheDocument();
    expect(
      within(panel).getByRole('textbox', { name: 'Credit, added to your description' }),
    ).toHaveValue('Artist - Song');
    expect(
      within(panel).getByText(
        "For NCS music, press Copy credit on the track's page and paste it here.",
      ),
    ).toBeInTheDocument();
  });

  it('commits a typed credit as one undo step on blur', async () => {
    const panel = await openPanel();
    const field = within(panel).getByRole('textbox', { name: 'Credit, added to your description' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'Artist - Song B' } });
    fireEvent.change(field, { target: { value: 'Artist - Song By' } });
    expect(defined(current().music[0]).credit).toBe('Artist - Song');
    fireEvent.blur(field);
    expect(defined(current().music[0]).credit).toBe('Artist - Song By');
    fireEvent.click(undo());
    expect(defined(current().music[0]).credit).toBe('Artist - Song');
  });

  it('keeps a typed credit when the panel is closed with Escape, as one undo step', async () => {
    const panel = await openPanel();
    const field = within(panel).getByRole('textbox', { name: 'Credit, added to your description' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'Artist - Song By' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Selected clip' })).not.toBeInTheDocument();
    expect(defined(current().music[0]).credit).toBe('Artist - Song By');
    fireEvent.click(undo());
    expect(defined(current().music[0]).credit).toBe('Artist - Song');
    expect(undo()).toBeDisabled();
  });

  it('keeps a typed credit when another music item is selected, which shows its own', async () => {
    const project = sampleProjectWithMusic();
    const first = defined(project.music[0]);
    const second = { ...first, id: 'u2', start: 4, end: 5, sourceStart: 0, credit: 'Other - Tune' };
    const panel = await openPanel({ ...project, music: [first, second] });
    const field = within(panel).getByRole('textbox', { name: 'Credit, added to your description' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'Artist - Song By' } });
    fireEvent.click(screen.getByRole('button', { name: /^Music: Other - Tune, / }));
    expect(defined(current().music[0]).credit).toBe('Artist - Song By');
    expect(defined(current().music[1]).credit).toBe('Other - Tune');
    const shown = screen.getByRole('dialog', { name: 'Selected clip' });
    expect(
      within(shown).getByRole('textbox', { name: 'Credit, added to your description' }),
    ).toHaveValue('Other - Tune');
  });

  it('turns the fades off with 0 and on with 1.5 seconds, each one undo step', async () => {
    const panel = await openPanel();
    const fadeIn = within(panel).getByRole('switch', { name: 'Fade in' });
    const fadeOut = within(panel).getByRole('switch', { name: 'Fade out' });
    expect(fadeIn).toBeChecked();
    fireEvent.click(fadeIn);
    expect(defined(current().music[0]).fadeIn).toBe(0);
    expect(fadeIn).not.toBeChecked();
    fireEvent.click(fadeIn);
    expect(defined(current().music[0]).fadeIn).toBe(1.5);
    fireEvent.click(fadeOut);
    expect(defined(current().music[0]).fadeOut).toBe(0);
    fireEvent.click(undo());
    expect(defined(current().music[0]).fadeOut).toBe(1.5);
    fireEvent.click(undo());
    expect(defined(current().music[0]).fadeIn).toBe(0);
    fireEvent.click(undo());
    expect(defined(current().music[0]).fadeIn).toBe(0.5);
  });

  it('deletes the item and Undo restores it', async () => {
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Delete' }));
    expect(current().music).toHaveLength(0);
    expect(screen.queryByRole('group', { name: 'Music' })).not.toBeInTheDocument();
    fireEvent.click(undo());
    expect(current().music).toHaveLength(1);
    expect(screen.getByRole('group', { name: 'Music' })).toBeInTheDocument();
  });

  it('splits only with the playhead inside the item', async () => {
    const panel = await openPanel();
    const split = within(panel).getByRole('button', { name: 'Split' });
    expect(split).toBeDisabled();
    act(() => {
      thePlayer().seek(2);
    });
    expect(split).toBeEnabled();
    fireEvent.click(split);
    expect(current().music).toHaveLength(2);
  });
});
