import type { Project } from './schema';

/**
 * Trims credits and removes the blank and repeated ones.
 *
 * @param values - The credits, in order.
 * @returns Each credit once, trimmed, in order. A credit that differs from an earlier one only in
 *   letter case or surrounding spaces is dropped: the first spelling is kept.
 */
function uniqueTrimmed(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const credits: string[] = [];
  for (const value of values) {
    const credit = value.trim();
    const key = credit.toLowerCase();
    if (credit !== '' && !seen.has(key)) {
      seen.add(key);
      credits.push(credit);
    }
  }
  return credits;
}

/**
 * Lists the sources the overlays credit, for the description's "Clips used". An overlay whose
 * media has an `attribution` (an image from an image search) is credited by that full line, even
 * when its on-screen credit was cleared; any other overlay by its credit.
 *
 * @param project - The project.
 * @returns Each credit once, trimmed, in order of the overlay's start time and then its layer.
 *   Empty credits are left out, and a credit that differs from an earlier one only in letter case
 *   or surrounding spaces is dropped: the first spelling is kept.
 */
export function creditedSources(project: Project): string[] {
  // A blank attribution counts as none, so the overlay's credit is used.
  const attributions = new Map(
    project.media.flatMap((m) => (m.attribution?.trim() ? [[m.id, m.attribution]] : [])),
  );
  const ordered = [...project.overlays].sort((a, b) => a.start - b.start || a.layer - b.layer);
  return uniqueTrimmed(
    ordered.map((overlay) => attributions.get(overlay.mediaId) ?? overlay.credit),
  );
}

/**
 * Lists the credits of the music, for the description's "Music".
 *
 * @param project - The project.
 * @returns Each music item's trimmed credit, in timeline order, without blanks or repeats. A
 *   credit may span lines; a repeat differs from an earlier credit only in letter case, and the
 *   first spelling is kept.
 */
export function musicCredits(project: Project): string[] {
  const ordered = [...project.music].sort((a, b) => a.start - b.start);
  return uniqueTrimmed(ordered.map((item) => item.credit));
}

/**
 * Builds the text to post with the exported video.
 *
 * @param project - The project.
 * @returns The project's name; then, when overlays credit sources, a blank line, `Clips used:` and
 *   one credit per line; then, when the music has credits, a blank line, `Music:` and each credit;
 *   then, when a music credit names NoCopyrightSounds in any letter case, a blank line and
 *   `@nocopyrightsounds #ncs`.
 */
export function buildDescription(project: Project): string {
  const sections = [project.name];
  const clips = creditedSources(project);
  if (clips.length > 0) {
    sections.push(`Clips used:\n${clips.join('\n')}`);
  }
  const music = musicCredits(project);
  if (music.length > 0) {
    sections.push(`Music:\n${music.join('\n')}`);
  }
  if (music.some((credit) => credit.toLowerCase().includes('nocopyrightsounds'))) {
    sections.push('@nocopyrightsounds #ncs');
  }
  return sections.join('\n\n');
}
