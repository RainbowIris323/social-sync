// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../../engine/previewPlayer';
import { createMemoryStorage } from '../../../platform/memoryStorage';
import { createMemorySources } from '../../../platform/memorySources';
import { openExternal } from '../../../platform/openExternal';
import { sampleProject, sampleProjectWithMusic } from '../../../project/sampleProject';
import type { MediaEntry, Project } from '../../../project/schema';
import { totalDuration } from '../../../project/timeline';
import { defined } from '../../../project/testHelpers';
import { chooseFile } from '../chooseFile';
import { EditorScreen } from '../EditorScreen';
import { importMedia } from '../importFlow';

vi.mock('../../../engine/previewPlayer', () => ({ createPreviewPlayer: vi.fn() }));
vi.mock('../../../engine/poster', () => ({
  renderPoster: vi.fn(() => Promise.resolve(new Blob())),
}));
vi.mock('../../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(),
}));
vi.mock('../chooseFile', () => ({ chooseFile: vi.fn() }));
vi.mock('../importFlow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../importFlow')>();
  return { ...actual, importMedia: vi.fn() };
});
vi.mock('../../../platform/openExternal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../platform/openExternal')>();
  return { ...actual, openExternal: vi.fn() };
});

/** The audio file the mocked import returns first. */
const SONG: MediaEntry = {
  id: 'a9',
  kind: 'audio',
  name: 'night-drive.mp3',
  durationSeconds: 30,
  codedSize: { width: 1, height: 1 },
  rotation: 0,
  hasAudio: true,
  storage: { kind: 'stored', file: 'a9.mp3' },
};

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
  vi.mocked(chooseFile).mockResolvedValue(
    new File(['a'], 'night-drive.mp3', { type: 'audio/mpeg' }),
  );
  vi.mocked(importMedia).mockResolvedValue({ ok: true, media: SONG, warnings: [] });
  vi.mocked(openExternal).mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Opens a project in the editor. */
async function openEditor(project: Project = sampleProject()): Promise<void> {
  const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
  storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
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
  await waitFor(() => {
    expect(thePlayer().setProject).toHaveBeenCalled();
  });
}

function thePlayer(): FakePlayer {
  return defined(vi.mocked(createPreviewPlayer).mock.results.at(-1)?.value as FakePlayer);
}

/** The project the editor last gave the player. */
function current() {
  return defined(thePlayer().setProject.mock.calls.at(-1)?.[0]);
}

/** Opens the Music tool's sheet. */
async function openSheet(project?: Project): Promise<HTMLElement> {
  await openEditor(project);
  fireEvent.click(
    within(screen.getByRole('navigation', { name: 'Editing tools' })).getByRole('button', {
      name: 'Music',
    }),
  );
  return screen.getByRole('dialog', { name: 'Music' });
}

/** A project whose Music row is filled from start to end. */
function fullRow(): Project {
  const project = sampleProjectWithMusic();
  const music = defined(project.music[0]);
  return { ...project, music: [{ ...music, start: 0, end: totalDuration(project.segments) }] };
}

const FULL = 'The music track is full. Remove or shorten a track first.';

describe('MusicSheet', () => {
  it('opens from the Music tool with the file button, the NCS note and no search', async () => {
    const sheet = await openSheet();
    expect(within(sheet).getByText('MP3, M4A or WAV from this device')).toBeVisible();
    expect(within(sheet).getByText(/NCS music is free for creators/)).toBeVisible();
    expect(within(sheet).queryByText('In this project')).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('adds the chosen file at the playhead, selects it, closes the sheet and toasts', async () => {
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: /Choose a music file/ }));
    await waitFor(() => {
      expect(current().music).toHaveLength(1);
    });
    expect(vi.mocked(importMedia)).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'music', accept: 'audio', projectId: 'p1' }),
    );
    expect(current().music[0]).toMatchObject({
      mediaId: 'a9',
      start: 0,
      sourceStart: 0,
      credit: 'night-drive',
    });
    expect(current().media.some((m) => m.id === 'a9')).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Music' })).not.toBeInTheDocument();
    expect(await screen.findByText('Added night-drive.mp3 to the music track')).toBeVisible();
    expect(screen.getByRole('button', { name: /^Music: night-drive, / })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('shows the sentence of a refused file and adds nothing', async () => {
    vi.mocked(importMedia).mockResolvedValue({ ok: false, message: 'That is not a sound file.' });
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: /Choose a music file/ }));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('That is not a sound file.');
    expect(current().music).toHaveLength(0);
    expect(screen.getByRole('dialog', { name: 'Music' })).toBeVisible();
  });

  it('says the track is full, without opening the chooser, when the row has no room', async () => {
    const sheet = await openSheet(fullRow());
    fireEvent.click(within(sheet).getByRole('button', { name: /Choose a music file/ }));
    expect(await screen.findByText(FULL)).toBeVisible();
    expect(vi.mocked(chooseFile)).not.toHaveBeenCalled();
    expect(vi.mocked(importMedia)).not.toHaveBeenCalled();
  });

  it('keeps a file that does not fit out of the project and says so', async () => {
    vi.mocked(importMedia).mockResolvedValue({
      ok: true,
      media: { ...SONG, durationSeconds: 0.1 },
      warnings: [],
    });
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: /Choose a music file/ }));
    expect(await screen.findByText(FULL)).toBeVisible();
    expect(current().music).toHaveLength(0);
    expect(current().media.some((m) => m.id === 'a9')).toBe(false);
  });

  it('lists the project audio and adds it again from "Add"', async () => {
    const project = sampleProjectWithMusic();
    const sheet = await openSheet(project);
    expect(within(sheet).getByText('In this project')).toBeVisible();
    expect(within(sheet).getByText('song.mp3')).toBeVisible();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add song.mp3' }));
    expect(current().music).toHaveLength(2);
    expect(screen.queryByRole('dialog', { name: 'Music' })).not.toBeInTheDocument();
    expect(await screen.findByText('Added song.mp3 to the music track')).toBeVisible();
  });

  it('shows "Added", pressed and disabled, when the file is on a full track', async () => {
    const sheet = await openSheet(fullRow());
    const added = within(sheet).getByRole('button', { name: 'Added song.mp3' });
    expect(added).toHaveAttribute('aria-pressed', 'true');
    expect(added).toBeDisabled();
    expect(added).toHaveTextContent('Added');
  });

  it('opens ncs.io in the system browser, and says when it could not', async () => {
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Open ncs.io' }));
    expect(vi.mocked(openExternal)).toHaveBeenCalledWith('https://ncs.io/free-music');
    vi.mocked(openExternal).mockResolvedValue(false);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Open ncs.io' }));
    expect(
      await screen.findByText("Couldn't open the browser. Go to ncs.io/free-music."),
    ).toBeVisible();
  });
});
