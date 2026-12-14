// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openBlobInput } from '../../engine/mediaSource';
import { type MediaProbe, probeVideo } from '../../engine/probe';
import { createMemorySources } from '../../platform/memorySources';
import { createMemoryStorage } from '../../platform/memoryStorage';
import { sampleProject } from '../../project/sampleProject';
import { EditorContext } from './EditorContext';
import type { EditorHandle } from './useEditor';
import { useMediaImport } from './useMediaImport';

vi.mock('../../engine/mediaSource', () => ({
  openBlobInput: vi.fn(),
  openMediaInput: vi.fn(),
  readMediaBlob: vi.fn(),
}));
vi.mock('../../engine/probe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/probe')>()),
  probeVideo: vi.fn(),
}));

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

beforeEach(() => {
  vi.mocked(openBlobInput).mockReturnValue({ dispose: vi.fn() } as unknown as ReturnType<
    typeof openBlobInput
  >);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useMediaImport', () => {
  it('imports a pasted or dropped file by copying it, one at a time', async () => {
    let finishProbe: (probe: MediaProbe) => void = () => undefined;
    vi.mocked(probeVideo).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishProbe = resolve;
        }),
    );
    const storage = createMemoryStorage({ mode: 'link', urlFor: (file) => `blob:${file.name}` });
    const pick = vi.spyOn(storage, 'pickMedia');
    const editor = {
      project: sampleProject(),
      storage,
      sources: createMemorySources(),
    } as unknown as EditorHandle;
    const onImported = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <EditorContext.Provider value={editor}>{children}</EditorContext.Provider>
    );
    const { result } = renderHook(
      () => useMediaImport({ role: 'overlay', accept: 'visual', onImported }),
      { wrapper },
    );

    let started: boolean[] = [];
    act(() => {
      started = [result.current.importFile(new File(['v'], 'dropped.mp4', { type: 'video/mp4' }))];
    });
    expect(result.current.importing).toEqual({ fraction: 0, what: 'video' });
    act(() => {
      // Ignored: an import is running.
      started.push(result.current.importFile(new File(['w'], 'second.mp4', { type: 'video/mp4' })));
    });
    expect(started).toEqual([true, false]);
    await act(async () => {
      finishProbe(VIDEO);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.importing).toBeNull();
    });
    expect(onImported).toHaveBeenCalledTimes(1);
    expect(onImported.mock.calls[0]).toMatchObject([
      { name: 'dropped.mp4', storage: { kind: 'stored' } },
      [],
    ]);
    expect(probeVideo).toHaveBeenCalledTimes(1);
    expect(pick).not.toHaveBeenCalled();
  });
});
