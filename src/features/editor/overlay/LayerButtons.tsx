import type { JSX } from 'react';
import { applyEdit, type EditAction } from '../../../project/editorState';
import { MAX_OVERLAY_LAYERS } from '../../../project/schema';
import { useEditorContext } from '../EditorContext';

/** What the toast says when a layer move has no room. */
const IN_THE_WAY = 'Another overlay is in the way on that layer.';

/**
 * "Bring forward" and "Send backward" for one overlay: each moves it one layer, and anything it
 * overlapped there takes its old layer. The rule is the project's (`setOverlayLayer`); a press
 * that would change nothing shows the toast "Another overlay is in the way on that layer."
 * instead. Inside a sheet's gesture a press joins it; elsewhere it is an undo step of its own.
 *
 * @param props - The overlay's id, and whether the buttons are disabled (a sheet holds a gesture).
 * @returns The two buttons, or nothing when there is no such overlay.
 */
export function LayerButtons(props: { id: string; disabled?: boolean }): JSX.Element | null {
  const { id, disabled = false } = props;
  const { project, dispatch, toast } = useEditorContext();
  const overlay = project.overlays.find((o) => o.id === id);
  if (!overlay) {
    return null;
  }
  const press = (direction: -1 | 1): void => {
    const action: EditAction = { type: 'setOverlayLayer', id, direction };
    if (applyEdit(project, action) === project) {
      toast(IN_THE_WAY);
      return;
    }
    dispatch({ type: 'edit', action });
  };
  return (
    <>
      <button
        type="button"
        className="btn sec"
        disabled={disabled || overlay.layer >= MAX_OVERLAY_LAYERS - 1}
        onClick={() => {
          press(1);
        }}
      >
        Bring forward
      </button>
      <button
        type="button"
        className="btn sec"
        disabled={disabled || overlay.layer <= 0}
        onClick={() => {
          press(-1);
        }}
      >
        Send backward
      </button>
    </>
  );
}
