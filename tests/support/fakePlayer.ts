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
  setAccess: Mock<PreviewPlayer['setAccess']>;
  play: Mock<PreviewPlayer['play']>;
  pause: Mock<PreviewPlayer['pause']>;
  seek: Mock<PreviewPlayer['seek']>;
  dispose: Mock<PreviewPlayer['dispose']>;
  onSourceError: Mock<PreviewPlayer['onSourceError']>;
  onSoundError: Mock<PreviewPlayer['onSoundError']>;
  /**
   * Moves the playhead as a playing player does on each animation frame, and tells the listeners.
   *
   * @param time - The new playhead, in seconds.
   */
  advance: (time: number) => void;
  /**
   * Stops as a playing player does at the end of the timeline: the playhead at the end, no longer
   * playing, and the listeners told; `pause` is not called.
   */
  stopAtEnd: () => void;
  /**
   * Tells the source-error listeners that a media's video stopped playing, as the real player does
   * on a `<video>` element's `error` event.
   *
   * @param mediaId - The media.
   * @param message - Why, as a sentence.
   */
  failSource: (mediaId: string, message: string) => void;
  /**
   * Tells the sound-error listeners of a problem with the preview's sound, as the real player
   * does when its sound cannot start or stops, or the device refuses to start the clip.
   *
   * @param message - The problem, as a sentence.
   */
  failSound: (message: string) => void;
}

/**
 * Makes a stand-in for the preview player, for jsdom tests where no video plays. Its methods are
 * mocks; `play`, `pause`, `seek` and `setProject` update the snapshot and tell the listeners, as
 * the real player does, `advance` and `stopAtEnd` stand in for the frames of playback,
 * `failSource` for a `<video>` that stops playing and `failSound` for a problem with the sound.
 *
 * @returns The fake player.
 */
export function fakePlayer(): FakePlayer {
  let snapshot: PreviewSnapshot = { time: 0, duration: 0, playing: false, waiting: false };
  const listeners = new Set<() => void>();
  const sourceErrorListeners = new Set<(mediaId: string, message: string) => void>();
  const soundErrorListeners = new Set<(message: string) => void>();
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
    setAccess: vi.fn(),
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
    onSourceError: vi.fn((listener: (mediaId: string, message: string) => void) => {
      sourceErrorListeners.add(listener);
      return () => {
        sourceErrorListeners.delete(listener);
      };
    }),
    onSoundError: vi.fn((listener: (message: string) => void) => {
      soundErrorListeners.add(listener);
      return () => {
        soundErrorListeners.delete(listener);
      };
    }),
    advance: (time: number) => {
      update({ time });
    },
    stopAtEnd: () => {
      update({ time: snapshot.duration, playing: false });
    },
    failSource: (mediaId: string, message: string) => {
      for (const listener of [...sourceErrorListeners]) {
        listener(mediaId, message);
      }
    },
    failSound: (message: string) => {
      for (const listener of [...soundErrorListeners]) {
        listener(message);
      }
    },
  };
}
