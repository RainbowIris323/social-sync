// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TextItem } from '../../../project/schema';
import { textBoxOf } from './measure';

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

afterEach(() => {
  vi.restoreAllMocks();
});

describe('textBoxOf', () => {
  it('fails loudly where there is no 2D context, rather than guess a box', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(() => textBoxOf(item)).toThrow(/2D/);
  });

  it('measures with the painter: padding round the widest line, centred on the item', () => {
    const measureText = vi.fn((line: string) => ({ width: line.length * 10 }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      save: vi.fn(),
      restore: vi.fn(),
      measureText,
      font: '',
    } as unknown as CanvasRenderingContext2D);
    const box = textBoxOf(item);
    expect(box.width).toBeCloseTo(50 + 54, 9);
    expect(box.height).toBeCloseTo(67 * 1.02 + 20, 9);
    expect(box.x + box.width / 2).toBeCloseTo(540, 9);
    expect(box.y + box.height / 2).toBeCloseTo(820, 9);
    // Twice the size, twice the padding and font; the stub's width does not follow the font.
    expect(textBoxOf({ ...item, scale: 2 }).height).toBeCloseTo(2 * (67 * 1.02 + 20), 9);
  });
});
