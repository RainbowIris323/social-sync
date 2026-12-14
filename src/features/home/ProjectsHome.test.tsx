// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer } from '../../../tests/support/fakePlayer';
import App from '../../App';
import { openBlobInput, openMediaInput } from '../../engine/mediaSource';
import { renderPoster } from '../../engine/poster';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { IMPORT_WARNING_TEXT, type MediaProbe, probeVideo } from '../../engine/probe';
import { getAppInfo } from '../../platform/appInfo';
import { installDropGuard } from '../../platform/dropGuard';
import { createMemoryStorage } from '../../platform/memoryStorage';
import type { ProjectSummary } from '../../platform/storage';
import { createTauriStorage } from '../../platform/tauriStorage';
import { parseProject } from '../../project/schema';
import { defined } from '../../project/testHelpers';
import { chooseFile } from '../editor/chooseFile';
import { holdWhileEditorCloses } from '../editor/editorClosing';
import { ProjectsHome } from './ProjectsHome';

vi.mock('../editor/chooseFile', () => ({ chooseFile: vi.fn() }));
vi.mock('../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(),
}));
vi.mock('../../engine/probe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/probe')>()),
  probeVideo: vi.fn(),
  probeImage: vi.fn(),
}));
vi.mock('../../engine/poster', () => ({ renderPoster: vi.fn() }));
vi.mock('../../engine/previewPlayer', () => ({ createPreviewPlayer: vi.fn() }));
vi.mock('../../platform/appInfo', () => ({
  DESKTOP_PLATFORMS: ['windows', 'macos', 'linux'],
  getAppInfo: vi.fn(),
}));
vi.mock('../../platform/tauriStorage', () => ({ createTauriStorage: vi.fn() }));
vi.mock('../editor/sheets', () => ({ SHEETS: {} }));

const NOW = new Date(2026, 11, 30, 15, 0).getTime();
const MINUTE = 60_000;

const VIDEO: MediaProbe = {
  kind: 'video',
  durationSeconds: 10,
  codedSize: { width: 1920, height: 1080 },
  rotation: 0,
  hasAudio: true,
  videoCodec: 'avc',
  audioCodec: 'aac',
  videoDecodable: true,
  audioDecodable: true,
  hdr: false,
};

const urlFor = (file: File): string => `blob:${file.name}`;

/**
 * Makes a project summary.
 *
 * @param id - The id.
 * @param name - The name.
 * @param minutesAgo - How long ago it was edited.
 * @returns The summary.
 */
function summary(id: string, name: string, minutesAgo: number): ProjectSummary {
  return {
    id,
    name,
    updatedAt: NOW - minutesAgo * MINUTE,
    durationSeconds: 38,
    posterUrl: null,
    readable: true,
  };
}

/** The names of the listed projects, in order. */
function listedNames(): string[] {
  const list = screen.getByRole('list', { name: 'Projects' });
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.querySelector('b')?.textContent ?? '');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.mocked(openBlobInput).mockReturnValue({ dispose: vi.fn() } as unknown as ReturnType<
    typeof openBlobInput
  >);
  vi.mocked(openMediaInput).mockReturnValue({ dispose: vi.fn() } as unknown as ReturnType<
    typeof openMediaInput
  >);
  vi.mocked(probeVideo).mockResolvedValue(VIDEO);
  vi.mocked(renderPoster).mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  window.location.hash = '';
});

