import type { CSSProperties, JSX } from 'react';
import type { TextStyleId } from '../../../project/schema';
import { TEXT_STYLES } from '../../../project/textStyles';

/** The presets, in the order the sheet shows them. */
const ORDER: readonly TextStyleId[] = ['banner', 'tape', 'outline', 'shadow'];

/**
 * How a preset's name is drawn on its button: its colours, tilt, outline and shadow, as the
 * mockup's `.smp` samples show them.
 *
 * @param id - The preset.
 * @returns The sample's style.
 */
function sampleStyle(id: TextStyleId): CSSProperties {
  const style = TEXT_STYLES[id];
  return {
    color: style.color,
    ...(style.background !== null && { background: style.background, borderRadius: 5 }),
    ...(style.rotationDegrees !== 0 && {
      transform: `rotate(${String(style.rotationDegrees)}deg)`,
    }),
    ...(style.stroke !== null && {
      WebkitTextStroke: `4px ${style.stroke.color}`,
      paintOrder: 'stroke fill',
    }),
    ...(style.shadow !== null && { textShadow: '0 2px 8px #000' }),
  };
}

/**
 * The four style presets, each drawn in its own look.
 *
 * @param props - The chosen preset and what choosing one does.
 * @returns The buttons.
 */
export function StylePresets(props: {
  value: TextStyleId;
  onChoose: (id: TextStyleId) => void;
}): JSX.Element {
  return (
    <div className="presets">
      {ORDER.map((id) => (
        <button
          key={id}
          type="button"
          className="pre"
          aria-label={TEXT_STYLES[id].label}
          aria-pressed={props.value === id}
          onClick={() => {
            props.onChoose(id);
          }}
        >
          <span className="smp" style={sampleStyle(id)}>
            {TEXT_STYLES[id].label}
          </span>
        </button>
      ))}
    </div>
  );
}
