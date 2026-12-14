import { vi, type Mock } from 'vitest';
import type { PreviewPlayer, PreviewSnapshot } from '../../src/engine/previewPlayer';
import type { Project } from '../../src/project/schema';
import { totalDuration } from '../../src/project/timeline';

/**
 * The fake player: a preview player whose methods are mocks, held as properties so that tests can
 * read them off the object.
 */
export interface FakePlayer extends PreviewPlayer {
  attach: Mock<PreviewPlayer['attach']>;
  setProject: Mock<PreviewPlayer['setProject']>;
  setSources: Mock<PreviewPlayer['setSources']>;
  play: Mock<PreviewPlayer['play']>;
  pause: Mock<PreviewPlayer['pause']>;
  seek: Mock<PreviewPlayer['seek']>;
  dispose: Mock<PreviewPlayer['dispose']>;
  /**
   * Moves the playhead as a playing player does on each animation frame, and tells the listeners.
   *
   * @param time - The new playhead, in seconds.
   */
  advance: (time: number) => void;
}

/**
 * Makes a stand-in for the preview player, for jsdom tests where no video plays. Its methods are
 * mocks; `play`, `pause`, `seek` and `setProject` update the snapshot and tell the listeners, as
 * the real player does, and `advance` stands in for the frames of playback.
 *
 * @returns The fake player.
 */
export function fakePlayer(): FakePlayer {
  let snapshot: PreviewSnapshot = { time: 0, duration: 0, playing: false, waiting: false };
  const listeners = new Set<() => void>();
  const update = (patch: Partial<PreviewSnapshot>): void => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of [...listeners]) {
      listener();
    }
  };
  return {
    attach: vi.fn(),
    setProject: vi.fn((project: Project) => {
      update({ duration: totalDuration(project.segments) });
    }),
    setSources: vi.fn(),
    play: vi.fn(() => {
      update({ playing: true });
      return Promise.resolve();
    }),
    pause: vi.fn(() => {
      update({ playing: false });
    }),
    seek: vi.fn((time: number) => {
      update({ time });
    }),
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: vi.fn(),
    advance: (time: number) => {
      update({ time });
    },
  };
}
