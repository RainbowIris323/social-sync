import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from './storage';
import { chunkBytesFor, createTauriStorage, transportFor } from './tauriStorage';

const { invoke, convertFileSrc, FakeChannel } = vi.hoisted(() => ({
  invoke: vi.fn<(cmd: string, args?: unknown, options?: unknown) => Promise<unknown>>(),
  convertFileSrc: vi.fn((path: string) => `asset://localhost/${encodeURIComponent(path)}`),
  /** Stands in for Tauri's `Channel`: the test calls `onmessage` as the core would. */
  FakeChannel: class {
    onmessage: (message: unknown) => void = () => undefined;
  },
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke, convertFileSrc, Channel: FakeChannel }));

/** A file that fails if anything reads it whole; only its slices may be read. */
class NoWholeReadFile extends File {
  override arrayBuffer(): Promise<ArrayBuffer> {
    throw new Error('arrayBuffer() must not be called on the whole file');
  }

  override bytes(): Promise<Uint8Array<ArrayBuffer>> {
    throw new Error('bytes() must not be called on the whole file');
  }
}

const SIZE = 9_437_184;

/**
 * Returns the calls made to one command.
 *
 * @param command - The command name.
 * @returns Its calls' arguments.
 */
function callsTo(command: string): unknown[][] {
  return invoke.mock.calls.filter(([cmd]) => cmd === command);
}

/**
 * Answers the copy commands as the Rust core would.
 */
function answerCopyCommands(): void {
  invoke.mockImplementation((cmd, args) => {
    switch (cmd) {
      case 'media_import_begin':
      case 'media_import_cancel':
        return Promise.resolve(null);
      case 'media_import_append':
        return Promise.resolve((args as Uint8Array).byteLength);
      case 'media_import_finish':
        return Promise.resolve({ file: 'm1.mp4', sizeBytes: SIZE });
      default:
        return Promise.reject(new Error(`unexpected command ${cmd}`));
    }
  });
}

beforeEach(() => {
  invoke.mockReset();
  convertFileSrc.mockClear();
});

describe('copyMedia', () => {
  it('copies a large file in 4 MiB slices without reading it whole', async () => {
    answerCopyCommands();
    const file = new NoWholeReadFile([new Uint8Array(SIZE)], 'Clip.MP4');
    const progress: number[] = [];
    const storage = createTauriStorage('ios');

    const imported = await storage.copyMedia('p1', 'm1', file, {
      onProgress: (fraction) => progress.push(fraction),
    });

    expect(callsTo('media_import_begin')).toEqual([
      ['media_import_begin', { projectId: 'p1', mediaId: 'm1', fileName: 'Clip.MP4' }],
    ]);
    const appends = callsTo('media_import_append');
    expect(appends.map(([, , options]) => options)).toEqual(
      ['0', '4194304', '8388608'].map((offset) => ({
        headers: { 'x-project-id': 'p1', 'x-media-id': 'm1', 'x-offset': offset },
      })),
    );
    expect(appends.map(([, body]) => (body as Uint8Array).byteLength)).toEqual([
      4_194_304, 4_194_304, 1_048_576,
    ]);
    expect(invoke.mock.calls.at(-1)).toEqual([
      'media_import_finish',
      { projectId: 'p1', mediaId: 'm1' },
    ]);
    expect(progress.at(-1)).toBe(1);
    expect(imported).toEqual({ storage: { kind: 'stored', file: 'm1.mp4' }, name: 'Clip.MP4' });
  });

  it('cancels the copy when the signal is aborted', async () => {
    answerCopyCommands();
    const controller = new AbortController();
    const file = new NoWholeReadFile([new Uint8Array(SIZE)], 'clip.mp4');
    const storage = createTauriStorage('ios');

    const copying = storage.copyMedia('p1', 'm1', file, {
      signal: controller.signal,
      onProgress: () => {
        controller.abort();
      },
    });

    await expect(copying).rejects.toSatisfy(
      (error) => error instanceof DOMException && error.name === 'AbortError',
    );
    expect(callsTo('media_import_append')).toHaveLength(1);
    expect(callsTo('media_import_cancel')).toEqual([
      ['media_import_cancel', { projectId: 'p1', mediaId: 'm1' }],
    ]);
    expect(callsTo('media_import_finish')).toHaveLength(0);
  });

  it('cancels the copy and keeps the error when a chunk fails', async () => {
    answerCopyCommands();
    const answer = invoke.getMockImplementation();
    invoke.mockImplementation((cmd, args, options) =>
      cmd === 'media_import_append'
        ? // Tauri rejects with the command's error value, which is a plain object, not an Error.
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
          Promise.reject({ code: 'no-space', message: 'Not enough free space to copy this file.' })
        : (answer?.(cmd, args, options) ?? Promise.resolve(null)),
    );
    const storage = createTauriStorage('android');

    await expect(
      storage.copyMedia('p1', 'm1', new File([new Uint8Array(10)], 'a.mp4')),
    ).rejects.toMatchObject({ code: 'no-space' });
    expect(callsTo('media_import_cancel')).toHaveLength(1);
  });
});

