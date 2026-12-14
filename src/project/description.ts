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
 * Builds the text to post with the exported video.
 *
 * @param project - The project.
 * @returns The project's name; then, when overlays credit sources, a blank line, `Clips used:` and
 *   one credit per line.
 */
export function buildDescription(project: Project): string {
  const credits = creditedSources(project);
  return credits.length === 0
    ? project.name
    : `${project.name}\n\nClips used:\n${credits.join('\n')}`;
}
