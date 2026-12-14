import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from './memoryStorage';
import { StorageError } from './storage';

const urlFor = (file: File): string => `blob:${file.name}`;

describe('fetchMedia', () => {
  it('stores a canned file as a copy would, with its kind and progress', async () => {
    const png = new File(['png'], 'card.png', { type: 'image/png' });
    const clip = new File(['mp4'], 'clip.mp4', { type: 'video/mp4' });
    const storage = createMemoryStorage({
      urlFor,
      fetches: { 'https://example.com/card.png': png, 'File:Clip.mp4': clip },
    });
    const progress: (number | null)[] = [];

    const image = await storage.fetchMedia(
      'p1',
      'm1',
      { kind: 'link', url: 'https://example.com/card.png' },
      { onProgress: (fraction) => progress.push(fraction) },
    );
    const video = await storage.fetchMedia('p1', 'm2', { kind: 'commons', title: 'File:Clip.mp4' });

    expect(image).toEqual({
      storage: { kind: 'stored', file: 'm1.png' },
      name: 'card.png',
      kind: 'image',
    });
    expect(video).toEqual({
      storage: { kind: 'stored', file: 'm2.mp4' },
      name: 'clip.mp4',
      kind: 'video',
    });
    expect(progress.at(-1)).toBe(1);
    expect(storage.files.get('m1.png')).toBe(png);
  });

  it('throws a canned error, and a network error for a link it does not know', async () => {
    const refused = new StorageError('refused', 'This link is a web page, not a file.');
    const storage = createMemoryStorage({ fetches: { 'https://example.com/page': refused } });
    await expect(
      storage.fetchMedia('p1', 'm1', { kind: 'openverse', url: 'https://example.com/page' }),
    ).rejects.toBe(refused);
    await expect(
      storage.fetchMedia('p1', 'm1', { kind: 'link', url: 'https://example.com/other' }),
    ).rejects.toMatchObject({
      code: 'network',
      message: 'The site could not be reached. Check the link and your connection.',
    });
  });

  it('honours an aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const storage = createMemoryStorage({
      fetches: { 'https://example.com/a.png': new File(['a'], 'a.png', { type: 'image/png' }) },
    });
    await expect(
      storage.fetchMedia(
        'p1',
        'm1',
        { kind: 'link', url: 'https://example.com/a.png' },
        { signal: controller.signal },
      ),
    ).rejects.toSatisfy((error) => error instanceof DOMException && error.name === 'AbortError');
    expect(storage.files.size).toBe(0);
  });

  it('leaves no stored file when the signal aborts during the fetch', async () => {
    const controller = new AbortController();
    const storage = createMemoryStorage({
      fetches: { 'https://example.com/a.png': new File(['a'], 'a.png', { type: 'image/png' }) },
    });
    await expect(
      storage.fetchMedia(
        'p1',
        'm1',
        { kind: 'link', url: 'https://example.com/a.png' },
        {
          signal: controller.signal,
          onProgress: () => {
            controller.abort();
          },
        },
      ),
    ).rejects.toSatisfy((error) => error instanceof DOMException && error.name === 'AbortError');
    expect(storage.files.size).toBe(0);
  });
});

describe('discardMedia', () => {
  it('removes a stored file and leaves a linked one alone', async () => {
    const storage = createMemoryStorage({
      mode: 'link',
      urlFor,
      picks: [new File(['v'], 'v.mp4')],
    });
    const stored = await storage.copyMedia('p1', 'm1', new File(['a'], 'a.png'));
    const picked = await storage.pickMedia('video');
    if (!picked) {
      throw new Error('A file was picked.');
    }
    await storage.discardMedia('p1', stored.storage);
    await storage.discardMedia('p1', picked.storage);
    expect([...storage.files.keys()]).toEqual(['/picked/1/v.mp4']);
  });
});
