import type { JSX } from 'react';
import { Icon, type IconName } from '../common/Icon';
import { useEditorContext } from './EditorContext';
import { SHEETS } from './sheets';
import type { SheetId } from './useEditor';
import './ToolBar.css';

/** The tools that open a sheet, in the mockup's order after Split and Delete. */
const SHEET_TOOLS: readonly { sheet: SheetId; label: string; icon: IconName }[] = [
  { sheet: 'reframe', label: 'Reframe', icon: 'reframe' },
  { sheet: 'overlay', label: 'Overlay', icon: 'overlay' },
  { sheet: 'text', label: 'Text', icon: 'text' },
];

/**
 * The tool bar under the timeline on a phone, and the rail on the left from 900 px: Split,
 * Delete, Reframe, Overlay and Text. Split and Delete are enabled by the timeline editing step; a
 * tool whose sheet is not registered in `SHEETS` is disabled. Pressing the open tool closes its
 * sheet; pressing another opens that one in its place.
 *
 * @returns The tool bar.
 */
export function ToolBar(): JSX.Element {
  const { sheet, openSheet } = useEditorContext();
  return (
    <nav className="tools" aria-label="Editing tools">
      <button type="button" className="tool" disabled>
        <Icon name="split" />
        Split
      </button>
      <button type="button" className="tool danger" disabled>
        <Icon name="trash" />
        Delete
      </button>
      {SHEET_TOOLS.map((tool) => (
        <button
          key={tool.sheet}
          type="button"
          className="tool"
          disabled={SHEETS[tool.sheet] === undefined}
          aria-pressed={sheet === tool.sheet}
          onClick={() => {
            openSheet(sheet === tool.sheet ? null : tool.sheet);
          }}
        >
          <Icon name={tool.icon} />
          {tool.label}
        </button>
      ))}
    </nav>
  );
}
