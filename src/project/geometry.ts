/** A width and height in pixels. */
export interface Size {
  /** Width in pixels. */
  width: number;
  /** Height in pixels. */
  height: number;
}

/** A rectangle in pixels, with its top-left corner at `x` and `y`. */
export interface Rect {
  /** Left edge in pixels. */
  x: number;
  /** Top edge in pixels. */
  y: number;
  /** Width in pixels. */
  width: number;
  /** Height in pixels. */
  height: number;
}

/** Clockwise rotation applied to a video's coded frames, in degrees. */
export type Rotation = 0 | 90 | 180 | 270;

/**
 * Throws a `RangeError` unless the value is a finite number greater than zero.
 *
 * @param name - The name of the value, used in the error message.
 * @param value - The value to check.
 */
function assertPositive(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite number greater than zero, got ${String(value)}`);
  }
}

/**
 * Finds the largest rectangle with the content's aspect ratio that fits inside a frame,
 * centred both horizontally and vertically.
 *
 * @param content - The size of the content being placed.
 * @param frame - The rectangle the content must fit inside.
 * @returns The contained rectangle, in the same coordinates as `frame`.
 * @throws RangeError if any dimension of `content` or `frame` is zero, negative or not finite.
 */
export function containRect(content: Size, frame: Rect): Rect {
  assertPositive('content width', content.width);
  assertPositive('content height', content.height);
  assertPositive('frame width', frame.width);
  assertPositive('frame height', frame.height);

  const contentAspect = content.width / content.height;
  const frameAspect = frame.width / frame.height;

  if (contentAspect > frameAspect) {
    const width = frame.width;
    const height = width / contentAspect;
    return {
      x: frame.x,
      y: frame.y + (frame.height - height) / 2,
      width,
      height,
    };
  }

  const height = frame.height;
  const width = height * contentAspect;
  return {
    x: frame.x + (frame.width - width) / 2,
    y: frame.y,
    width,
    height,
  };
}

/**
 * Finds the largest centred region of the content that has the target aspect ratio.
 *
 * @param content - The size of the content to crop.
 * @param targetAspect - The wanted aspect ratio, as width divided by height.
 * @returns The crop region, in the content's own pixel coordinates.
 * @throws RangeError if a dimension of `content`, or `targetAspect`, is zero, negative or not finite.
 */
export function coverCrop(content: Size, targetAspect: number): Rect {
  assertPositive('content width', content.width);
  assertPositive('content height', content.height);
  assertPositive('target aspect', targetAspect);

  const contentAspect = content.width / content.height;

  if (contentAspect > targetAspect) {
    const width = content.height * targetAspect;
    return {
      x: (content.width - width) / 2,
      y: 0,
      width,
      height: content.height,
    };
  }

  const height = content.width / targetAspect;
  return {
    x: 0,
    y: (content.height - height) / 2,
    width: content.width,
    height,
  };
}

/**
 * Returns the size a coded frame is displayed at once its rotation metadata is applied.
 *
 * @param coded - The size of the coded frames as stored in the file.
 * @param rotation - The rotation metadata, in degrees.
 * @returns The displayed size, with width and height swapped for 90 and 270 degrees.
 */
export function displaySize(coded: Size, rotation: Rotation): Size {
  if (rotation === 90 || rotation === 270) {
    return { width: coded.height, height: coded.width };
  }
  return { width: coded.width, height: coded.height };
}
