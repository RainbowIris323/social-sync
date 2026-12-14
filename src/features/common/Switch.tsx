import { type JSX, useId } from 'react';
import './Switch.css';

/**
 * The mockup's switch (`.toggle` and `.sw`): a full-width row with a label, an optional second line
 * and the sliding switch. It is a `role="switch"` button named by its label; the second line is
 * its description. Pressing it asks for the opposite state.
 *
 * @param props - The label, the optional second line, whether it is on, whether it is disabled, and what pressing does
 *   (it gets the state asked for).
 * @returns The switch.
 */
export function Switch(props: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}): JSX.Element {
  const { label, hint, checked, disabled = false, onChange } = props;
  const hintId = useId();
  return (
    <button
      type="button"
      role="switch"
      className="toggle"
      aria-checked={checked}
      disabled={disabled}
      aria-label={label}
      aria-describedby={hint === undefined ? undefined : hintId}
      onClick={() => {
        onChange(!checked);
      }}
    >
      <span>
        <b>{label}</b>
        {hint !== undefined && <small id={hintId}>{hint}</small>}
      </span>
      <i className="sw" aria-hidden="true" />
    </button>
  );
}
