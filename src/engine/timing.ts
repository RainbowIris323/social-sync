/**
 * Returns the number of frames in a duration, rounded to the nearest whole frame.
 *
 * @param durationSeconds - The duration in seconds.
 * @param fps - The frame rate in frames per second.
 * @returns The frame count.
 */
export function frameCount(durationSeconds: number, fps: number): number {
  return Math.round(durationSeconds * fps);
}

/**
 * Returns the timestamp at which a frame starts.
 *
 * @param index - The zero-based frame index.
 * @param fps - The frame rate in frames per second.
 * @returns The time in seconds.
 */
export function frameTime(index: number, fps: number): number {
  return index / fps;
}

/**
 * Works out how much source audio to copy and how much silence to append so that
 * audio fills a clip exactly. A negative or non-finite source length counts as zero.
 *
 * @param sourceSeconds - The length of the source audio in seconds.
 * @param clipSeconds - The length of the clip in seconds.
 * @returns The seconds of source audio to copy and the seconds of silence to pad with.
 */
export function audioWindow(
  sourceSeconds: number,
  clipSeconds: number,
): { copySeconds: number; padSeconds: number } {
  const source = Number.isFinite(sourceSeconds) && sourceSeconds > 0 ? sourceSeconds : 0;
  const clip = Math.max(0, clipSeconds);
  const copySeconds = Math.min(source, clip);
  return { copySeconds, padSeconds: clip - copySeconds };
}
