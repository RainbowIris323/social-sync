import type { CSSProperties, JSX } from 'react';
import './ZoomSlider.css';

/**
 * The mockup's zoom row: the "Zoom" label and a range slider whose filled part follows its
 * value. The Reframe sheet and the overlay sheet's crop share it.
 *
 * @param props - The slider's accessible name, its smallest and largest value, its value (all in
 *   percent) and what a change does.
 * @returns The row.
 */
export function ZoomSlider(props: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}): JSX.Element {
  const { label, min, max, value, onChange } = props;
  const style = { '--p': `${String(((value - min) / (max - min)) * 100)}%` } as CSSProperties;
  return (
    <div className="zoom-row">
      <span className="lab" aria-hidden="true">
        Zoom
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={1}
        value={value}
        style={style}
        onChange={(event) => {
          onChange(Number(event.target.value));
        }}
      />
    </div>
  );
}