describe('fetchMedia', () => {
  const FETCHED = { file: 'm1.png', name: 'card.png', kind: 'image', sizeBytes: 3000 };
  const from = { kind: 'link', url: 'https://example.com/card.png' } as const;

  /** What the core sends on the progress channel. */
  interface Progress {
    received: number;
    total: number | null;
  }

  it('fetches through media_fetch and maps progress to a fraction', async () => {
    const fractions: (number | null)[] = [];
    invoke.mockImplementation((cmd, args) => {
      if (cmd !== 'media_fetch') {
        return Promise.reject(new Error(`unexpected command ${cmd}`));
      }
      const channel = (args as { onProgress: { onmessage: (message: Progress) => void } })
        .onProgress;
      channel.onmessage({ received: 50, total: 200 });
      channel.onmessage({ received: 10, total: null });
      return Promise.resolve(FETCHED);
    });

    const fetched = await createTauriStorage('windows').fetchMedia('p1', 'm1', from, {
      onProgress: (fraction) => fractions.push(fraction),
    });

    const calls = callsTo('media_fetch');
    expect(calls).toHaveLength(1);
    const args = calls[0]?.[1] as Record<string, unknown>;
    expect(args).toMatchObject({ projectId: 'p1', mediaId: 'm1', from });
    expect(args.onProgress).toBeInstanceOf(FakeChannel);
    expect(fractions).toEqual([0.25, null]);
    expect(fetched).toEqual({
      storage: { kind: 'stored', file: 'm1.png' },
      name: 'card.png',
      kind: 'image',
    });
  });

  it('cancels the fetch in the core when the signal aborts', async () => {
    const controller = new AbortController();
    let reject: (error: unknown) => void = () => undefined;
    invoke.mockImplementation((cmd) => {
      if (cmd === 'media_fetch') {
        return new Promise((_resolve, fail) => {
          reject = fail;
        });
      }
      if (cmd === 'media_fetch_cancel') {
        reject({ code: 'cancelled', message: 'The fetch was cancelled.' });
        return Promise.resolve(null);
      }
      return Promise.reject(new Error(`unexpected command ${cmd}`));
    });

    const fetching = createTauriStorage('windows').fetchMedia('p1', 'm1', from, {
      signal: controller.signal,
    });
    controller.abort();

    await expect(fetching).rejects.toSatisfy(
      (error) => error instanceof DOMException && error.name === 'AbortError',
    );
    expect(callsTo('media_fetch_cancel')).toEqual([
      ['media_fetch_cancel', { projectId: 'p1', mediaId: 'm1' }],
    ]);
  });

  it('discards a file the core finishes fetching after the signal aborted', async () => {
    const controller = new AbortController();
    let resolve: (value: unknown) => void = () => undefined;
    invoke.mockImplementation((cmd) => {
      switch (cmd) {
        case 'media_fetch':
          return new Promise((done) => {
            resolve = done;
          });
        case 'media_fetch_cancel':
        case 'media_discard':
          return Promise.resolve(null);
        default:
          return Promise.reject(new Error(`unexpected command ${cmd}`));
      }
    });

    const fetching = createTauriStorage('windows').fetchMedia('p1', 'm1', from, {
      signal: controller.signal,
    });
    controller.abort();
    // The cancel arrived before the core recorded the fetch, so the fetch still finishes.
    resolve({ file: 'm1.png', name: 'card.png', kind: 'image', sizeBytes: 3 });

    await expect(fetching).rejects.toSatisfy(
      (error) => error instanceof DOMException && error.name === 'AbortError',
    );
    await vi.waitFor(() => {
      expect(callsTo('media_discard')).toEqual([
        ['media_discard', { projectId: 'p1', file: 'm1.png' }],
      ]);
    });
  });

  it('does not start a fetch for a signal that has already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      createTauriStorage('windows').fetchMedia('p1', 'm1', from, { signal: controller.signal }),
    ).rejects.toSatisfy((error) => error instanceof DOMException && error.name === 'AbortError');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('turns a cancelled answer into an AbortError that is true of a fetch', async () => {
    invoke.mockRejectedValue({ code: 'cancelled', message: 'The fetch was cancelled.' });
    await expect(createTauriStorage('ios').fetchMedia('p1', 'm1', from)).rejects.toSatisfy(
      (error) =>
        error instanceof DOMException &&
        error.name === 'AbortError' &&
        error.message === 'The copy or fetch was cancelled.',
    );
  });

  it('turns any other failure into a StorageError with its sentence', async () => {
    const message =
      'This link is a web page, not a file. Download the file and use "From file" instead.';
    invoke.mockRejectedValue({ code: 'refused', message });
    const failure = createTauriStorage('windows').fetchMedia('p1', 'm1', {
      kind: 'commons',
      title: 'File:Lake.jpg',
    });
    await expect(failure).rejects.toBeInstanceOf(StorageError);
    await expect(failure).rejects.toMatchObject({ code: 'refused', message });
  });
});

