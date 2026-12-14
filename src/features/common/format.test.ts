import { describe, expect, it } from 'vitest';
import { editedLabel, formatDuration, formatTime, pxPerSecond } from './format';

// The labels use local time; the dates below are built in local time too, so the cases hold in
// any zone. The zone is fixed anyway, so that a daylight-saving change cannot fall inside a case.
process.env.TZ = 'UTC';

describe('formatTime', () => {
  it('shows minutes, seconds and tenths', () => {
    expect(formatTime(7.4)).toBe('0:07.4');
    expect(formatTime(72.04)).toBe('1:12.0');
    expect(formatTime(0)).toBe('0:00.0');
  });

  it('carries a rounded 60 seconds into the minutes', () => {
    expect(formatTime(59.96)).toBe('1:00.0');
  });
});

describe('formatDuration', () => {
  it('shows minutes and whole seconds', () => {
    expect(formatDuration(38)).toBe('0:38');
    expect(formatDuration(62.4)).toBe('1:02');
  });
});

describe('pxPerSecond', () => {
  it('fills the width, but never below 24 pixels a second', () => {
    expect(pxPerSecond(760, 38)).toBe(24);
    expect(pxPerSecond(300, 5)).toBe(60);
  });

  it('gives 24 for an empty timeline', () => {
    expect(pxPerSecond(300, 0)).toBe(24);
  });
});

describe('editedLabel', () => {
  const at = (day: number, hour: number, minute = 0, second = 0): number =>
    new Date(2026, 11, day, hour, minute, second).getTime();

  it('says "just now" under a minute', () => {
    expect(editedLabel(at(30, 15, 0, 0), at(30, 15, 0, 30))).toBe('edited just now');
  });

  it('counts minutes under an hour', () => {
    expect(editedLabel(at(30, 15, 0), at(30, 15, 12))).toBe('edited 12 minutes ago');
    expect(editedLabel(at(30, 15, 0), at(30, 15, 1))).toBe('edited 1 minute ago');
  });

  it('counts hours later the same day', () => {
    expect(editedLabel(at(30, 12), at(30, 15))).toBe('edited 3 hours ago');
    expect(editedLabel(at(30, 12), at(30, 13, 30))).toBe('edited 1 hour ago');
  });

  it('says "yesterday" for the previous calendar day', () => {
    expect(editedLabel(at(29, 23), at(30, 10))).toBe('edited yesterday');
  });

  it('names the weekday within the six days before yesterday', () => {
    // 19 December 2026 is a Saturday; four days before it is Tuesday the 15th.
    expect(editedLabel(at(15, 12), at(19, 12))).toBe('edited Tuesday');
  });

  it('gives the day and month for anything older', () => {
    expect(editedLabel(at(6, 12), at(30, 12))).toBe('edited 6 December');
  });
});
