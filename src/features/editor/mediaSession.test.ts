// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakePlayer } from '../../../tests/support/fakePlayer';
import { createPreviewPlayer } from '../../engine/previewPlayer';
import { loadImageLayer } from '../../engine/probe';
import { createMemorySources } from '../../platform/memorySources';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { sampleProject, sampleProjectWithMusic } from '../../project/sampleProject';
import { defined } from '../../project/testHelpers';
import { EditorScreen } from './EditorScreen';
import { resolveMedia, withoutUnusedMedia } from './mediaSession';

vi.mock('../../engine/previewPlayer', () => ({ createPreviewPlayer: vi.fn() }));
vi.mock('../../engine/poster', () => ({
  renderPoster: vi.fn(() => Promise.resolve(new Blob())),
}));
vi.mock('../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(() => Promise.resolve(new Blob(['image']))),
}));
vi.mock('../../engine/probe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/probe')>()),
  loadImageLayer: vi.fn(),
}));
vi.mock('./sheets', () => ({ SHEETS: {} }));

const urlFor = (file: File): string => `blob:${file.name}`;
const bitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;

beforeEach(() => {
  vi.mocked(createPreviewPlayer).mockImplementation(fakePlayer);
  vi.mocked(loadImageLayer).mockResolvedValue(bitmap);
});

afterEach(cleanup);

describe('resolveMedia', () => {
  it('gives each video its URL, each image its picture, and a missing file "missing"', async () => {
    const storage = createMemoryStorage({ urlFor });
    storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
    storage.files.set('m3.png', new File(['i'], 'card.png'));
    const media = await resolveMedia(storage, 'p1', sampleProject().media);
    expect(media.get('m1')).toEqual({ state: 'missing' });
    expect(media.get('m2')).toMatchObject({
      state: 'ready',
      source: { kind: 'video', url: 'blob:clip.mp4' },
    });
    expect(media.get('m3')).toMatchObject({
      state: 'ready',
      source: { kind: 'image', image: bitmap },
    });
  });

  it('gives a sound file no preview source, and never loads it as an image', async () => {
    vi.mocked(loadImageLayer).mockClear();
    const storage = createMemoryStorage({ urlFor });
    const project = sampleProjectWithMusic();
    storage.files.set('a1.mp3', new File(['s'], 'song.mp3'));
    const media = await resolveMedia(storage, 'p1', project.media);
    expect(media.get('a1')).toMatchObject({ state: 'ready', source: null });
    expect(loadImageLayer).not.toHaveBeenCalled();
  });

  it('names a missing file in the editor', async () => {
    const storage = createMemoryStorage({ urlFor });
    storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
    await storage.saveProject('p1', sampleProject());
    render(
      createElement(EditorScreen, {
        projectId: 'p1',
        storage,
        sources: createMemorySources(),
        platform: 'windows',
      }),
    );
    expect(await screen.findByText('Missing file: talk.mp4')).toBeInTheDocument();
    expect(screen.queryByText('Missing file: clip.mp4')).not.toBeInTheDocument();
  });

  it('tells a file that is there but cannot be read from a missing one', async () => {
    vi.mocked(loadImageLayer).mockRejectedValue(new Error('The image is damaged.'));
    const storage = createMemoryStorage({ urlFor });
    storage.files.set('m3.png', new File(['i'], 'card.png'));
    const media = await resolveMedia(storage, 'p1', sampleProject().media);
    expect(media.get('m1')).toEqual({ state: 'missing' });
    expect(media.get('m3')).toEqual({ state: 'unreadable', reason: 'The image is damaged.' });
  });

  it('names an unreadable file in the editor with the reason', async () => {
    vi.mocked(loadImageLayer).mockRejectedValue(new Error('The image is damaged.'));
    const storage = createMemoryStorage({ urlFor });
    storage.files.set('m1.mp4', new File(['v'], 'talk.mp4'));
    storage.files.set('m2.mp4', new File(['v'], 'clip.mp4'));
    storage.files.set('m3.png', new File(['i'], 'card.png'));
    const project = sampleProject();
    // The image is used, so opening the project keeps it.
    project.overlays.push({ ...defined(project.overlays[0]), id: 'o2', mediaId: 'm3', layer: 1 });
    await storage.saveProject('p1', project);
    render(
      createElement(EditorScreen, {
        projectId: 'p1',
        storage,
        sources: createMemorySources(),
        platform: 'windows',
      }),
    );
    expect(
      await screen.findByText("Can't read card.png: The image is damaged."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Missing file/)).not.toBeInTheDocument();
  });
});

describe('withoutUnusedMedia', () => {
  it('drops media that no clip, overlay or music item uses', () => {
    const project = sampleProjectWithMusic();
    // m3 (the image) is used by nothing.
    expect(withoutUnusedMedia(project).media.map((m) => m.id)).toEqual(['m1', 'm2', 'a1']);
  });

  it('keeps the audio that a music item uses, and drops it when none does', () => {
    const project = sampleProjectWithMusic();
    expect(withoutUnusedMedia(project).media.some((m) => m.id === 'a1')).toBe(true);
    const without = { ...project, music: [] };
    expect(withoutUnusedMedia(without).media.some((m) => m.id === 'a1')).toBe(false);
  });

  it('gives back the same project when all its media is used', () => {
    const project = withoutUnusedMedia(sampleProjectWithMusic());
    expect(withoutUnusedMedia(project)).toBe(project);
  });
});
