// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defined } from '../../project/testHelpers';
import { chooseFile } from './chooseFile';

/** The file inputs the chooser has put in the page. */
function inputs(): HTMLInputElement[] {
  return [...document.querySelectorAll<HTMLInputElement>('input[type=file]')];
}

/**
 * Chooses a file in an input, as the system chooser does.
 *
 * @param input - The input.
 * @param file - The file.
 */
function pick(input: HTMLInputElement, file: File): void {
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new Event('change'));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('chooseFile', () => {
  it('gives the chosen file, through one hidden input that offers the kind asked for', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const chosen = chooseFile('video');
    expect(click).toHaveBeenCalledTimes(1);
    const [input] = inputs();
    expect(input?.accept).toBe('video/*');
    const file = new File(['v'], 'take.mp4');
    pick(defined(input), file);
    expect(await chosen).toBe(file);
  });

  it('offers sound files for music, by type and by extension', () => {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    void chooseFile('audio');
    expect(defined(inputs()[0]).accept).toBe('audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac');
  });

  it('gives null when the person cancels', async () => {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const chosen = chooseFile('image');
    inputs()[0]?.dispatchEvent(new Event('cancel'));
    expect(await chosen).toBeNull();
  });

  it('settles an abandoned pick with null when a new one starts, and reuses its input', async () => {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    // A web view that never sends "cancel": the first pick is left open.
    const first = chooseFile('video');
    const second = chooseFile('image');
    expect(await first).toBeNull();
    expect(inputs()).toHaveLength(1);
    const [input] = inputs();
    expect(input?.accept).toBe('image/png,image/jpeg,image/webp');
    const file = new File(['i'], 'card.png');
    pick(defined(input), file);
    expect(await second).toBe(file);
    // A third pick still works after the second has settled.
    const third = chooseFile('visual');
    pick(defined(inputs()[0]), file);
    expect(await third).toBe(file);
    expect(inputs()).toHaveLength(1);
  });
});
