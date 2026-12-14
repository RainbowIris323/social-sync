import { type CSSProperties, type JSX, useEffect, useRef } from 'react';
import { MAX_GAIN, type MixSettings } from '../../../project/schema';
import { Switch } from '../../common/Switch';
import { useEditorContext } from '../EditorContext';
import { Sheet } from '../Sheet';
import { PlayButton } from '../Transport';
import './VolumeSheet.css';

/** The three volumes, in the mockup's order, with each row's colour (the timeline row's). */
const ROWS: readonly {
  key: 'voice' | 'overlays' | 'music';
  label: string;
  colour: string;
}[] = [
  { key: 'voice', label: 'Your voice', colour: 'var(--c-tr-video)' },
  { key: 'overlays', label: 'Overlay clips', colour: 'var(--c-tr-overlay)' },
  { key: 'music', label: 'Music', colour: 'var(--c-tr-music)' },
];

/** The most a range shows, as a whole percentage. */
const MAX_PERCENT = Math.round(MAX_GAIN * 100);

/**
 * Makes a pointer drag of a range one undo step: `start` opens a gesture at the press and the
 * pointer's release or cancel ends it; `finish` ends one that is still going. Ending keeps the
 * drag's edits as a single step.
 *
 * @returns `start`, to call when a drag begins, and `finish`, to call before leaving the sheet.
 */
function useDragGesture(): { start: () => void; finish: () => void } {
  const { dispatch } = useEditorContext();
  /** Ends the drag that is going, or is `null` when none is. */
  const ending = useRef<(() => void) | null>(null);
  const start = (): void => {
    if (ending.current) {
      return;
    }
    dispatch({ type: 'gestureStart' });
    const end = (): void => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      ending.current = null;
      dispatch({ type: 'gestureEnd' });
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    ending.current = end;
  };
  const finish = (): void => {
    ending.current?.();
  };
  // A drag still going when the sheet goes away (however it closes) is ended, not lost.
  useEffect(
    () => () => {
      ending.current?.();
    },
    [],
  );
  return { start, finish };
}

/**
 * One volume row: the row's colour dot, its name, a 0 to 150 range and its percentage. A key
 * press is one undo step of its own; the sheet makes a pointer drag one (see `useDragGesture`).
 *
 * @param props - The row's id, name, colour and gain, what a press on the range does, and what a
 *   change does (it gets the new gain).
 * @returns The row.
 */
function VolumeRow(props: {
  id: string;
  label: string;
  colour: string;
  gain: number;
  onDragStart: () => void;
  onChange: (gain: number) => void;
}): JSX.Element {
  const { id, label, colour, gain, onDragStart, onChange } = props;
  const percent = Math.round(gain * 100);

  const style = { '--tc': colour, '--p': `${String((percent / MAX_PERCENT) * 100)}%` };
  return (
    <div className="vol" style={style as CSSProperties}>
      <label htmlFor={id}>{label}</label>
      <span className="dot" aria-hidden="true" />
      <input
        id={id}
        type="range"
        min={0}
        max={MAX_PERCENT}
        step={1}
        value={percent}
        onPointerDown={onDragStart}
        onChange={(event) => {
          onChange(Number(event.target.value) / 100);
        }}
      />
      <output className="num" htmlFor={id}>
        {`${String(percent)}%`}
      </output>
    </div>
  );
}

/**
 * The Volume sheet, a half sheet registered in `SHEETS` as `volume`: ranges for "Your voice",
 * "Overlay clips" and "Music" (0 to 150 %, as the project's mix) and the switch "Lower music while
 * you talk". Every change is an edit of the project's mix, so Undo and Redo and the saved file
 * follow it; a drag of a range is one undo step, and so is each key press or switch press.
 * Opening it does not pause the preview, and its footer has the transport's Play and Pause button
 * left of Done, so that each change can be heard as it is made.
 *
 * @returns The sheet.
 */
export function VolumeSheet(): JSX.Element {
  const { project, dispatch, openSheet } = useEditorContext();
  const drag = useDragGesture();
  const { mix } = project;
  const set = (patch: Partial<MixSettings>): void => {
    dispatch({ type: 'edit', action: { type: 'setMix', patch } });
  };
  const close = (): void => {
    // End a drag first: leaving a sheet would cancel the gesture and lose the drag's edit.
    drag.finish();
    openSheet(null);
  };
  return (
    <Sheet
      title="Volume"
      half
      onClose={close}
      footer={
        <>
          <PlayButton />
          <button type="button" className="btn pri" onClick={close}>
            Done
          </button>
        </>
      }
    >
      {ROWS.map((row) => (
        <VolumeRow
          key={row.key}
          id={`volume-${row.key}`}
          label={row.label}
          colour={row.colour}
          gain={mix[row.key]}
          onDragStart={drag.start}
          onChange={(gain) => {
            set({ [row.key]: gain });
          }}
        />
      ))}
      <div className="grp">
        <Switch
          label="Lower music while you talk"
          hint="Music dips under speech, rises in pauses"
          checked={mix.duck}
          onChange={(duck) => {
            set({ duck });
          }}
        />
      </div>
    </Sheet>
  );
}
