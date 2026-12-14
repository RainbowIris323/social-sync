/** The size of a handle's touch area, in CSS pixels (`--tap`). */
export const TAP = 44;

/** The part of a source a range shows: its two ends, in seconds. */
export interface Part {
  start: number;
  end: number;
}

/** What limits a part: the source's length and the shortest and longest the part may be. */
export interface Limits {
  duration: number;
  minLength: number;
  maxLength: number;
}

/** Which end of the part a handle moves. */
export type Edge = 'start' | 'end';

/**
 * Rounds a time to the millisecond, so that nothing leaves a floating-point tail.
 *
 * @param seconds - The time.
 * @returns The rounded time.
 */
export function tidy(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

/**
 * Moves one end of a part, keeping the part between `minLength` and `maxLength` long and inside
 * the source.
 *
 * @param part - The part.
 * @param edge - The end to move.
 * @param to - Where that end should go, in seconds (infinite goes as far as allowed).
 * @param limits - The limits.
 * @returns The part with that end moved as far as the limits allow.
 */
export function moveEdge(part: Part, edge: Edge, to: number, limits: Limits): Part {
  const { duration, minLength, maxLength } = limits;
  if (edge === 'start') {
    const lowest = Math.max(0, part.end - maxLength);
    const highest = part.end - minLength;
    return {
      start: tidy(Math.min(Math.max(to, lowest), Math.max(lowest, highest))),
      end: part.end,
    };
  }
  const lowest = part.start + minLength;
  const highest = Math.min(duration, part.start + maxLength);
  return {
    start: part.start,
    end: tidy(Math.min(Math.max(to, lowest), Math.max(lowest, highest))),
  };
}

/**
 * Finds the lowest and highest value a handle may take now.
 *
 * @param part - The part.
 * @param edge - The handle's end.
 * @param limits - The limits.
 * @returns The two values, in seconds.
 */
export function edgeRange(part: Part, edge: Edge, limits: Limits): { low: number; high: number } {
  const { duration, minLength, maxLength } = limits;
  return edge === 'start'
    ? { low: tidy(Math.max(0, part.end - maxLength)), high: tidy(part.end - minLength) }
    : { low: tidy(part.start + minLength), high: tidy(Math.min(duration, part.start + maxLength)) };
}

/**
 * Places the two handles' touch areas. Each is `TAP` wide. When the lines are `TAP` or more apart
 * the areas are centred on them. When they are closer, each reaches toward the other by at most
 * half the distance between the lines (never past the midpoint) and extends outward for the
 * rest: Start's to the left of its line, End's to the right. So a press on a line always lands
 * on that line's handle.
 *
 * @param startX - The Start line's place, in pixels from the range's left edge.
 * @param endX - The End line's place, in pixels.
 * @returns Each area's left edge and its distance from that edge to its line, in pixels.
 */
export function handleAreas(
  startX: number,
  endX: number,
): { start: { left: number; line: number }; end: { left: number; line: number } } {
  const px = (value: number): number => Math.round(value * 100) / 100;
  const reach = Math.min(TAP / 2, Math.max(0, endX - startX) / 2);
  return {
    start: { left: px(startX - (TAP - reach)), line: px(TAP - reach) },
    end: { left: px(endX - reach), line: px(reach) },
  };
}