describe('discardMedia', () => {
  it('discards a stored file and leaves a linked one alone', async () => {
    invoke.mockResolvedValue(null);
    const storage = createTauriStorage('windows');
    await storage.discardMedia('p1', { kind: 'stored', file: 'm1.png' });
    await storage.discardMedia('p1', { kind: 'linked', path: 'D:\\clips\\talk.mp4' });
    expect(invoke.mock.calls).toEqual([['media_discard', { projectId: 'p1', file: 'm1.png' }]]);
  });

  it('rejects with the core’s error', async () => {
    invoke.mockRejectedValue({ code: 'invalid-id', message: 'The id must be 1 to 64 letters.' });
    await expect(
      createTauriStorage('windows').discardMedia('p1', { kind: 'stored', file: 'm1.png' }),
    ).rejects.toMatchObject({ code: 'invalid-id' });
  });
});

describe('platform choices', () => {
  it('copies in 1 MiB chunks on Android and 4 MiB elsewhere', () => {
    expect(chunkBytesFor('android')).toBe(1_048_576);
    expect(chunkBytesFor('ios')).toBe(4_194_304);
    expect(chunkBytesFor('windows')).toBe(4_194_304);
  });

  it('reads media over IPC on Android and by URL elsewhere', () => {
    expect(transportFor('android')).toBe('ipc');
    expect(transportFor('ios')).toBe('url');
    expect(transportFor('windows')).toBe('url');
  });

  it('links files in place on desktop and copies them on phones', () => {
    expect(createTauriStorage('windows').mode).toBe('link');
    expect(createTauriStorage('macos').mode).toBe('link');
    expect(createTauriStorage('ios').mode).toBe('copy');
    expect(createTauriStorage('android').mode).toBe('copy');
  });
});

