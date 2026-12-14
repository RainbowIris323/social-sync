// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../tests/support/fakePlayer';
import { openBlobInput } from '../../engine/mediaSource';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { type MediaProbe, probeAudio, probeVideo } from '../../engine/probe';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { createMemorySources } from '../../platform/memorySources';
import { StorageError } from '../../platform/storage';
import { defaultReframe } from '../../project/reframe';
import { sampleProject, sampleProjectWithMusic } from '../../project/sampleProject';
import type { Project } from '../../project/schema';
import { defined } from '../../project/testHelpers';
import { chooseFile } from './chooseFile';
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
vi.mock('../../engine/probe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/probe')>()),
  probeAudio: vi.fn(),
  probeVideo: vi.fn(),
  probeImage: vi.fn(),
}));
vi.mock('./chooseFile', () => ({ chooseFile: vi.fn() }));
// A stub Reframe sheet: opening it holds a gesture, as the real one does.
vi.mock('./sheets', () => ({ SHEETS: { reframe: () => null } }));

/**
 * What probing a chosen replacement finds: an H.264 video, 1920 by 1080 unless said otherwise.
 *
 * @param durationSeconds - Its length.
 * @returns The probe.
 */
function probeOf(durationSeconds: number): MediaProbe {
  return {
    kind: 'video',
    durationSeconds,
    codedSize: { width: 1920, height: 1080 },
    rotation: 0,
    hasAudio: false,
    videoCodec: 'avc',
    audioCodec: null,
    videoDecodable: true,
    audioDecodable: false,
    hdr: false,
  };
}

/** The replacement the person chooses. */
const FOUND = new File(['v'], 'clip-found.mp4', { type: 'video/mp4' });

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
  vi.mocked(openBlobInput).mockReturnValue({ dispose: vi.fn() } as unknown as ReturnType<
    typeof openBlobInput
  >);
  vi.mocked(probeVideo).mockResolvedValue(probeOf(12));
  vi.mocked(chooseFile).mockResolvedValue(FOUND);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/**
 * Stores a project, with its media files present except those named, and opens it in the editor
 * as a phone does (copy mode).
 *
 * @param options - The project (the sample project by default) and the stored files to leave
 *   out (m2's, by default).
 * @returns The storage.
 */
