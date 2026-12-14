/** The Web Share API, which not every web view has. */
type MaybeShare = Partial<Pick<Navigator, 'canShare' | 'share'>>;

/**
 * Wraps an exported video as a named MP4 file if the device can share it.
 *
 * @param blob - The exported video.
 * @param fileName - The name the file is shared under, for example `My short.mp4`.
 * @returns The file, or `null` when `navigator.canShare` is missing or refuses it.
 */
export function shareableFile(blob: Blob, fileName: string): File | null {
  const file = new File([blob], fileName, { type: 'video/mp4' });
  return (navigator as MaybeShare).canShare?.({ files: [file] }) === true ? file : null;
}

/**
 * Opens the system share sheet with a file.
 *
 * @param file - The file from {@link shareableFile}.
 * @throws The failure, unless the person closed the share sheet without choosing anything, which
 *   is not an error.
 */
export async function shareFile(file: File): Promise<void> {
  try {
    await navigator.share({ files: [file] });
  } catch (caught) {
    if (!(caught instanceof DOMException && caught.name === 'AbortError')) {
      throw caught;
    }
  }
}
