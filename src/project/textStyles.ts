import type { TextStyleId } from './schema';

/** The font stack used for text on the canvas: the mockup's `--f-num`. */
export const TEXT_FONT_FAMILY =
  'Bahnschrift, "DIN Alternate", "Roboto Condensed", "Arial Narrow", sans-serif';

/** The font stack used for interface text, and for the credit label: the mockup's `--f-ui`. */
export const UI_FONT_FAMILY =
  '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "SF Pro Text", Roboto, "Helvetica Neue", Arial, sans-serif';

/** The weight, size in canvas pixels (3.5 % of the canvas height) and line height of canvas text. */
export const TEXT_FONT = { weight: 800, size: 67, lineHeight: 1.02 };

/** The padding around a line of text on its background, in canvas pixels. */
export const TEXT_PADDING = { x: 27, y: 10 };

/** The corner radius of a text background, in canvas pixels. */
export const TEXT_RADIUS = 15;

/** How one text preset is drawn. */
export interface TextStyle {
  /** The preset's identifier, as stored in a text item. */
  id: TextStyleId;
  /** The name shown in the Text sheet. */
  label: string;
  /** The text colour. */
  color: string;
  /** The background colour, or `null` for none. */
  background: string | null;
  /** The tilt of the text and its background, in degrees. */
  rotationDegrees: number;
  /** The outline drawn round the letters, or `null` for none. */
  stroke: { color: string; width: number } | null;
  /** The drop shadow, or `null` for none. */
  shadow: { color: string; blur: number; offsetY: number } | null;
}

/** The four text presets from the mockup's Text sheet, in the order the sheet shows them. */
export const TEXT_STYLES: Readonly<Record<TextStyleId, TextStyle>> = {
  banner: {
    id: 'banner',
    label: 'Banner',
    color: '#05241E',
    background: '#3FD0B4',
    rotationDegrees: -1.5,
    stroke: null,
    shadow: null,
  },
  tape: {
    id: 'tape',
    label: 'Tape',
    color: '#16181A',
    background: '#F6F3EA',
    rotationDegrees: -1.5,
    stroke: null,
    shadow: null,
  },
  outline: {
    id: 'outline',
    label: 'Outline',
    color: '#FFFFFF',
    background: null,
    rotationDegrees: 0,
    stroke: { color: '#0B0E10', width: 10 },
    shadow: null,
  },
  shadow: {
    id: 'shadow',
    label: 'Shadow',
    color: '#FFFFFF',
    background: null,
    rotationDegrees: 0,
    stroke: null,
    shadow: { color: 'rgba(0,0,0,0.8)', blur: 31, offsetY: 8 },
  },
};