describe('accessMedia', () => {
  const storage = { kind: 'stored', file: 'm1.mp4' } as const;

  it('returns null when the file is gone', async () => {
    invoke.mockResolvedValue({ exists: false, path: null, sizeBytes: 0 });
    expect(await createTauriStorage('windows').accessMedia('p1', storage)).toBeNull();
    expect(invoke).toHaveBeenCalledWith('media_locate', { projectId: 'p1', storage });
  });

  it('gives an asset URL and reads by IPC on Android', async () => {
    invoke.mockImplementation((cmd) =>
      cmd === 'media_locate'
        ? Promise.resolve({ exists: true, path: '/data/media/p1/m1.mp4', sizeBytes: 300 })
        : Promise.resolve(new Uint8Array([7, 8, 9]).buffer),
    );
    const access = await createTauriStorage('android').accessMedia('p1', storage);

    expect(access?.transport).toBe('ipc');
    expect(access?.sizeBytes).toBe(300);
    expect(access?.url).toBe(convertFileSrc('/data/media/p1/m1.mp4'));
    expect(await access?.read(10, 3)).toEqual(new Uint8Array([7, 8, 9]));
    expect(invoke).toHaveBeenLastCalledWith('media_read', {
      projectId: 'p1',
      storage,
      offset: 10,
      length: 3,
    });
  });

  it('reads a long range in pieces of at most 4 MiB', async () => {
    const lengths: number[] = [];
    invoke.mockImplementation((cmd, args) => {
      if (cmd === 'media_locate') {
        return Promise.resolve({ exists: true, path: '/m.mp4', sizeBytes: 10_000_000 });
      }
      const { length } = args as { length: number };
      lengths.push(length);
      return Promise.resolve(new ArrayBuffer(length));
    });
    const access = await createTauriStorage('android').accessMedia('p1', storage);

    const bytes = await access?.read(0, 5_000_000);
    expect(bytes?.byteLength).toBe(5_000_000);
    expect(lengths).toEqual([4_194_304, 805_696]);
  });
});

describe('projects', () => {
  it("turns poster paths into asset URLs versioned by the poster's modification time", async () => {
    invoke.mockResolvedValue([
      {
        id: 'p1',
        name: 'A',
        updatedAt: 5,
        durationSeconds: 3,
        posterPath: 'C:\\data\\posters\\p1.jpg',
        posterModified: 1_765_000_000_123.4,
        readable: true,
      },
      {
        id: 'p2',
        name: 'p2',
        updatedAt: 1,
        durationSeconds: 0,
        posterPath: null,
        posterModified: null,
        readable: false,
      },
    ]);
    const list = await createTauriStorage('windows').listProjects();
    expect(list).toEqual([
      {
        id: 'p1',
        name: 'A',
        updatedAt: 5,
        durationSeconds: 3,
        posterUrl: `${convertFileSrc('C:\\data\\posters\\p1.jpg')}?v=1765000000123`,
        readable: true,
      },
      { id: 'p2', name: 'p2', updatedAt: 1, durationSeconds: 0, posterUrl: null, readable: false },
    ]);
  });

  it('saves and loads project JSON', async () => {
    invoke.mockResolvedValue('{"id":"p1","name":"A"}');
    const storage = createTauriStorage('windows');
    expect(await storage.loadProject('p1')).toEqual({ id: 'p1', name: 'A' });
    await storage.saveProject('p1', { id: 'p1', name: 'B' });
    expect(invoke).toHaveBeenLastCalledWith('project_save', {
      id: 'p1',
      json: '{"id":"p1","name":"B"}',
    });
  });

  it('turns a rejected command into a StorageError with its code and message', async () => {
    invoke.mockRejectedValue({
      code: 'no-space',
      message: 'Not enough free space to copy this file.',
    });
    const failure = createTauriStorage('windows').deleteProject('p1');
    await expect(failure).rejects.toBeInstanceOf(StorageError);
    await expect(failure).rejects.toMatchObject({
      code: 'no-space',
      message: 'Not enough free space to copy this file.',
    });
  });

  it('wraps a rejection that is not a storage error as io', async () => {
    invoke.mockRejectedValue('command media_pick not found');
    await expect(createTauriStorage('windows').pickMedia('video')).rejects.toMatchObject({
      code: 'io',
      message: 'command media_pick not found',
    });
  });

  it('picks media in place as a linked file', async () => {
    invoke.mockResolvedValue({ path: 'D:\\clips\\talk.mp4', name: 'talk.mp4' });
    expect(await createTauriStorage('windows').pickMedia('video')).toEqual({
      storage: { kind: 'linked', path: 'D:\\clips\\talk.mp4' },
      name: 'talk.mp4',
    });
    expect(invoke).toHaveBeenCalledWith('media_pick', { accept: 'video' });
  });
});
