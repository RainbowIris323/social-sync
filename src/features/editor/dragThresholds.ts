/**
 * How far a body drag must go before it counts as a drag and not a tap, in CSS pixels: a little
 * under the touch slop of Android (8 dp) and iOS (about 10 pt), so a tap that wobbles is a tap.
 */
export const DRAG_THRESHOLD = 8;

/** How far a press on a trim or resize handle must go before it counts as a drag, in CSS pixels. */
export const HANDLE_THRESHOLD = 4;
