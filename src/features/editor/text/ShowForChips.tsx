import type { JSX } from 'react';
import { type ShowFor, textRangeFor } from '../../../project/items';
import type { Project, TextItem } from '../../../project/schema';
import { EPSILON } from '../../../project/timeline';

/** The "Show for" chips, in the mockup's order. */
const CHOICES: readonly { choice: ShowFor; label: string }[] = [
  { choice: 'three-seconds', label: '3 s' },
  { choice: 'overlay-end', label: 'Until overlay ends' },
  { choice: 'whole-video', label: 'Whole video' },
];

/**
 * The "Show for" chips: shortcuts that set the text's start and end. A chip is pressed when the
 * text already has the range it would set, and "Until overlay ends" is disabled when no overlay is
 * showing where the text starts.
 *
 * @param props - The text, the project and what choosing a chip does.
 * @returns The chips.
 */
export function ShowForChips(props: {
  item: TextItem;
  project: Project;
  onChoose: (choice: ShowFor) => void;
}): JSX.Element {
  const { item, project, onChoose } = props;
  return (
    <div className="chips">
      {CHOICES.map(({ choice, label }) => {
        // What the chip would give a text that keeps its start.
        const range = textRangeFor(choice, project, item, item.start);
        const on =
          range !== null &&
          Math.abs(range.start - item.start) < EPSILON &&
          Math.abs(range.end - item.end) < EPSILON;
        return (
          <button
            key={choice}
            type="button"
            className="chip"
            aria-pressed={on}
            disabled={range === null}
            onClick={() => {
              onChoose(choice);
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
