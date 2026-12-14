import { type JSX, useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../common/Icon';

/** How long "Copied" and "Select and copy" show before the button says "Copy" again, in ms. */
const RESET_MS = 2200;

/**
 * The description to post with the video: a "Copy" button, the text and its length. If the
 * clipboard refuses, the text is selected so the person can copy it by hand.
 *
 * @param props - The text.
 * @returns The block.
 */
export function DescriptionBlock(props: { text: string }): JSX.Element {
  const { text } = props;
  const headingId = useId();
  const textRef = useRef<HTMLPreElement>(null);
  const [label, setLabel] = useState<'Copy' | 'Copied' | 'Select and copy'>('Copy');

  // Back to "Copy" after a while; clearing the timer on unmount and on the next press.
  useEffect(() => {
    if (label === 'Copy') {
      return undefined;
    }
    const timer = setTimeout(() => {
      setLabel('Copy');
    }, RESET_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [label]);

  /** Copies the text, or selects it when the clipboard refuses. */
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setLabel('Copied');
    } catch {
      const node = textRef.current;
      if (node) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setLabel('Select and copy');
    }
  }

  return (
    <section className="desc" aria-labelledby={headingId}>
      <div className="desc-h">
        <b id={headingId}>Description</b>
        <button
          type="button"
          className="btn sec"
          onClick={() => {
            void copy();
          }}
        >
          <Icon name="copy" />
          {label}
        </button>
      </div>
      <pre ref={textRef}>{text}</pre>
      <div className="ccount">{`${String(text.length)} characters`}</div>
    </section>
  );
}
