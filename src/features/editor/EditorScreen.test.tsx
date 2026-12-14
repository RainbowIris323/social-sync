// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { sampleProject } from '../../project/sampleProject';
import type { Project } from '../../project/schema';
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
// An empty registry, so that sheets added by later tasks do not change these cases.
vi.mock('./sheets', () => ({ SHEETS: {} }));

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/**
 * Stores a project with its media files present and opens it in the editor.
 *
 * @param project - The project; the sample project by default.
 * @returns The storage.
 */
async function openEditor(project: unknown = sampleProject()) {
  const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
  storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
  storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
  await storage.saveProject('p1', project);
  render(<EditorScreen projectId="p1" storage={storage} platform="windows" />);
  return storage;
}

/** The player the editor made. */
function thePlayer(): FakePlayer {
  const result = vi.mocked(createPreviewPlayer).mock.results.at(-1);
  return defined(result?.value as FakePlayer | undefined);
}

/** The names of the timeline's rows, top to bottom. */
function rowNames(): string[] {
  const timeline = screen.getByRole('group', { name: 'Timeline' });
  return within(timeline)
    .getAllByRole('group')
    .map((row) => row.getAttribute('aria-label') ?? '');
}

describe('EditorScreen', () => {
  it('shows the preview, the top bar, the transport and the tool bar', async () => {
    await openEditor();
    expect(await screen.findByRole('img', { name: 'Preview, 1080 by 1920' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to projects' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled();
    const topBar = screen.getByRole('banner');
    expect(within(topBar).getByRole('button', { name: 'Export' })).toBeDisabled();
    expect(within(topBar).getByText('My short')).toBeInTheDocument();
    expect(screen.getByText('Saved on this device')).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('0:00.0 / 0:05.0');

    const tools = within(screen.getByRole('navigation', { name: 'Editing tools' })).getAllByRole(
      'button',
    );
    expect(tools.map((tool) => tool.textContent)).toEqual([
      'Split',
      'Delete',
      'Reframe',
      'Overlay',
      'Text',
    ]);
    for (const tool of tools) {
      expect(tool).toBeDisabled();
    }
    for (const name of [/Captions/, /Music/, /Volume/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name })).not.toBeInTheDocument();
      expect(screen.queryByText(name)).not.toBeInTheDocument();
    }
  });

  it('draws the rows and clips of the timeline', async () => {
    await openEditor();
    await screen.findByRole('group', { name: 'Timeline' });
    expect(rowNames()).toEqual(['Video', 'Overlay 1', 'Text']);
    for (const name of [
      'Video: Take 1, 0:00.0 to 0:03.0',
      'Video: Take 2, 0:03.0 to 0:05.0',
      'Overlay 1: Channel A clip, 0:01.0 to 0:03.0',
      'Text: Title banner, 0:00.0 to 0:05.0',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('gives each overlay layer in use a row, highest first, with Overlay 1 always there', async () => {
    const project = sampleProject();
    project.overlays.push({ ...defined(project.overlays[0]), id: 'o2', layer: 1 });
    await openEditor(project);
    await screen.findByRole('group', { name: 'Timeline' });
    expect(rowNames()).toEqual(['Video', 'Overlay 2', 'Overlay 1', 'Text']);

    cleanup();
    const higher = sampleProject();
    higher.overlays = [{ ...defined(higher.overlays[0]), layer: 2 }];
    await openEditor(higher);
    await screen.findByRole('group', { name: 'Timeline' });
    expect(rowNames()).toEqual(['Video', 'Overlay 3', 'Overlay 2', 'Overlay 1', 'Text']);
  });

  it('puts text clips that overlap in time on different sub-rows', async () => {
    const project: Project = sampleProject();
    project.texts.push({
      ...defined(project.texts[0]),
      id: 't2',
      role: 'text',
      text: 'second',
      start: 1,
      end: 3,
    });
    await openEditor(project);
    const first = await screen.findByRole('button', { name: /^Text: Title banner/ });
    const second = screen.getByRole('button', { name: 'Text: second, 0:01.0 to 0:03.0' });
    expect(rowNames()).toEqual(['Video', 'Overlay 1', 'Text']);
    expect(first.dataset.subrow).toBe('0');
    expect(second.dataset.subrow).toBe('1');
  });

  it('plays inside the tap and turns Play into Pause', async () => {
    await openEditor();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Play' }));
    expect(thePlayer().play).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(thePlayer().pause).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });

  it('selects a tapped clip and names it in the transport', async () => {
    await openEditor();
    const user = userEvent.setup();
    const take1 = await screen.findByRole('button', { name: 'Video: Take 1, 0:00.0 to 0:03.0' });
    expect(take1).toHaveAttribute('aria-pressed', 'false');
    await user.click(take1);
    expect(take1).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Video: Take 1')).toBeInTheDocument();
  });

  it('gives the player the project and the media sources', async () => {
    await openEditor();
    await screen.findByRole('group', { name: 'Timeline' });
    const player = thePlayer();
    expect(player.setProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));
    await vi.waitFor(() => {
      const last = player.setSources.mock.calls.at(-1)?.[0];
      expect(last?.get('m1')).toEqual({ kind: 'video', url: 'blob:talk.mp4' });
    });
    expect(player.attach).toHaveBeenCalledWith(expect.any(HTMLCanvasElement));
  });

  it('drops media that nothing uses when the project opens', async () => {
    const storage = await openEditor();
    await screen.findByRole('group', { name: 'Timeline' });
    const player = thePlayer();
    const project = player.setProject.mock.calls.at(-1)?.[0];
    expect(project?.media.map((m) => m.id)).toEqual(['m1', 'm2']);
    // Opening is not an edit: nothing is saved.
    const stored = (await storage.loadProject('p1')) as Project;
    expect(stored.media).toHaveLength(3);
  });

  it('refuses a project made by a newer version, with a way back', async () => {
    await openEditor({ ...sampleProject(), version: 2 });
    expect(
      await screen.findByText('This project was made by a newer version of Social Sync.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to projects' })).toHaveAttribute('href', '#/');
  });

  it('disposes the player when it closes', async () => {
    await openEditor();
    await screen.findByRole('group', { name: 'Timeline' });
    const player = thePlayer();
    cleanup();
    expect(player.dispose).toHaveBeenCalled();
  });
});
