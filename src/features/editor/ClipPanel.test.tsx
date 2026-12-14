// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer, type FakePlayer } from '../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { createMemorySources } from '../../platform/memorySources';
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
// The real clip panel, and a stub Reframe sheet that holds a gesture as the real one will.
vi.mock('./sheets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./sheets')>();
  return { SHEETS: { ...actual.SHEETS, reframe: () => null } };
});

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Opens the sample project in the editor. */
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

/** Selects the first Video clip and opens the clip panel from the transport. */
async function openPanel(): Promise<HTMLElement> {
  await openEditor();
  fireEvent.click(screen.getByRole('button', { name: /^Video: Take 1, / }));
  fireEvent.click(screen.getByRole('button', { name: /^Clip details/ }));
  return screen.getByRole('dialog', { name: 'Selected clip' });
}

describe('ClipPanel', () => {
  it('shows the selected clip as a half sheet from the transport label', async () => {
    await openEditor();
    expect(screen.queryByRole('button', { name: /^Clip details/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 1, / }));
    const label = screen.getByRole('button', { name: 'Clip details, Video: Take 1' });
    expect(label).toHaveTextContent('Video: Take 1');
    fireEvent.click(label);
    const panel = screen.getByRole('dialog', { name: 'Selected clip' });
    expect(within(panel).getByText('Video clip')).toBeInTheDocument();
    for (const [name, value] of [
      ['Starts', '0:00.0'],
      ['Ends', '0:03.0'],
      ['Length', '3.0 s'],
      ['File', 'talk.mp4'],
    ] as const) {
      expect(within(panel).getByText(name).nextElementSibling).toHaveTextContent(value);
    }
    expect(within(panel).getByText(/Split cuts at the playhead/)).toBeInTheDocument();
  });

  it('closes with its close button', async () => {
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('splits at the playhead as the tool bar does, selecting the later half', async () => {
    const panel = await openPanel();
    expect(within(panel).getByRole('button', { name: 'Split' })).toBeDisabled();
    act(() => {
      thePlayer().seek(1);
    });
    fireEvent.click(within(panel).getByRole('button', { name: 'Split' }));
    expect(current().segments).toHaveLength(3);
    expect(screen.getByRole('button', { name: /^Video: Take 2, / })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Split at 0:01.0')).toBeInTheDocument();
  });

  it('deletes the clip with a toast and closes the sheet', async () => {
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Delete' }));
    expect(current().segments).toHaveLength(1);
    expect(screen.getByText('Deleted Take 1')).toBeInTheDocument();
    // With nothing selected the sheet has nothing to show: it closes.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows an overlay with its credit, and no move buttons', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Overlay 1: Channel A clip, 0:01\.0 / }));
    fireEvent.click(screen.getByRole('button', { name: /^Clip details/ }));
    const panel = screen.getByRole('dialog', { name: 'Selected clip' });
    expect(within(panel).getByText('Overlay 1 clip')).toBeInTheDocument();
    expect(within(panel).getByText('Credit').nextElementSibling).toHaveTextContent('Channel A');
    expect(within(panel).queryByRole('button', { name: 'Move later' })).not.toBeInTheDocument();
  });

  it('moves a Video clip later and earlier, keeping it selected', async () => {
    const panel = await openPanel();
    expect(within(panel).getByRole('button', { name: 'Move earlier' })).toBeDisabled();
    fireEvent.click(within(panel).getByRole('button', { name: 'Move later' }));
    expect(current().segments.map((s) => [s.sourceStart, s.sourceEnd])).toEqual([
      [8, 10],
      [2, 5],
    ]);
    expect(screen.getByRole('button', { name: 'Video: Take 2, 0:02.0 to 0:05.0' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(current().overlays[0]).toMatchObject({ start: 1, end: 3 });
    expect(screen.getByText('Clip moved later')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Move later' })).toBeDisabled();
    fireEvent.click(within(panel).getByRole('button', { name: 'Move earlier' }));
    expect(current().segments.map((s) => s.sourceStart)).toEqual([2, 8]);
    expect(screen.getByText('Clip moved earlier')).toBeInTheDocument();
  });

  it('disables the transport label while a sheet that holds a gesture is open', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 1, / }));
    fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
    expect(screen.getByRole('button', { name: /^Clip details/ })).toBeDisabled();
  });
});

describe('layers in the clip panel', () => {
  /** The sample project with o2 on layer 1 over 2 to 4 s (and optionally o3 on layer 0). */
  function layered(withO3: boolean): Project {
    const project = sampleProject();
    const o1 = defined(project.overlays[0]);
    project.overlays.push({ ...o1, id: 'o2', layer: 1, start: 2, end: 4 });
    if (withO3) {
      project.overlays.push({ ...o1, id: 'o3', layer: 0, start: 3.5, end: 4.5 });
    }
    return project;
  }

  /** Selects o1 and opens the clip panel. */
  async function openOverlayPanel(project: Project): Promise<HTMLElement> {
    await openEditor(project);
    fireEvent.click(screen.getByRole('button', { name: /^Overlay 1: Channel A clip, 0:01\.0 / }));
    fireEvent.click(screen.getByRole('button', { name: /^Clip details/ }));
    return screen.getByRole('dialog', { name: 'Selected clip' });
  }

  it('brings an overlay forward as its own undo step, and offers nothing for a Video clip', async () => {
    const panel = await openOverlayPanel(layered(false));
    fireEvent.click(within(panel).getByRole('button', { name: 'Bring forward' }));
    expect(current().overlays.map((o) => [o.id, o.layer])).toEqual([
      ['o1', 1],
      ['o2', 0],
    ]);
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Undo' }));
    expect(current().overlays.map((o) => [o.id, o.layer])).toEqual([
      ['o1', 0],
      ['o2', 1],
    ]);
    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 1, / }));
    expect(screen.queryByRole('button', { name: 'Bring forward' })).not.toBeInTheDocument();
  });

  it('disables Send backward on layer 0 and says so when there is no room to swap', async () => {
    const panel = await openOverlayPanel(layered(true));
    expect(within(panel).getByRole('button', { name: 'Send backward' })).toBeDisabled();
    fireEvent.click(within(panel).getByRole('button', { name: 'Bring forward' }));
    expect(screen.getByText('Another overlay is in the way on that layer.')).toBeInTheDocument();
    expect(defined(current().overlays[0]).layer).toBe(0);
    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'Undo' })).toBeDisabled();
  });
});

