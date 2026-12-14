import { type JSX, useEffect, useId, useState } from 'react';
import { applyEdit } from '../../../project/editorState';
import { type ShowFor, textRangeFor } from '../../../project/items';
import type { TextItem } from '../../../project/schema';
import { useEditorContext } from '../EditorContext';
import { Sheet } from '../Sheet';
import { ShowForChips } from './ShowForChips';
import { StylePresets } from './StylePresets';
import { limitWords, type TextKind, type TextTarget, targetFor } from './textTarget';
import './TextSheet.css';

/** The kind switch's buttons, in the mockup's order. */
const KINDS: readonly { kind: TextKind; label: string }[] = [
  { kind: 'title', label: 'Title banner' },
  { kind: 'text', label: 'Free text' },
];

/** What the line under the words says for each kind. */
const HINTS: Readonly<Record<TextKind, string>> = {
  title: 'The title sits across the bottom edge of the overlay slot.',
  text: 'Drag free text anywhere on the preview. Drag a corner to resize.',
};

/**
 * The Text sheet, a half sheet, registered in `SHEETS` as `text`: a title banner or free text, its
 * words, style and range. The item is decided when the sheet opens (the selected text clip, else
 * the one of the chosen kind showing at the playhead) and again, by the same rule, when the kind
 * is switched; when there is none, the first character typed adds one at the playhead. All of it
 * is one gesture: Done keeps it as one undo step, removing an item left with no words; Cancel, the
 * Close button, Escape, another sheet and leaving the editor put everything back. Switching the
 * kind removes the item this session added for the other kind, and leaves the edits made to an
 * existing item in place until Cancel.
 *
 * @returns The sheet.
 */
export function TextSheet(): JSX.Element {
  const editor = useEditorContext();
  const { project, dispatch, openSheet, toast, select, player, gestureBase } = editor;
  /** The selected clip when the sheet opened: the kind switch re-decides from it. */
  const [opened] = useState(() => editor.selection);
  const [target, setTarget] = useState<TextTarget>(() => {
    const chosen =
      opened?.track === 'text' ? project.texts.find((t) => t.id === opened.id)?.role : undefined;
    return targetFor(chosen ?? 'title', project, opened, player.getSnapshot().time);
  });
  /** The ids of items this session left behind by switching the kind; Done checks them too. */
  const [left, setLeft] = useState<readonly string[]>([]);
  const wordsId = useId();

  // The gesture opens here, in the mount effect, as Reframe's does, so that an unmounting timeline
  // drag has already cancelled its own. The cleanup cancels what is still open (nothing, once Done
  // has ended it): closing, Escape and switching to another sheet all unmount this one.
  useEffect(() => {
    dispatch({ type: 'gestureStart' });
    return () => {
      dispatch({ type: 'gestureCancel' });
    };
  }, [dispatch]);

  const stored = target.id === null ? undefined : project.texts.find((t) => t.id === target.id);
  const item: TextItem = stored ?? target.draft;

  // Free text being edited is selected, so that it can be dragged on the preview meanwhile.
  const dragId = stored?.role === 'text' ? stored.id : null;
  useEffect(() => {
    if (dragId !== null) {
      select({ track: 'text', id: dragId });
    }
  }, [dragId, select]);

  /** Changes the item, or the draft that stands in for it until the first character is typed. */
  const edit = (patch: Partial<Omit<TextItem, 'id'>>): void => {
    if (stored) {
      dispatch({ type: 'edit', action: { type: 'updateText', id: stored.id, patch } });
    } else {
      setTarget({ ...target, draft: { ...target.draft, ...patch } });
    }
  };
  const setWords = (value: string): void => {
    const text = limitWords(value);
    if (stored) {
      edit({ text });
    } else if (text !== '') {
      const added: TextItem = { ...target.draft, text };
      dispatch({ type: 'edit', action: { type: 'addText', text: added } });
      setTarget({ ...target, id: added.id, created: true });
    }
  };
  const chooseKind = (kind: TextKind): void => {
    if (kind === target.kind) {
      return;
    }
    if (target.created && stored) {
      dispatch({
        type: 'edit',
        action: { type: 'delete', target: { track: 'text', id: stored.id } },
      });
    } else if (target.id !== null) {
      setLeft([...left, target.id]);
    }
    setTarget(targetFor(kind, project, opened, player.getSnapshot().time));
  };
  const chooseRange = (choice: ShowFor): void => {
    const range = textRangeFor(choice, project, item, player.getSnapshot().time);
    if (range) {
      edit(range);
    }
  };

  const cancel = (): void => {
    dispatch({ type: 'gestureCancel' });
    openSheet(null);
  };
  const finish = (): void => {
    // Every item this session touched that has no words left goes.
    const ids = target.id === null ? left : [target.id, ...left];
    const empty = project.texts.filter((t) => ids.includes(t.id) && t.text.trim() === '');
    let final = project;
    for (const { id } of empty) {
      const removal = { type: 'delete', target: { track: 'text', id } } as const;
      dispatch({ type: 'edit', action: removal });
      final = applyEdit(final, removal);
    }
    dispatch({ type: 'gestureEnd' });
    // Undo in the toast must undo this step: say nothing when the gesture recorded none.
    const base = gestureBase ?? project;
    if (final !== base && JSON.stringify(final) !== JSON.stringify(base)) {
      const first = empty[0];
      if (first) {
        toast(`${first.role === 'title' ? 'Title' : 'Text'} removed`, true);
      } else {
        toast(target.kind === 'title' ? 'Title updated' : 'Text updated', true);
      }
    }
    openSheet(null);
  };

  return (
    <Sheet
      title="Text"
      half
      onClose={cancel}
      footer={
        <>
          <button type="button" className="btn sec" onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="btn pri" onClick={finish}>
            Done
          </button>
        </>
      }
    >
      <div className="seg" role="group" aria-label="What to add">
        {KINDS.map(({ kind, label }) => (
          <button
            key={kind}
            type="button"
            aria-pressed={target.kind === kind}
            onClick={() => {
              chooseKind(kind);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grp">
        <label className="lab" htmlFor={wordsId}>
          Words
        </label>
        <textarea
          id={wordsId}
          className="field"
          rows={2}
          value={item.text}
          onChange={(event) => {
            setWords(event.target.value);
          }}
        />
        <p className="hint">{HINTS[target.kind]}</p>
      </div>
      <div className="grp">
        <span className="lab">Style</span>
        <StylePresets
          value={item.styleId}
          onChoose={(styleId) => {
            edit({ styleId });
          }}
        />
      </div>
      <div className="grp">
        <span className="lab">Show for</span>
        <ShowForChips item={item} project={project} onChoose={chooseRange} />
      </div>
    </Sheet>
  );
}
