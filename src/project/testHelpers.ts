/**
 * Narrows a value that a test knows is present, failing the test with a clear error otherwise.
 *
 * @param value - The value, possibly `undefined` or `null`.
 * @returns The value, narrowed to exclude `undefined` and `null`.
 * @throws Error if the value is `undefined` or `null`.
 */
export function defined<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) {
    throw new Error('expected a value in a test, got nothing');
  }
  return value;
}
