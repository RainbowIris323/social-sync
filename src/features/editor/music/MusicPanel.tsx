import { type JSX, useId, useState } from 'react';
import { MUSIC_FADE_SECONDS } from '../../../project/schema';
import { formatTime } from '../../common/format';
import { clipRange } from '../clipActions';
import { useEditorContext } from '../EditorContext';
import './MusicPanel.css';

/**
 * One fade switch: on when the fade is longer than 0. Turning it on sets the fade to
 * `MUSIC_FADE_SECONDS` and turning it off sets it to 0; each press is one undo step.
 *
 * @param props - The switch's name, and the fade's length in seconds, and what pressing does.
 * @returns The switch.
 */
function FadeSwitch(props: {
  name: string;
  seconds: number;
  onChange: (seconds: number) => void;
}): JSX.Element {
  const on = props.seconds > 0;
  return (
    <button
      type="button"
      role="switch"
      className="mp-toggle"
      aria-checked={on}
      aria-label={props.name}
      onClick={() => {
        props.onChange(on ? 0 : MUSIC_FADE_SECONDS);
      }}
    >
      <span>
        <b>{props.name}</b>
      </span>
      <i className="mp-sw" aria-hidden="true" />
    </button>
  );
}

/**
 * The details of the selected music item for the clip panel: the file's name and length, the
 * credit that goes into the description, and the Fade in and Fade out switches. Split and Delete
 * are the clip panel's own. A typed credit is kept as a draft and is one undo step, made when the
 * field loses the focus. If the item or its file is gone (an Undo elsewhere), it shows what it can.
 *
 * @param props - The music item's id, and the panel's title line (`null` where the inspector shows
 *   it in its own header).
 * @returns The panel's content.
 */
export function MusicPanel(props: { id: string; title: string | null }): JSX.Element {
  const { project, dispatch } = useEditorContext();
  const creditId = useId();
  /** What is typed in the credit field and not yet committed, or `null` when nothing is. */
  const [draft, setDraft] = useState<string | null>(null);
  const item = project.music.find((m) => m.id === props.id);
  const media = project.media.find((m) => m.id === item?.mediaId);
  const range = clipRange(project, { track: 'music', id: props.id });
  if (!item || !range) {
    return <></>;
  }
  const update = (patch: { credit?: string; fadeIn?: number; fadeOut?: number }): void => {
    dispatch({ type: 'edit', action: { type: 'updateMusic', id: item.id, patch } });
  };
  return (
    <>
      {props.title !== null && <p className="cp-title">{props.title}</p>}
      <div className="cp-name">
        <span className="cp-swatch music" />
        {range.label}
      </div>
      {media && (
        <dl className="kv">
          <dt>File</dt>
          <dd className="text">{media.name}</dd>
          <dt>Length</dt>
          <dd>{formatTime(media.durationSeconds)}</dd>
        </dl>
      )}
      <div className="grp">
        <label className="lab" htmlFor={creditId}>
          Credit, added to your description
        </label>
        <textarea
          id={creditId}
          className="field"
          rows={2}
          value={draft ?? item.credit}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onBlur={() => {
            if (draft !== null && draft !== item.credit) {
              update({ credit: draft });
            }
            setDraft(null);
          }}
        />
        <p className="hint">
          For NCS music, press Copy credit on the track&apos;s page and paste it here.
        </p>
      </div>
      <div className="grp mp-fades">
        <FadeSwitch
          name="Fade in"
          seconds={item.fadeIn}
          onChange={(fadeIn) => {
            update({ fadeIn });
          }}
        />
        <FadeSwitch
          name="Fade out"
          seconds={item.fadeOut}
          onChange={(fadeOut) => {
            update({ fadeOut });
          }}
        />
      </div>
    </>
  );
}