describe('the clip sheet and Undo', () => {
  it('closes when an Undo removes the selected clip', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 2, / }));
    act(() => {
      thePlayer().seek(4);
    });
    // The later half, Take 3, is selected; Undo takes it away.
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    fireEvent.click(screen.getByRole('button', { name: /^Clip details/ }));
    expect(screen.getByRole('dialog', { name: 'Selected clip' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Undo' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('the desktop inspector', () => {
  const originalClientWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalClientWidth) {
      Object.defineProperty(Element.prototype, 'clientWidth', originalClientWidth);
    }
  });

  it('shows the selected clip, or "Nothing selected", from 900 px when no sheet is open', async () => {
    Object.defineProperty(Element.prototype, 'clientWidth', {
      configurable: true,
      get(this: Element) {
        return this.classList.contains('ed') ? 1280 : 0;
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
    await openEditor();
    const inspector = screen.getByRole('region', { name: 'Selected clip' });
    expect(
      within(inspector).getByRole('heading', { name: 'Nothing selected' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Video: Take 1, / }));
    expect(within(inspector).getByRole('heading', { name: 'Video clip' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Clip details/ })).not.toBeInTheDocument();
    expect(within(inspector).getByText('Length').nextElementSibling).toHaveTextContent('3.0 s');
    expect(screen.queryByRole('button', { name: /^Clip details/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reframe' }));
    expect(screen.queryByRole('region', { name: 'Selected clip' })).not.toBeInTheDocument();
  });
});
