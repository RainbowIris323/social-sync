/** The weekday names, Sunday first, as `Date.getDay` numbers them. */
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The month names, January first. */
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The fewest pixels a second of the timeline takes, as in the mockup. */
const MIN_PX_PER_SECOND = 24;

/**
 * Formats a time on the timeline to the tenth of a second, as the transport and clip names show it.
 *
 * @param seconds - The time, in seconds.
 * @returns For example `0:07.4` for 7.4 or `1:12.0` for 72.04.
 */
export function formatTime(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths - minutes * 600) / 10;
  return `${String(minutes)}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`;
}

/**
 * Formats a length in whole seconds, as the projects list and the ruler show it.
 *
 * @param seconds - The length, in seconds.
 * @returns For example `0:38` for 38.
 */
export function formatDuration(seconds: number): string {
  const whole = Math.round(Math.max(0, seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole - minutes * 60;
  return `${String(minutes)}:${rest < 10 ? '0' : ''}${String(rest)}`;
}

/**
 * Counts a unit, singular for one.
 *
 * @param count - The count.
 * @param unit - The unit, singular.
 * @returns For example `1 minute` or `12 minutes`.
 */
function plural(count: number, unit: string): string {
  return `${String(count)} ${unit}${count === 1 ? '' : 's'}`;
}

/**
 * Returns the start of a time's calendar day, in local time.
 *
 * @param time - The time, in milliseconds since 1970.
 * @returns Midnight of that day, in milliseconds since 1970.
 */
function startOfDay(time: number): number {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * Says when a project was last edited, in local time: "edited just now" under a minute, then
 * minutes, then hours the same calendar day, "yesterday", the weekday within the six days before
 * that, and otherwise the day and month.
 *
 * @param updatedAt - When it was edited, in milliseconds since 1970.
 * @param now - The current time, in milliseconds since 1970.
 * @returns For example `edited 12 minutes ago`, `edited Tuesday` or `edited 6 December`.
 */
export function editedLabel(updatedAt: number, now: number): string {
  const elapsed = now - updatedAt;
  if (elapsed < MINUTE_MS) {
    return 'edited just now';
  }
  if (elapsed < HOUR_MS) {
    return `edited ${plural(Math.floor(elapsed / MINUTE_MS), 'minute')} ago`;
  }
  // Rounded, so a day of 23 or 25 hours at a daylight-saving change still counts as one.
  const days = Math.round((startOfDay(now) - startOfDay(updatedAt)) / DAY_MS);
  if (days <= 0) {
    return `edited ${plural(Math.floor(elapsed / HOUR_MS), 'hour')} ago`;
  }
  if (days === 1) {
    return 'edited yesterday';
  }
  const date = new Date(updatedAt);
  if (days <= 7) {
    return `edited ${WEEKDAYS[date.getDay()] ?? ''}`;
  }
  return `edited ${String(date.getDate())} ${MONTHS[date.getMonth()] ?? ''}`;
}

/**
 * The timeline's scale: the whole timeline fits the available width, but a second never takes
 * fewer than 24 pixels, as in the mockup.
 *
 * @param availableWidth - The width the clips may take, in CSS pixels.
 * @param duration - The timeline's length, in seconds.
 * @returns Pixels per second.
 */
export function pxPerSecond(availableWidth: number, duration: number): number {
  if (duration <= 0) {
    return MIN_PX_PER_SECOND;
  }
  return Math.max(MIN_PX_PER_SECOND, availableWidth / duration);
}
