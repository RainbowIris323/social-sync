import type { Project } from './schema';

/**
 * Lists the sources the overlays credit, for the description's "Clips used".
 *
 * @param project - The project.
 * @returns Each credit once, trimmed, in order of the overlay's start time and then its layer.
 *   Empty credits are left out, and a credit that differs from an earlier one only in letter case
 *   or surrounding spaces is dropped: the first spelling is kept.
 */
export function creditedSources(project: Project): string[] {
  const ordered = [...project.overlays].sort((a, b) => a.start - b.start || a.layer - b.layer);
  const seen = new Set<string>();
  const credits: string[] = [];
  for (const overlay of ordered) {
    const credit = overlay.credit.trim();
    const key = credit.toLowerCase();
    if (credit !== '' && !seen.has(key)) {
      seen.add(key);
      credits.push(credit);
    }
  }
  return credits;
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
  const seen = new Set<string>();
  const credits: string[] = [];
  for (const item of ordered) {
    const credit = item.credit.trim();
    const key = credit.toLowerCase();
    if (credit !== '' && !seen.has(key)) {
      seen.add(key);
      credits.push(credit);
    }
  }
  return credits;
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
