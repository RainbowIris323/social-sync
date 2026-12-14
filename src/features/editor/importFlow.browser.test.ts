import { describe, expect, it, vi } from 'vitest';
import { simAccess } from '../../../tests/support/simAccess';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { importMedia } from './importFlow';

/**
 * Loads a fixture as a file, through the asset simulator.
 *
 * @param name - The fixture's file name.
 * @param type - Its MIME type.
 * @returns The file.
 */
async function fixtureFile(name: string, type: string): Promise<File> {
  // Through the simulator's ranged reads, as other tests do: its request log is shared.
  const access = await simAccess(name);
  const bytes = await access.read(0, access.sizeBytes);
  return new File([bytes as BlobPart], name, { type });
}

describe('importMedia with a real music file', () => {
  it('imports an MP3 as a 5 s audio entry, copied in', async () => {
    const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
    const copy = vi.spyOn(storage, 'copyMedia');
    const outcome = await importMedia({
      storage,
      projectId: 'p1',
      role: 'music',
      accept: 'audio',
      file: await fixtureFile('music.mp3', 'audio/mpeg'),
    });
    expect(outcome).toMatchObject({
      ok: true,
      media: {
        kind: 'audio',
        name: 'music.mp3',
        hasAudio: true,
        codedSize: { width: 1, height: 1 },
      },
    });
    if (outcome.ok !== true) {
      throw new Error('The import failed.');
    }
    expect(outcome.media.durationSeconds).toBeCloseTo(5, 1);
    expect(copy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['music-art.mp3', 'audio/mpeg'],
    ['tone.wav', 'audio/wav'],
  ])('imports %s as a 2 s audio entry', async (name, type) => {
    const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
    const outcome = await importMedia({
      storage,
      projectId: 'p1',
      role: 'music',
      accept: 'audio',
      file: await fixtureFile(name, type),
    });
    expect(outcome).toMatchObject({
      ok: true,
      media: { kind: 'audio', name, hasAudio: true, codedSize: { width: 1, height: 1 } },
    });
    if (outcome.ok !== true) {
      throw new Error('The import failed.');
    }
    expect(outcome.media.durationSeconds).toBeCloseTo(2, 1);
  });

  it('refuses a video that has no sound without copying it', async () => {
    const storage = createMemoryStorage({ urlFor: (file) => `blob:${file.name}` });
    const copy = vi.spyOn(storage, 'copyMedia');
    const outcome = await importMedia({
      storage,
      projectId: 'p1',
      role: 'music',
      accept: 'audio',
      file: await fixtureFile('bands.mp4', 'video/mp4'),
    });
    expect(copy).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      ok: false,
      message: 'This file has no sound in it. Choose a music file.',
    });
  });
});