async function openEditor(options: { project?: Project; absent?: string[] } = {}) {
  const { project = sampleProject(), absent = ['m2.mp4'] } = options;
  const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  for (const [file, name] of [
    ['m1.mp4', 'talk.mp4'],
    ['m2.mp4', 'clip.mp4'],
  ] as const) {
    if (!absent.includes(file)) {
      storage.files.set(file, new File(['v'], name));
    }
  }
  await storage.saveProject('p1', project);
  render(
    <EditorScreen
      projectId="p1"
      storage={storage}
      sources={createMemorySources()}
      platform="ios"
    />,
  );
  // Wait for the project, then for its media to be looked for: the player is given the sources
  // once with none, and again when they have been found.
  await vi.waitFor(() => screen.getByRole('group', { name: 'Timeline' }));
  await waitFor(() => {
    expect(thePlayer().setSources.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
  return storage;
}

/**
 * The sample project with a Video clip of m2 from 0 to 2 s appended.
 *
 * @returns The project.
 */
function withClipOfM2(): Project {
  const project = sampleProject();
  project.segments.push({
    id: 's3',
    mediaId: 'm2',
    sourceStart: 0,
    sourceEnd: 2,
    reframe: defaultReframe({ width: 1920, height: 1080 }),
  });
  return project;
}

/** The player the editor made. */
function thePlayer(): FakePlayer {
  return defined(vi.mocked(createPreviewPlayer).mock.results.at(-1)?.value as FakePlayer);
}

/** The project the editor last gave the player. */
function current(): Project {
  return defined(thePlayer().setProject.mock.calls.at(-1)?.[0]);
}

/** The notice under the top bar. */
function notice(): HTMLElement {
  return screen.getByRole('status', { name: 'Media problems' });
}

/**
 * One row of the notice, by its text.
 *
 * @param text - For example `Missing file: clip.mp4`.
 * @returns The row.
 */
function row(text: string): HTMLElement {
  return defined(within(notice()).getByText(text).closest('li'));
}

/** The top bar's Undo, as opposed to the toast's. */
const undo = (): HTMLElement =>
  within(screen.getByRole('banner')).getByRole('button', { name: 'Undo' });

describe('MissingMediaNotice (Review Focus 5)', () => {
  it('opens the project, names the missing file and offers Locate and Remove', async () => {
    await openEditor();
    expect(within(notice()).getByText('Missing file: clip.mp4')).toBeInTheDocument();
    const missing = row('Missing file: clip.mp4');
    expect(within(missing).getByRole('button', { name: 'Locate' })).toBeEnabled();
    expect(within(missing).getByRole('button', { name: 'Remove from project' })).toBeEnabled();
    expect(screen.getByRole('img', { name: 'Preview, 1080 by 1920' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Timeline' })).toBeInTheDocument();
    expect(screen.queryByText(/talk\.mp4/)).not.toBeInTheDocument();
  });

  it('lists a missing music file by name, with Locate and Remove from project', async () => {
    await openEditor({ project: sampleProjectWithMusic(), absent: ['m2.mp4'] });
    const missing = row('Missing file: song.mp3');
    expect(within(missing).getByRole('button', { name: 'Locate' })).toBeEnabled();
    expect(within(missing).getByRole('button', { name: 'Remove from project' })).toBeEnabled();
  });

  it('offers sound files to replace music, and relinks one as music', async () => {
    vi.mocked(probeAudio).mockResolvedValue({
      ...probeOf(30),
      kind: 'audio',
      codedSize: { width: 1, height: 1 },
      videoCodec: null,
      videoDecodable: false,
      hasAudio: true,
      audioCodec: 'mp3',
      audioDecodable: true,
    });
    await openEditor({ project: sampleProjectWithMusic(), absent: ['m2.mp4'] });
    const found = new File(['s'], 'found.mp3', { type: 'audio/mpeg' });
    vi.mocked(chooseFile).mockResolvedValue(found);
    fireEvent.click(within(row('Missing file: song.mp3')).getByRole('button', { name: 'Locate' }));
    await waitFor(() => {
      expect(current().media.find((m) => m.id === 'a1')?.name).toBe('found.mp3');
    });
    expect(chooseFile).toHaveBeenCalledWith('audio');
    expect(probeVideo).not.toHaveBeenCalled();
  });

  it('refuses a replacement of music that does not probe as sound', async () => {
    vi.mocked(probeAudio).mockResolvedValue({
      ...probeOf(30),
      hasAudio: true,
      audioDecodable: true,
    });
    await openEditor({ project: sampleProjectWithMusic(), absent: ['m2.mp4'] });
    fireEvent.click(within(row('Missing file: song.mp3')).getByRole('button', { name: 'Locate' }));
    expect(await screen.findByText('Choose a music file to replace this one.')).toBeInTheDocument();
    expect(within(notice()).getByText('Missing file: song.mp3')).toBeInTheDocument();
  });

  it('relinks a located replacement without an undo step', async () => {
    const storage = await openEditor();
    fireEvent.click(within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Locate' }));
    await waitFor(() => {
      expect(screen.queryByRole('status', { name: 'Media problems' })).not.toBeInTheDocument();
    });
    expect(chooseFile).toHaveBeenCalledWith('video');
    const m2 = defined(current().media.find((m) => m.id === 'm2'));
    expect(m2.storage).not.toEqual({ kind: 'stored', file: 'm2.mp4' });
    expect(m2).toMatchObject({ name: 'clip-found.mp4', durationSeconds: 12 });
    expect(m2.storage.kind === 'stored' && storage.files.get(m2.storage.file)).toBe(FOUND);
    expect(undo()).toBeDisabled();
    await waitFor(() => {
      expect(thePlayer().setSources.mock.calls.at(-1)?.[0].has('m2')).toBe(true);
    });
  });

  it('keeps the undo history through a relink', async () => {
    await openEditor();
    // Take 2, so that the overlay over Take 1, and so its missing file, stay.
    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 2, / }));
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Editing tools' })).getByRole('button', {
        name: 'Delete',
      }),
    );
    expect(current().segments).toHaveLength(1);
    fireEvent.click(within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Locate' }));
    await waitFor(() => {
      expect(screen.queryByRole('status', { name: 'Media problems' })).not.toBeInTheDocument();
    });
    expect(undo()).toBeEnabled();
    fireEvent.click(undo());
    expect(current().segments).toHaveLength(2);
    // The step undone shows the relinked file too: the notice does not come back.
    expect(screen.queryByRole('status', { name: 'Media problems' })).not.toBeInTheDocument();
    expect(defined(current().media.find((m) => m.id === 'm2')).durationSeconds).toBe(12);
  });

  it('refuses a replacement shorter than the part used, and keeps the notice', async () => {
    vi.mocked(probeVideo).mockResolvedValue(probeOf(2));
    await openEditor();
    fireEvent.click(within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Locate' }));
    expect(
      await screen.findByText(
        'That file is shorter than the part of "clip.mp4" this project uses.',
      ),
    ).toBeInTheDocument();
    expect(within(notice()).getByText('Missing file: clip.mp4')).toBeInTheDocument();
    expect(defined(current().media.find((m) => m.id === 'm2')).storage).toEqual({
      kind: 'stored',
      file: 'm2.mp4',
    });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the message of a copy that fails, and leaves the project unchanged', async () => {
    const storage = await openEditor();
    vi.spyOn(storage, 'copyMedia').mockRejectedValue(
      new StorageError('no-space', 'Not enough free space to copy this file.'),
    );
    const before = current();
    fireEvent.click(within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Locate' }));
    expect(await screen.findByText('Not enough free space to copy this file.')).toBeInTheDocument();
    expect(current()).toBe(before);
    expect(within(notice()).getByText('Missing file: clip.mp4')).toBeInTheDocument();
  });

  it('shows nothing when no file is chosen', async () => {
    vi.mocked(chooseFile).mockResolvedValue(null);
    await openEditor();
    fireEvent.click(within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Locate' }));
    await waitFor(() => {
      expect(chooseFile).toHaveBeenCalledTimes(1);
    });
    expect(probeVideo).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Locate' }),
    ).toBeEnabled();
  });

  it('opens one chooser for two quick presses of Locate', async () => {
    await openEditor();
    const locate = within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Locate' });
    fireEvent.click(locate);
    fireEvent.click(locate);
    expect(chooseFile).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole('status', { name: 'Media problems' })).not.toBeInTheDocument();
    });
  });

  it('removes the overlays of a missing file and the file as one undo step', async () => {
    await openEditor();
    fireEvent.click(
      within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Remove from project' }),
    );
    expect(current().overlays).toHaveLength(0);
    expect(current().media.map((m) => m.id)).toEqual(['m1']);
    expect(screen.queryByRole('status', { name: 'Media problems' })).not.toBeInTheDocument();
    fireEvent.click(undo());
    expect(current().overlays.map((o) => o.id)).toEqual(['o1']);
    expect(current().media.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(undo()).toBeDisabled();
  });

  it('does not list a missing file that nothing uses', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Overlay 1: Channel A clip, / }));
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Editing tools' })).getByRole('button', {
        name: 'Delete',
      }),
    );
    // m2 stays in the project until it is next opened, but nothing uses it.
    expect(current().media.map((m) => m.id)).toContain('m2');
    expect(screen.queryByRole('status', { name: 'Media problems' })).not.toBeInTheDocument();
  });

  it('removes the Video clips of a missing file too', async () => {
    await openEditor({ project: withClipOfM2() });
    fireEvent.click(
      within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Remove from project' }),
    );
    expect(
      current().segments.map(({ sourceStart, sourceEnd }) => ({ sourceStart, sourceEnd })),
    ).toEqual([
      { sourceStart: 2, sourceEnd: 5 },
      { sourceStart: 8, sourceEnd: 10 },
    ]);
    expect(current().overlays).toHaveLength(0);
  });

  it('offers no Remove for a file every Video clip uses', async () => {
    await openEditor({ absent: ['m1.mp4'] });
    const missing = row('Missing file: talk.mp4');
    expect(within(missing).getByRole('button', { name: 'Locate' })).toBeEnabled();
    expect(
      within(missing).queryByRole('button', { name: 'Remove from project' }),
    ).not.toBeInTheDocument();
  });

  it('lists two missing files as rows, and removes one leaving the other file alone', async () => {
    await openEditor({ project: withClipOfM2(), absent: ['m1.mp4', 'm2.mp4'] });
    expect(within(notice()).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(
      within(row('Missing file: talk.mp4')).getByRole('button', { name: 'Remove from project' }),
    );
    expect(current().segments.map((s) => s.mediaId)).toEqual(['m2']);
    expect(within(notice()).getAllByRole('listitem')).toHaveLength(1);
    // clip.mp4 is now every clip's file, so it can no longer be removed.
    expect(
      within(row('Missing file: clip.mp4')).queryByRole('button', { name: 'Remove from project' }),
    ).not.toBeInTheDocument();
  });

  it('holds a relink that finishes while a gesture sheet is open until it closes', async () => {
    let finishCopy: () => void = () => undefined;
    const storage = await openEditor();
    const copy = storage.copyMedia.bind(storage);
    vi.spyOn(storage, 'copyMedia').mockImplementation(
      (...args) =>
        new Promise((resolve) => {
          finishCopy = () => {
            resolve(copy(...args));
          };
        }),
    );
    fireEvent.click(within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Locate' }));
    await screen.findByText('Copying your video');
    fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
    expect(
      within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Remove from project' }),
    ).toBeDisabled();
    await act(async () => {
      finishCopy();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByText('Copying your video')).not.toBeInTheDocument();
    });
    expect(defined(current().media.find((m) => m.id === 'm2')).durationSeconds).toBe(8);
    expect(
      within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Locate' }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
    await waitFor(() => {
      expect(screen.queryByRole('status', { name: 'Media problems' })).not.toBeInTheDocument();
    });
    expect(defined(current().media.find((m) => m.id === 'm2')).durationSeconds).toBe(12);
  });

  it('stops a copy in progress when the editor closes', async () => {
    let signal: AbortSignal | undefined;
    const storage = await openEditor();
    vi.spyOn(storage, 'copyMedia').mockImplementation((_project, _media, _file, options) => {
      signal = options?.signal;
      return new Promise(() => undefined);
    });
    fireEvent.click(within(row('Missing file: clip.mp4')).getByRole('button', { name: 'Locate' }));
    await screen.findByText('Copying your video');
    cleanup();
    expect(signal?.aborted).toBe(true);
  });
});

describe('a video that stops playing', () => {
  it('says which file stopped and why, once per file, and Reload looks for it again', async () => {
    const storage = await openEditor({ absent: [] });
    const access = vi.spyOn(storage, 'accessMedia');
    act(() => {
      thePlayer().failSource('m1', 'The video could not be decoded.');
    });
    expect(
      within(notice()).getByText('"talk.mp4" stopped playing: The video could not be decoded.'),
    ).toBeInTheDocument();
    act(() => {
      thePlayer().failSource('m1', 'The file could not be read.');
    });
    expect(within(notice()).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(notice()).getByText('"talk.mp4" stopped playing: The file could not be read.'),
    ).toBeInTheDocument();
    fireEvent.click(within(notice()).getByRole('button', { name: 'Reload' }));
    await waitFor(() => {
      expect(screen.queryByRole('status', { name: 'Media problems' })).not.toBeInTheDocument();
    });
    expect(access).toHaveBeenCalled();
  });
});