describe('ProjectsHome', () => {
  it('lists projects newest first, without the storage check, and sorts by name', async () => {
    const storage = createMemoryStorage({ urlFor });
    vi.spyOn(storage, 'listProjects').mockResolvedValue([
      summary('b', 'Budget mic shootout', 12),
      summary('storage-check', 'Storage check', 5),
      summary('a', 'Zebra crossing', 1),
      summary('c', 'Another one', 60 * 24 * 1.5),
    ]);
    render(<ProjectsHome storage={storage} />);
    await screen.findByRole('list', { name: 'Projects' });
    expect(listedNames()).toEqual(['Zebra crossing', 'Budget mic shootout', 'Another one']);
    expect(screen.queryByText('Storage check')).not.toBeInTheDocument();
    expect(screen.getByText('edited 12 minutes ago', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('edited yesterday', { exact: false })).toBeInTheDocument();
    expect(screen.getAllByText('0:38')).toHaveLength(3);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Last edited/ }));
    expect(listedNames()).toEqual(['Another one', 'Budget mic shootout', 'Zebra crossing']);
    expect(screen.getByRole('button', { name: /Name/ })).toBeInTheDocument();
  });

  it('shows "Make your first short" with both buttons when there are no projects', async () => {
    render(<ProjectsHome storage={createMemoryStorage({ urlFor })} />);
    expect(await screen.findByText('Make your first short')).toBeInTheDocument();
    // Only what this version can add: captions and music come in a later milestone.
    expect(
      screen.getByText(
        'Start with a clip of you talking or a screen recording. Clips, titles and text come after.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New short from a video' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Use a screen recording' })).toBeEnabled();
    expect(screen.queryByRole('list', { name: 'Projects' })).not.toBeInTheDocument();
  });

  it('offers only Delete for a project that cannot be opened', async () => {
    const storage = createMemoryStorage({ urlFor });
    vi.spyOn(storage, 'listProjects').mockResolvedValue([
      { ...summary('broken', 'broken', 1), readable: false },
    ]);
    render(<ProjectsHome storage={storage} />);
    expect(await screen.findByText("This project can't be opened")).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /broken/ })).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More, broken' }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('renames a project from its More sheet', async () => {
    const storage = createMemoryStorage({ urlFor });
    vi.spyOn(storage, 'listProjects').mockResolvedValue([summary('p1', 'Old name', 3)]);
    const rename = vi.spyOn(storage, 'renameProject').mockResolvedValue(undefined);
    render(<ProjectsHome storage={storage} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'More, Old name' }));
    const field = screen.getByRole('textbox', { name: 'Name' });
    await user.clear(field);
    await user.type(field, 'New name');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(rename).toHaveBeenCalledWith('p1', 'New name');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('deletes a project after asking', async () => {
    const storage = createMemoryStorage({ urlFor });
    vi.spyOn(storage, 'listProjects').mockResolvedValue([summary('p1', 'Doomed', 3)]);
    const remove = vi.spyOn(storage, 'deleteProject').mockResolvedValue(undefined);
    render(<ProjectsHome storage={storage} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'More, Doomed' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(remove).not.toHaveBeenCalled();
    expect(within(screen.getByRole('dialog')).getByText(/Delete “Doomed”\?/)).toBeInTheDocument();
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete project' }),
    );
    expect(remove).toHaveBeenCalledWith('p1');
  });
});

