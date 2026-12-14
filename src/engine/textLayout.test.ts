import { describe, expect, it } from 'vitest';
import { textBox, wrapText } from './textLayout';

/**
 * Measures a line at 10 px per character.
 *
 * @param line - The line.
 * @returns Its width.
 */
const measure = (line: string): number => line.length * 10;

describe('wrapText', () => {
  it('breaks between words to fit the width', () => {
    expect(wrapText('one two three', 70, measure)).toEqual(['one two', 'three']);
  });

  it('breaks at a typed line break', () => {
    expect(wrapText('a\nb', 500, measure)).toEqual(['a', 'b']);
  });

  it('leaves a word wider than the width unbroken on its own line', () => {
    expect(wrapText('supercalifragilistic', 50, measure)).toEqual(['supercalifragilistic']);
  });

  it('gives one empty line for empty text', () => {
    expect(wrapText('', 100, measure)).toEqual(['']);
  });
});

describe('textBox', () => {
  it('centres the lines and their padding on the centre', () => {
    expect(
      textBox(
        ['one two', 'three'],
        { size: 50, lineHeight: 1.2 },
        { x: 20, y: 10 },
        { x: 540, y: 660 },
        measure,
      ),
    ).toEqual({ x: 485, y: 590, width: 110, height: 140 });
  });
});
