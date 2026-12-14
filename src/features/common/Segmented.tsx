import type { JSX } from 'react';
import { Icon, type IconName } from './Icon';
import './Segmented.css';

/**
 * The mockup's segmented control (`.seg`): a named group of buttons, one per option, of which the
 * chosen one is pressed (`aria-pressed`). Pressing another asks for it; pressing the chosen one
 * asks for it again. When disabled, every button is.
 *
 * @param props - The group's accessible name, the options in order (each with an optional icon),
 *   the chosen value, what pressing an option does, and whether the control is disabled.
 * @returns The control.
 */
export function Segmented<T extends string>(props: {
  label: string;
  options: readonly { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}): JSX.Element {
  const { label, options, value, onChange, disabled = false } = props;
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          disabled={disabled}
          onClick={() => {
            onChange(option.value);
          }}
        >
          {option.icon !== undefined && <Icon name={option.icon} />}
          {option.label}
        </button>
      ))}
    </div>
  );
}
