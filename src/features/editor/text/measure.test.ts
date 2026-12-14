// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TextItem } from '../../../project/schema';
import { resetMeasuringContext, textBoxOf } from './measure';

const item: TextItem = {
  id: 't',
  role: 'text',
  text: 'hello',
  start: 0,
  end: 3,
  center: { x: 540, y: 820 },
  scale: 1,
  styleId: 'tape',
};

beforeEach(() => {
  resetMeasuringContext();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A context that measures 10 canvas pixels a character. */
const stubContext = {
  save: vi.fn(),
  restore: vi.fn(),
  measureText: (line: string) => ({ width: line.length * 10 }),
  font: '',
} as unknown as CanvasRenderingContext2D;

describe('textBoxOf', () => {
  it('fails loudly where there is no 2D context, rather than guess a box', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(() => textBoxOf(item)).toThrow(/2D/);
  });

  it('measures with the painter: padding round the widest line, centred on the item', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(stubContext);
    const box = textBoxOf(item);
    expect(box.width).toBeCloseTo(50 + 54, 9);
    expect(box.height).toBeCloseTo(67 * 1.02 + 20, 9);
    expect(box.x + box.width / 2).toBeCloseTo(540, 9);
    expect(box.y + box.height / 2).toBeCloseTo(820, 9);
    // Twice the size, twice the padding and font; the stub's width does not follow the font.
    expect(textBoxOf({ ...item, scale: 2 }).height).toBeCloseTo(2 * (67 * 1.02 + 20), 9);
  });

  it('measures on an OffscreenCanvas where there is one, and keeps its context', () => {
    const getContext = vi.fn(() => stubContext);
    const created = vi.fn();
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(...args: number[]) {
          created(...args);
        }
        getContext = getContext;
      },
    );
    const element = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    expect(textBoxOf(item).width).toBeCloseTo(104, 9);
    textBoxOf(item);
    expect(created).toHaveBeenCalledTimes(1);
    expect(getContext).toHaveBeenCalledWith('2d');
    expect(element).not.toHaveBeenCalled();
  });

  it('does not keep a context from before it was reset', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(stubContext);
    textBoxOf(item);
    resetMeasuringContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(() => textBoxOf(item)).toThrow(/2D/);
  });
});
