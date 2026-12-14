import type { ClipRef } from '../../project/editorState';
import type { Project } from '../../project/schema';
import { segmentStart } from '../../project/timeline';

/** How many characters of free text name its clip. */
const TEXT_LABEL_LENGTH = 24;

/**
 * Names the timeline row of an overlay layer, counting from 1.
 *
 * @param layer - The layer, from 0.
 * @returns For example `Overlay 1` for layer 0.
 */
export function overlayRowName(layer: number): string {
  return `Overlay ${String(layer + 1)}`;
}

/**
 * Finds where a clip sits on the timeline and what it is called. This is the one place clip
 * labels and row names come from: the timeline rows, the transport and the clip panel all use it.
 * A Video clip is "Take N" by position; an overlay is "`credit` clip" when it has a credit, and
 * otherwise its media's name; a title is "Title banner"; free text is its first 24 characters.
 *
 * @param project - The project.
 * @param ref - The clip.
 * @returns Its span in seconds, its label and its row's name (`Video`, `Overlay 1`, … or
 *   `Text`), or `null` when there is no such clip.
 */
export function clipRange(
  project: Project,
  ref: ClipRef,
): { start: number; end: number; label: string; row: string } | null {
  if (ref.track === 'video') {
    const segment = project.segments[ref.index];
    if (!segment) {
      return null;
    }
    const start = segmentStart(project.segments, ref.index);
    return {
      start,
      end: start + (segment.sourceEnd - segment.sourceStart),
      label: `Take ${String(ref.index + 1)}`,
      row: 'Video',
    };
  }
  if (ref.track === 'overlay') {
    const overlay = project.overlays.find((o) => o.id === ref.id);
    if (!overlay) {
      return null;
    }
    const credit = overlay.credit.trim();
    const media = project.media.find((m) => m.id === overlay.mediaId);
    return {
      start: overlay.start,
      end: overlay.end,
      label: credit === '' ? (media?.name ?? 'Overlay') : `${credit} clip`,
      row: overlayRowName(overlay.layer),
    };
  }
  const text = project.texts.find((t) => t.id === ref.id);
  if (!text) {
    return null;
  }
  return {
    start: text.start,
    end: text.end,
    label: text.role === 'title' ? 'Title banner' : text.text.slice(0, TEXT_LABEL_LENGTH),
    row: 'Text',
  };
}
