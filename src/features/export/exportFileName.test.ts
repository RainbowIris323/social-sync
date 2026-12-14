import { describe, expect, it } from 'vitest';
import { exportFileName, exportStep } from './exportFileName';

describe('exportFileName', () => {
  it('replaces forbidden characters with spaces and collapses runs', () => {
    expect(exportFileName('My: Short/1')).toBe('My Short 1.mp4');
  });

  it('replaces control characters too', () => {
    expect(exportFileName('a\u0000b\tc')).toBe('a b c.mp4');
  });

  it('falls back when nothing is left', () => {
    expect(exportFileName('   ')).toBe('Social Sync video.mp4');
    expect(exportFileName('???')).toBe('Social Sync video.mp4');
  });

  it('keeps at most 80 characters of the name', () => {
    expect(exportFileName('x'.repeat(200))).toHaveLength(84);
  });

  it('trims after cutting', () => {
    expect(exportFileName(`${'x'.repeat(79)} y`)).toBe(`${'x'.repeat(79)}.mp4`);
  });
});

describe('exportStep', () => {
  it('maps the stages to the three steps', () => {
    expect(exportStep('checking the device')).toBe(0);
    expect(exportStep('loading the AAC encoder')).toBe(0);
    expect(exportStep('opening inputs')).toBe(0);
    expect(exportStep('encoding')).toBe(1);
    expect(exportStep('finalising')).toBe(2);
  });
});
