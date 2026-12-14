// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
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
function current(): Project {
  return defined(thePlayer().setProject.mock.calls.at(-1)?.[0]);
}

/** Opens the Volume sheet from the tool bar. */
async function openVolume(project?: Project): Promise<HTMLElement> {
  await openEditor(project);
  fireEvent.click(screen.getByRole('button', { name: 'Volume' }));
  return screen.getByRole('dialog', { name: 'Volume' });
}

/** The top bar's Undo, as opposed to the toast's. */
const undo = (): HTMLElement =>
  within(screen.getByRole('banner')).getByRole('button', { name: 'Undo' });

describe('the Volume sheet', () => {
  it('shows the three volumes of the mix defaults as whole percentages', async () => {
    const sheet = await openVolume();
    const range = (name: string): HTMLInputElement =>
      within(sheet).getByRole<HTMLInputElement>('slider', { name });
    expect(range('Your voice').value).toBe('100');
    expect(range('Overlay clips').value).toBe('40');
    expect(range('Music').value).toBe('18');
    for (const name of ['Your voice', 'Overlay clips', 'Music']) {
      expect(range(name)).toHaveAttribute('min', '0');
      expect(range(name)).toHaveAttribute('max', '150');
      expect(range(name)).toHaveAttribute('step', '1');
    }
    expect(within(sheet).getByText('100%')).toBeInTheDocument();
    expect(within(sheet).getByText('40%')).toBeInTheDocument();
    expect(within(sheet).getByText('18%')).toBeInTheDocument();
    expect(
      within(sheet).getByRole('switch', { name: 'Lower music while you talk' }),
    ).toHaveAttribute('aria-checked', 'true');
    expect(within(sheet).getByText('Music dips under speech, rises in pauses')).toBeInTheDocument();
  });

  it('is a tool whose button shows it is open, and Done closes it', async () => {
    const sheet = await openVolume();
    expect(screen.getByRole('button', { name: 'Volume' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog', { name: 'Volume' })).not.toBeInTheDocument();
  });

  it('makes a drag of Music one undo step', async () => {
    const sheet = await openVolume();
    const music = within(sheet).getByRole('slider', { name: 'Music' });
    fireEvent.pointerDown(music);
    fireEvent.change(music, { target: { value: '30' } });
    fireEvent.change(music, { target: { value: '60' } });
    expect(current().mix.music).toBe(0.6);
    expect(within(sheet).getByText('60%')).toBeInTheDocument();
    fireEvent.pointerUp(music);
    expect(current().mix).toEqual({ voice: 1, overlays: 0.4, music: 0.6, duck: true });
    fireEvent.click(undo());
    expect(current().mix.music).toBe(0.18);
    expect(undo()).toBeDisabled();
  });

  it('ends the gesture when the pointer is cancelled, or the sheet closes mid-drag', async () => {
    const sheet = await openVolume();
    const voice = within(sheet).getByRole('slider', { name: 'Your voice' });
    fireEvent.pointerDown(voice);
    fireEvent.change(voice, { target: { value: '120' } });
    fireEvent.pointerCancel(voice);
    expect(undo()).toBeEnabled();
    fireEvent.click(undo());
    expect(current().mix.voice).toBe(1);

    fireEvent.pointerDown(voice);
    fireEvent.change(voice, { target: { value: '90' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(undo()).toBeEnabled();
    fireEvent.click(undo());
    expect(current().mix.voice).toBe(1);
  });

  it('makes each key press one undo step', async () => {
    const sheet = await openVolume();
    const overlays = within(sheet).getByRole('slider', { name: 'Overlay clips' });
    fireEvent.change(overlays, { target: { value: '41' } });
    fireEvent.change(overlays, { target: { value: '42' } });
    expect(current().mix.overlays).toBe(0.42);
    fireEvent.click(undo());
    expect(current().mix.overlays).toBe(0.41);
    fireEvent.click(undo());
    expect(current().mix.overlays).toBe(0.4);
  });

  it('turns ducking off and on, one undo step each', async () => {
    const sheet = await openVolume();
    const duck = within(sheet).getByRole('switch', { name: 'Lower music while you talk' });
    fireEvent.click(duck);
    expect(current().mix.duck).toBe(false);
    expect(duck).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(duck);
    expect(current().mix.duck).toBe(true);
    fireEvent.click(undo());
    expect(current().mix.duck).toBe(false);
  });

  it('keeps the preview playing when it opens, and a range moved then reaches the player', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(thePlayer().getSnapshot().playing).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Volume' }));
    const sheet = screen.getByRole('dialog', { name: 'Volume' });
    expect(thePlayer().pause).not.toHaveBeenCalled();
    expect(thePlayer().getSnapshot().playing).toBe(true);
    fireEvent.change(within(sheet).getByRole('slider', { name: 'Music' }), {
      target: { value: '60' },
    });
    expect(current().mix.music).toBe(0.6);
    expect(thePlayer().getSnapshot().playing).toBe(true);
    // Another sheet still pauses.
    fireEvent.click(screen.getByRole('button', { name: 'Music' }));
    expect(thePlayer().pause).toHaveBeenCalledTimes(1);
  });

  it('has a Play and Pause button of its own, which follows the player', async () => {
    const sheet = await openVolume();
    const play = within(sheet).getByRole('button', { name: 'Play' });
    expect(play.compareDocumentPosition(within(sheet).getByRole('button', { name: 'Done' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    fireEvent.click(play);
    expect(thePlayer().play).toHaveBeenCalledTimes(1);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Pause' }));
    expect(thePlayer().pause).toHaveBeenCalledTimes(1);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Play' }));
    expect(within(sheet).getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    // The player stops by itself at the end of the timeline.
    act(() => {
      thePlayer().stopAtEnd();
    });
    expect(within(sheet).getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });

  it('keeps an overlay that was muted muted after the sheet opens and closes', async () => {
    const project = sampleProject();
    const muted = defined(project.overlays[0]);
    expect(muted.muted).toBe(true);
    const sheet = await openVolume(project);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(current().overlays[0]).toMatchObject({ id: 'o1', muted: true });
  });
});

describe('the Sound switch of an overlay', () => {
  /** A project whose overlay is of the video m1, which has sound, or of `mediaId`. */
  function withOverlayOf(mediaId: string, muted: boolean): Project {
    const project = sampleProject();
    return {
      ...project,
      overlays: [{ ...defined(project.overlays[0]), mediaId, muted }],
    };
  }

  /** Selects the overlay and opens the clip panel from the transport. */
  async function openOverlayPanel(project: Project): Promise<HTMLElement> {
    await openEditor(project);
    fireEvent.click(screen.getByRole('button', { name: /^Overlay 1: Channel A clip, / }));
    fireEvent.click(screen.getByRole('button', { name: /^Clip details/ }));
    return screen.getByRole('dialog', { name: 'Selected clip' });
  }

  it('is off for a muted video with sound, and turning it on is one undo step', async () => {
    const panel = await openOverlayPanel(withOverlayOf('m1', true));
    const sound = within(panel).getByRole('switch', { name: 'Sound' });
    expect(sound).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sound);
    expect(defined(current().overlays[0]).muted).toBe(false);
    expect(sound).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(undo());
    expect(defined(current().overlays[0]).muted).toBe(true);
  });

  it('is absent for a silent video and for an image', async () => {
    const silent = await openOverlayPanel(withOverlayOf('m2', true));
    expect(within(silent).queryByRole('switch', { name: 'Sound' })).not.toBeInTheDocument();
    cleanup();
    const image = await openOverlayPanel(withOverlayOf('m3', true));
    expect(within(image).queryByRole('switch', { name: 'Sound' })).not.toBeInTheDocument();
  });
});
