import type { JSX } from 'react';
import { Icon, type IconName } from '../common/Icon';
import { canDelete, canSplit, deleteSelected, holdsGesture, splitSelected } from './clipActions';
import { useEditorContext } from './EditorContext';
import { usePreviewSnapshot } from './previewSnapshot';
import { SHEETS } from './sheets';
import type { SheetId } from './useEditor';
import './ToolBar.css';

/** The tools that open a sheet, in the mockup's order after Split and Delete. */
const SHEET_TOOLS: readonly { sheet: SheetId; label: string; icon: IconName }[] = [
  { sheet: 'reframe', label: 'Reframe', icon: 'reframe' },
  { sheet: 'overlay', label: 'Overlay', icon: 'overlay' },
  { sheet: 'text', label: 'Text', icon: 'text' },
  { sheet: 'music', label: 'Music', icon: 'music' },
  { sheet: 'volume', label: 'Volume', icon: 'vol' },
];

/**
 * The Split tool. It alone follows the playhead frame by frame, to know whether the playhead is
 * inside the selected clip; it acts on the playhead as it is when pressed.
 *
 * @returns The button.
 */
function SplitTool(): JSX.Element {
  const editor = useEditorContext();
  const { time } = usePreviewSnapshot(editor.player);
  const enabled = !holdsGesture(editor.sheet) && canSplit(editor.project, editor.selection, time);
  return (
    <button
      type="button"
      className="tool"
      disabled={!enabled}
      onClick={() => {
        splitSelected(editor);
      }}
    >
      <Icon name="split" />
      Split
    </button>
  );
}

/**
 * The tool bar under the timeline on a phone, and the rail on the left from 900 px: Split,
 * Delete, Reframe, Overlay, Text, Music and Volume. Split cuts the selected clip at the playhead and Delete
 * removes it; both are disabled while a sheet that holds a gesture is open. A tool whose sheet
 * is not registered in `SHEETS` is disabled. Pressing the open tool closes its sheet; pressing
 * another opens that one in its place.
 *
 * @returns The tool bar.
 */
export function ToolBar(): JSX.Element {
  const editor = useEditorContext();
  const { sheet, openSheet } = editor;
  return (
    <nav className="tools" aria-label="Editing tools">
      <SplitTool />
      <button
        type="button"
        className="tool danger"
        disabled={holdsGesture(sheet) || !canDelete(editor.project, editor.selection)}
        onClick={() => {
          deleteSelected(editor);
        }}
      >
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