describe('After the editor', () => {
  it('lists the projects again once the editor that was left has saved and made its poster', async () => {
    const storage = createMemoryStorage({ urlFor });
    const list = vi
      .spyOn(storage, 'listProjects')
      .mockResolvedValueOnce([summary('p1', 'Before', 3)])
      .mockResolvedValue([summary('p1', 'After', 0)]);
    let finish: () => void = () => undefined;
    holdWhileEditorCloses(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    render(<ProjectsHome storage={storage} />);
    expect(await screen.findByText('Before')).toBeInTheDocument();
    finish();
    expect(await screen.findByText('After')).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
  });
});

describe('New short', () => {
  it('copies the chosen video, saves a one-clip project and opens it', async () => {
    const storage = createMemoryStorage({ urlFor });
    const copy = vi.spyOn(storage, 'copyMedia');
    const save = vi.spyOn(storage, 'saveProject');
    const savePoster = vi.spyOn(storage, 'savePoster');
    vi.mocked(chooseFile).mockResolvedValue(
      new File(['video'], 'My first take.mp4', { type: 'video/mp4' }),
    );
    render(<ProjectsHome storage={storage} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New short from a video' }));

    await waitFor(() => {
      expect(window.location.hash).toMatch(/^#\/project\//);
    });
    expect(chooseFile).toHaveBeenCalledWith('video');
    expect(copy).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    const [id, saved] = defined(save.mock.calls[0]);
    expect(window.location.hash).toBe(`#/project/${id}`);
    const parsed = parseProject(saved);
    if (!parsed.ok) {
      throw new Error(parsed.message);
    }
    const { project } = parsed;
    expect(project.name).toBe('My first take');
    expect(project.segments).toHaveLength(1);
    expect(project.segments[0]).toMatchObject({
      mediaId: defined(project.media[0]).id,
      sourceStart: 0,
      sourceEnd: 10,
      reframe: { mode: 'fill' },
    });
    expect(savePoster).toHaveBeenCalledWith(id, expect.any(Blob));
  });

  it('picks the file through storage in link mode, without the page file chooser', async () => {
    const storage = createMemoryStorage({
      mode: 'link',
      urlFor,
      picks: [new File(['video'], 'desk.mp4')],
    });
    const pick = vi.spyOn(storage, 'pickMedia');
    render(<ProjectsHome storage={storage} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^New short/ }));
    await waitFor(() => {
      expect(window.location.hash).toMatch(/^#\/project\//);
    });
    expect(pick).toHaveBeenCalledWith('video');
    expect(chooseFile).not.toHaveBeenCalled();
  });

  it('refuses an undecodable HEVC video before copying anything', async () => {
    vi.mocked(probeVideo).mockResolvedValue({
      ...VIDEO,
      videoCodec: 'hevc',
      videoDecodable: false,
    });
    vi.mocked(chooseFile).mockResolvedValue(new File(['v'], 'phone.mov'));
    const storage = createMemoryStorage({ urlFor });
    const copy = vi.spyOn(storage, 'copyMedia');
    const save = vi.spyOn(storage, 'saveProject');
    render(<ProjectsHome storage={storage} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New short from a video' }));
    expect(
      await screen.findByText(
        "This device cannot decode the video's hevc codec. Convert it to H.264 (MP4) and try again.",
      ),
    ).toBeInTheDocument();
    expect(copy).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('');
  });

  it('creates an HDR video project and shows the HDR warning once, in the editor', async () => {
    vi.mocked(probeVideo).mockResolvedValue({ ...VIDEO, hdr: true });
    vi.mocked(chooseFile).mockResolvedValue(new File(['v'], 'iphone.mov'));
    const storage = createMemoryStorage({ urlFor });
    vi.mocked(getAppInfo).mockResolvedValue({ version: '0.1.0', platform: 'ios' });
    vi.mocked(createTauriStorage).mockReturnValue(storage);
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New short from a video' }));
    expect(await screen.findByText(IMPORT_WARNING_TEXT.hdr)).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: 'Preview, 1080 by 1920' })).toBeInTheDocument();
    expect(screen.getAllByText(IMPORT_WARNING_TEXT.hdr)).toHaveLength(1);
    expect((await storage.listProjects()).map((p) => p.name)).toEqual(['iphone']);
  });

  it('removes the copied files when the copy fails, and says why', async () => {
    vi.mocked(chooseFile).mockResolvedValue(new File(['v'], 'take.mp4', { type: 'video/mp4' }));
    const storage = createMemoryStorage({ urlFor });
    const copy = vi.spyOn(storage, 'copyMedia').mockRejectedValue(new Error('The disk is full.'));
    const remove = vi.spyOn(storage, 'deleteProject');
    render(<ProjectsHome storage={storage} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New short from a video' }));
    expect(await screen.findByText('The disk is full.')).toBeInTheDocument();
    const [projectId] = defined(copy.mock.calls[0]);
    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith(projectId);
    });
    expect(window.location.hash).toBe('');
  });

  it('removes the copied files when the project cannot be saved, keeping the first reason', async () => {
    vi.mocked(chooseFile).mockResolvedValue(new File(['v'], 'take.mp4', { type: 'video/mp4' }));
    const storage = createMemoryStorage({ urlFor });
    const save = vi.spyOn(storage, 'saveProject').mockRejectedValue(new Error('The disk is full.'));
    const remove = vi
      .spyOn(storage, 'deleteProject')
      .mockRejectedValue(new Error('The folder is locked.'));
    render(<ProjectsHome storage={storage} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New short from a video' }));
    expect(await screen.findByText('The disk is full.')).toBeInTheDocument();
    const [projectId] = defined(save.mock.calls[0]);
    expect(remove).toHaveBeenCalledWith(projectId);
    expect(screen.queryByText('The folder is locked.')).not.toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });
});

describe('the drop guard, outside the editor', () => {
  let removeGuard: () => void = () => undefined;

  beforeEach(() => {
    // As `main.tsx` installs it before the app renders.
    removeGuard = installDropGuard();
  });

  afterEach(() => {
    removeGuard();
  });

  /**
   * Drags a file over an element and drops it there, as the web view would.
   *
   * @returns Whether each default was prevented, dragover then drop.
   */
  function dropFileOn(target: Element): [boolean, boolean] {
    const file = new File(['v'], 'take.mp4', { type: 'video/mp4' });
    return (['dragover', 'drop'] as const).map((type) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', {
        value: { files: [file], types: ['Files'], items: [], dropEffect: 'none' },
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    }) as [boolean, boolean];
  }

  it('keeps a file dropped on the projects home from replacing the app', async () => {
    render(<ProjectsHome storage={createMemoryStorage({ urlFor })} />);
    const empty = await screen.findByText('Make your first short');
    expect(dropFileOn(empty)).toEqual([true, true]);
  });

  it('keeps a file dropped while the app or a project is loading from replacing the app', async () => {
    vi.mocked(getAppInfo).mockReturnValue(new Promise(() => undefined));
    const { container } = render(<App />);
    expect(dropFileOn(defined(container.querySelector('[aria-busy="true"]')))).toEqual([
      true,
      true,
    ]);
    cleanup();
    const storage = createMemoryStorage({ urlFor });
    vi.spyOn(storage, 'loadProject').mockReturnValue(new Promise(() => undefined));
    vi.mocked(getAppInfo).mockResolvedValue({ version: '0.1.0', platform: 'windows' });
    vi.mocked(createTauriStorage).mockReturnValue(storage);
    window.location.hash = '#/project/p1';
    render(<App />);
    const opening = await screen.findByLabelText('Opening the project');
    expect(dropFileOn(opening)).toEqual([true, true]);
  });
});
