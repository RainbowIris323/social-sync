// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dragBeganInPage, installDropGuard, takesText } from './dropGuard';

const png = new File(['p'], 'a.png', { type: 'image/png' });

/** What a drag carries, as a web view lists it (jsdom has no DataTransfer). */
function carrying(files: File[], text = ''): DataTransfer {
  return {
    // While dragging over, a web view lists the kinds only; the files show on the drop.
    files,
    types: [...(files.length > 0 ? ['Files'] : []), ...(text === '' ? [] : ['text/plain'])],
    items: [],
    dropEffect: 'move',
  } as unknown as DataTransfer;
}

/**
 * Sends a drag event from an element, as the web view would.
 *
 * @returns The event, to see whether its default was prevented.
 */
function send(target: Element, type: 'dragover' | 'drop', data: DataTransfer): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: data });
  target.dispatchEvent(event);
  return event;
}

/** Adds an element to the page. */
function add<T extends HTMLElement>(element: T): T {
  document.body.append(element);
  return element;
}

let remove: () => void = () => undefined;

beforeEach(() => {
  remove = installDropGuard();
});

afterEach(() => {
  remove();
  document.body.replaceChildren();
});

describe('takesText', () => {
  it('knows the fields that take text', () => {
    const slider = document.createElement('input');
    slider.type = 'range';
    expect(takesText(document.createElement('input'))).toBe(true);
    expect(takesText(document.createElement('textarea'))).toBe(true);
    expect(takesText(slider)).toBe(false);
    expect(takesText(document.body)).toBe(false);
    expect(takesText(null)).toBe(false);
  });
});

describe('installDropGuard', () => {
  it('keeps a dropped file from opening in place of the app, with a copy cursor', () => {
    const over = carrying([png]);
    expect(send(document.body, 'dragover', over).defaultPrevented).toBe(true);
    expect(over.dropEffect).toBe('copy');
    expect(send(document.body, 'drop', carrying([png])).defaultPrevented).toBe(true);
  });

  it('reads the kinds of data while dragging over, when the files are not listed yet', () => {
    const over = carrying([]);
    Object.defineProperty(over, 'types', { value: ['Files'] });
    expect(send(document.body, 'dragover', over).defaultPrevented).toBe(true);
    expect(over.dropEffect).toBe('copy');
  });

  it('keeps dragged text or a link from opening outside a text field, and says it cannot drop', () => {
    const button = add(document.createElement('button'));
    const over = carrying([], 'https://example.com/');
    expect(send(button, 'dragover', over).defaultPrevented).toBe(true);
    expect(over.dropEffect).toBe('none');
    expect(send(button, 'drop', carrying([], 'https://example.com/')).defaultPrevented).toBe(true);
    // A slider takes no text either.
    const slider = add(document.createElement('input'));
    slider.type = 'range';
    expect(send(slider, 'drop', carrying([], 'text')).defaultPrevented).toBe(true);
  });

  it('leaves dragged text to a text field', () => {
    const input = add(document.createElement('input'));
    const area = add(document.createElement('textarea'));
    const editable = add(document.createElement('div'));
    editable.setAttribute('contenteditable', 'true');
    const inside = editable.appendChild(document.createElement('span'));
    for (const target of [input, area, editable, inside]) {
      const over = carrying([], 'hello');
      expect(send(target, 'dragover', over).defaultPrevented).toBe(false);
      expect(over.dropEffect).toBe('move');
      expect(send(target, 'drop', carrying([], 'hello')).defaultPrevented).toBe(false);
    }
  });

  it('still keeps a file dropped on a text field from opening', () => {
    const input = add(document.createElement('input'));
    expect(send(input, 'dragover', carrying([png])).defaultPrevented).toBe(true);
    expect(send(input, 'drop', carrying([png])).defaultPrevented).toBe(true);
  });

  it('notes a drag that begins in the page until it ends, and still prevents its drop', () => {
    const picture = add(document.createElement('img'));
    expect(dragBeganInPage()).toBe(false);
    picture.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    expect(dragBeganInPage()).toBe(true);
    expect(send(document.body, 'drop', carrying([png])).defaultPrevented).toBe(true);
    picture.dispatchEvent(new Event('dragend', { bubbles: true }));
    expect(dragBeganInPage()).toBe(false);
  });

  it('forgets a drag from the page just after its drop', async () => {
    const picture = add(document.createElement('img'));
    picture.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    send(document.body, 'drop', carrying([png]));
    expect(dragBeganInPage()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dragBeganInPage()).toBe(false);
  });

  it('can be removed', () => {
    remove();
    expect(send(document.body, 'drop', carrying([png])).defaultPrevented).toBe(false);
  });
});
