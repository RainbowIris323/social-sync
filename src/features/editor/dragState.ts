/** Whether a drag on the timeline is in progress. */
let active = false;

/**
 * Records that a drag on the timeline has begun or ended. The timeline sets it, and the keyboard
 * shortcuts read it, so that a key cannot change the project in the middle of a drag. It is a
 * module value, not editor state, so a drag does not re-render anything.
 *
 * @param value - `true` while a drag is in progress.
 */
export function setTimelineDragging(value: boolean): void {
  active = value;
}

/**
 * Tells whether a drag on the timeline is in progress.
 *
 * @returns `true` between the start and the end of a drag.
 */
export function isTimelineDragging(): boolean {
  return active;
}
