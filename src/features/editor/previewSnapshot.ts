import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { PreviewPlayer, PreviewSnapshot } from '../../engine/previewPlayer';

/** The snapshot before there is a player. */
const IDLE: PreviewSnapshot = { time: 0, duration: 0, playing: false, waiting: false };

/** A subscription that never calls back, for when there is no player. */
const noSubscribe = (): (() => void) => () => undefined;

/**
 * The preview's state on every change, including each frame's playhead while it plays. Only the
 * small components that must follow the playhead frame by frame use it (the time readout, the
 * playhead line and the timeline's follow-scroll), so that a frame re-renders them and nothing else.
 *
 * @param player - The editor's player, `useEditorContext().player`.
 * @returns The current snapshot.
 */
export function usePreviewSnapshot(player: PreviewPlayer): PreviewSnapshot {
  const subscribe = useCallback((listener: () => void) => player.subscribe(listener), [player]);
  const getSnapshot = useCallback(() => player.getSnapshot(), [player]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

/**
 * The preview's state without the frame-by-frame playhead: it changes when playback starts, stops
 * or waits, when the length changes, and when the playhead moves while paused (a seek), but not as
 * the playhead advances during playback. While playing, its `time` is where that last change left
 * it. This is the editor handle's `preview`.
 *
 * @param player - The player, or `null` before there is one.
 * @returns The snapshot.
 */
export function useSteadyPreview(player: PreviewPlayer | null): PreviewSnapshot {
  const last = useRef<PreviewSnapshot>(IDLE);
  const subscribe = useCallback(
    (listener: () => void) => (player ? player.subscribe(listener) : noSubscribe()),
    [player],
  );
  const getSnapshot = useCallback((): PreviewSnapshot => {
    if (!player) {
      return IDLE;
    }
    const next = player.getSnapshot();
    const previous = last.current;
    const onlyPlayheadAdvanced =
      next.playing &&
      previous.playing &&
      next.waiting === previous.waiting &&
      next.duration === previous.duration;
    if (!onlyPlayheadAdvanced && next !== previous) {
      last.current = next;
    }
    return last.current;
  }, [player]);
  return useSyncExternalStore(subscribe, getSnapshot);
}
