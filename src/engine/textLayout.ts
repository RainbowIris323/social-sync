import type { Rect } from '../project/geometry';

/**
 * Wraps text into lines no wider than a width. Lines break at typed line breaks and between
 * words; a word wider than the width stays whole on a line of its own.
 *
 * @param text - The text as typed.
 * @param maxWidth - The widest a line may be, in the units `measure` returns.
 * @param measure - Measures the width of a line.
 * @returns The lines, at least one (empty for empty text).
 */
export function wrapText(
  text: string,
  maxWidth: number,
  measure: (line: string) => number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(' ').filter((word) => word !== '');
    let line = '';
    for (const word of words) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (line !== '' && measure(candidate) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}

/**
 * Finds the box that wrapped text and its padding take up, centred on a point. The box is
 * unrotated: a preset's tilt is applied only when painting.
 *
 * @param lines - The lines, from `wrapText`.
 * @param font - The font size in pixels and the line height as a multiple of it.
 * @param padding - The space between the text and the box's edges, in pixels.
 * @param center - The centre of the box.
 * @param measure - Measures the width of a line.
 * @returns The box: the widest line plus padding across, the lines plus padding down.
 */
export function textBox(
  lines: readonly string[],
  font: { size: number; lineHeight: number },
  padding: { x: number; y: number },
  center: { x: number; y: number },
  measure: (line: string) => number,
): Rect {
  const widest = lines.reduce((most, line) => Math.max(most, measure(line)), 0);
  const width = widest + 2 * padding.x;
  const height = lines.length * font.size * font.lineHeight + 2 * padding.y;
  return { x: center.x - width / 2, y: center.y - height / 2, width, height };
}
