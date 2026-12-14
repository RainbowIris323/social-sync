import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageSearchPage } from './sources';
import { StorageError } from './storage';
import { createTauriSources } from './tauriSources';

const { invoke } = vi.hoisted(() => ({
  invoke: vi.fn<(cmd: string, args?: unknown) => Promise<unknown>>(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));

/** The core's answer to a search, as Task 2's contract pastes it. */
const PAGE: ImageSearchPage = {
  results: [
    {
      source: 'commons',
      id: 'File:Jokulsarlon lake, Iceland.jpg',
      title: 'Jokulsarlon lake, Iceland',
      creator: 'Ann Example',
      licence: 'CC BY 2.0',
      credit: 'Ann Example · CC BY 2.0',
      attribution:
        '"Jokulsarlon lake, Iceland" by Ann Example. Licence: CC BY 2.0 (https://creativecommons.org/licenses/by/2.0). Source: https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg',
      landingUrl: 'https://commons.wikimedia.org/wiki/File:Jokulsarlon_lake,_Iceland.jpg',
      thumbnailUrl: 'https://thumb.wikimedia.org/330px-Jokulsarlon.jpg',
      width: 2921,
      height: 1931,
      pick: { kind: 'commons', title: 'File:Jokulsarlon lake, Iceland.jpg' },
    },
  ],
  more: true,
  problems: ['Openverse is busy. Try again in a minute.'],
};

beforeEach(() => {
  invoke.mockReset();
});

describe('searchImages', () => {
  it('searches through image_search and gives the page as the core sends it', async () => {
    invoke.mockResolvedValue(PAGE);
    expect(await createTauriSources().searchImages('lake', 2)).toEqual(PAGE);
    expect(invoke).toHaveBeenCalledWith('image_search', { query: 'lake', page: 2 });
  });

  it('turns a rejection into a StorageError with its code and sentence', async () => {
    invoke.mockRejectedValue({
      code: 'busy',
      message: 'Openverse is busy. Try again in a minute.',
    });
    const failure = createTauriSources().searchImages('lake', 1);
    await expect(failure).rejects.toBeInstanceOf(StorageError);
    await expect(failure).rejects.toMatchObject({
      code: 'busy',
      message: 'Openverse is busy. Try again in a minute.',
    });
  });
});

describe('thumbnail', () => {
  it.each([
    ['PNG', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0], 'image/png'],
    ['JPEG', [0xff, 0xd8, 0xff, 0xe0, 0], 'image/jpeg'],
    ['WebP', [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0], 'image/webp'],
    ['anything else', [1, 2, 3], 'image/jpeg'],
  ])('wraps the bytes of a %s thumbnail in a Blob of its type', async (_name, bytes, type) => {
    invoke.mockResolvedValue(new Uint8Array(bytes).buffer);
    const blob = await createTauriSources().thumbnail('https://thumb.wikimedia.org/a.jpg');
    expect(invoke).toHaveBeenCalledWith('image_thumbnail', {
      url: 'https://thumb.wikimedia.org/a.jpg',
    });
    expect(blob.type).toBe(type);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array(bytes));
  });

  it('reads a body that arrives as an array of numbers, as on Android', async () => {
    invoke.mockResolvedValue([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const blob = await createTauriSources().thumbnail('https://example.org/t.png');
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBe(8);
  });

  it('turns a rejection into a StorageError', async () => {
    invoke.mockRejectedValue({ code: 'network', message: 'The site could not be reached.' });
    await expect(createTauriSources().thumbnail('https://example.org/t.png')).rejects.toMatchObject(
      { code: 'network' },
    );
  });
});

describe('automationOrigin', () => {
  it('asks automation_origin and gives the origin the core reports', async () => {
    invoke.mockResolvedValue('http://127.0.0.1:8123');
    expect(await createTauriSources().automationOrigin()).toBe('http://127.0.0.1:8123');
    expect(invoke).toHaveBeenCalledWith('automation_origin', {});
  });

  it('gives null when the core has no automation origin', async () => {
    invoke.mockResolvedValue(null);
    expect(await createTauriSources().automationOrigin()).toBeNull();
  });
});
