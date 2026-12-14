import type { ExportStage } from '../../engine/exportProject';

/** The longest name, in characters, before `.mp4`. */
const MAX_NAME_LENGTH = 80;

/** What a video is called when its project's name leaves nothing usable. */
const FALLBACK_NAME = 'Social Sync video';

/**
 * Makes a file name for an exported video from the project's name.
 *
 * @param projectName - The project's name.
 * @returns The name with each of `\ / : * ? " < > |` and each control character turned into a
 *   space, runs of spaces collapsed, trimmed, cut to 80 characters, `Social Sync video` when that
 *   leaves nothing, and `.mp4` after it.
 */
export function exportFileName(projectName: string): string {
  const cleaned = projectName
    // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  return `${cleaned === '' ? FALLBACK_NAME : cleaned}.mp4`;
}

/**
 * Says which of the sheet's three steps an export is in: 0 "Checking this device", 1 "Rendering
 * video and sound" and 2 "Writing the file".
 *
 * @param stage - The stage `exportProject` last reported.
 * @returns 1 for `encoding`, 2 for `finalising` and 0 for the earlier stages.
 */
export function exportStep(stage: ExportStage): 0 | 1 | 2 {
  if (stage === 'encoding') {
    return 1;
  }
  return stage === 'finalising' ? 2 : 0;
}
