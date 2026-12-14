import { describe, expect, it } from 'vitest';
import { createMemorySources } from './memorySources';
import type { ImageResult, ImageSearchPage } from './sources';

/** One search result, with a made-up id. */
function result(id: string): ImageResult {
  return {
    source: 'openverse',
    id,
    title: `Lake ${id}`,
    creator: null,
    licence: 'CC0 1.0',
    credit: 'CC0 1.0',
    attribution: `"Lake ${id}". Licence: CC0 1.0. Source: https://example.org/${id}`,
    landingUrl: `https://example.org/${id}`,
    thumbnailUrl: `https://example.org/${id}/thumb.jpg`,
    width: 640,
    height: 480,
    pick: { kind: 'openverse', url: `https://example.org/${id}.jpg` },
  };
}

describe('createMemorySources', () => {
  it('answers page n with pages[n - 1], nothing past the end, and records each search', async () => {
    const pages: ImageSearchPage[] = [
      { results: [result('a')], more: true, problems: [] },
      { results: [result('b')], more: false, problems: ['Openverse is busy.'] },
    ];
    const sources = createMemorySources({ pages });
    expect(await sources.searchImages('lake', 1)).toEqual(pages[0]);
    expect(await sources.searchImages('lake', 2)).toEqual(pages[1]);
    expect(await sources.searchImages('lake', 3)).toEqual({
      results: [],
      more: false,
      problems: [],
    });
    expect(sources.searches).toEqual([
      { query: 'lake', page: 1 },
      { query: 'lake', page: 2 },
      { query: 'lake', page: 3 },
    ]);
  });

  it('rejects every search with the given message', async () => {
    const sources = createMemorySources({ fail: 'The image search could not be reached.' });
    await expect(sources.searchImages('lake', 1)).rejects.toThrow(
      'The image search could not be reached.',
    );
    expect(sources.searches).toEqual([{ query: 'lake', page: 1 }]);
  });

  it('gives a 1 by 1 PNG as every thumbnail by default', async () => {
    const blob = await createMemorySources().thumbnail('https://example.org/a.jpg');
    expect(blob.type).toBe('image/png');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // The IHDR chunk's width and height, big-endian, at bytes 16 to 23.
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([1, 1]);
  });

  it('gives the given thumbnail', async () => {
    const thumbnail = new Blob(['x'], { type: 'image/jpeg' });
    expect(await createMemorySources({ thumbnail }).thumbnail('https://example.org/a')).toBe(
      thumbnail,
    );
  });

  it('has no automation origin unless one is given', async () => {
    expect(await createMemorySources().automationOrigin()).toBeNull();
    expect(
      await createMemorySources({ automationOrigin: 'http://127.0.0.1:8123' }).automationOrigin(),
    ).toBe('http://127.0.0.1:8123');
  });
});
