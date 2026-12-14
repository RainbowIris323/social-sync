import { applyEdit, type ClipRef, type EditAction } from '../../project/edits';
import { newId, type Project } from '../../project/schema';
import { EPSILON, MIN_CLIP_SECONDS, segmentStart } from '../../project/timeline';
import { formatTime } from '../common/format';
import type { EditorHandle, SheetId } from './useEditor';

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
 * otherwise its media's name; a title is "Title banner"; free text is its first 24 characters; a music item is the first
 * line of its credit, or its file's name when the credit is blank.
 *
 * @param project - The project.
 * @param ref - The clip.
 * @returns Its span in seconds, its label and its row's name (`Video`, `Overlay 1`, …, `Text`
 *   or `Music`), or `null` when there is no such clip.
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
  if (ref.track === 'music') {
    const music = project.music.find((m) => m.id === ref.id);
    if (!music) {
      return null;
    }
    const firstLine = (music.credit.split('\n')[0] ?? '').trim();
    const media = project.media.find((m) => m.id === music.mediaId);
    return {
      start: music.start,
      end: music.end,
      label: firstLine === '' ? (media?.name ?? 'Music') : firstLine,
      row: 'Music',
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

/**
 * Tells whether a sheet holds an open gesture while it shows: Reframe, Overlay and Text do. While
 * one is open, clips show no trim handles and do not move, and Split and Delete are disabled.
 *
 * @param sheet - The open sheet, or `null`.
 * @returns Whether it holds a gesture.
 */
export function holdsGesture(sheet: SheetId | null): boolean {
  return sheet === 'reframe' || sheet === 'overlay' || sheet === 'text';
}

/**
 * Tells whether the selected clip can be split at a time.
 *
 * @param project - The project.
 * @param ref - The selected clip, or `null`.
 * @param time - The timeline time, in seconds.
 * @returns `true` when a clip is selected and `time` is at least `MIN_CLIP_SECONDS` inside it,
 *   from both ends.
 */
export function canSplit(project: Project, ref: ClipRef | null, time: number): boolean {
  const range = ref ? clipRange(project, ref) : null;
  return (
    range !== null &&
    time - range.start >= MIN_CLIP_SECONDS - EPSILON &&
    range.end - time >= MIN_CLIP_SECONDS - EPSILON
  );
}

/**
 * Tells whether the selected clip can be deleted.
 *
 * @param project - The project.
 * @param ref - The selected clip, or `null`.
 * @returns `true` when a clip is selected and it is not the only Video clip.
 */
export function canDelete(project: Project, ref: ClipRef | null): boolean {
  if (!ref || !clipRange(project, ref)) {
    return false;
  }
  return ref.track !== 'video' || project.segments.length > 1;
}

/**
 * Splits the selected clip at the playhead, read from the player at this moment, and shows the
 * toast "Split at <time>" with Undo. Does nothing when `canSplit` says no, or when the split would
 * change nothing (within half a frame of the limit a Video clip's split snaps onto it).
 *
 * @param editor - The open editor.
 */
export function splitSelected(editor: EditorHandle): void {
  const { project, selection, player, dispatch, select, toast } = editor;
  const { time } = player.getSnapshot();
  if (!selection || !canSplit(project, selection, time)) {
    return;
  }
  const id = newId();
  const action: EditAction = { type: 'split', target: selection, time, newId: id };
  if (applyEdit(project, action) === project) {
    return;
  }
  dispatch({ type: 'edit', action });
  // As the mockup does, select the later half.
  select(
    selection.track === 'video'
      ? { track: 'video', index: selection.index + 1 }
      : { ...selection, id },
  );
  toast(`Split at ${formatTime(time)}`, true);
}

/**
 * Deletes the selected clip, clears the selection and shows the toast "Deleted <label>" with
 * Undo. Does nothing when `canDelete` says no.
 *
 * @param editor - The open editor.
 */
export function deleteSelected(editor: EditorHandle): void {
  const { project, selection, dispatch, select, toast } = editor;
  const range = selection ? clipRange(project, selection) : null;
  if (!selection || !range || !canDelete(project, selection)) {
    return;
  }
  dispatch({ type: 'edit', action: { type: 'delete', target: selection } });
  select(null);
  toast(`Deleted ${range.label}`, true);
}

/**
 * Tells whether the selected Video clip can move one place earlier or later.
 *
 * @param project - The project.
 * @param ref - The selected clip, or `null`.
 * @param direction - `-1` for earlier, `1` for later.
 * @returns `true` when a Video clip is selected and is not already first (earlier) or last (later).
 */
export function canMove(project: Project, ref: ClipRef | null, direction: -1 | 1): boolean {
  if (ref?.track !== 'video' || !project.segments[ref.index]) {
    return false;
  }
  return direction < 0 ? ref.index > 0 : ref.index < project.segments.length - 1;
}

/**
 * Moves the selected Video clip one place earlier or later, keeps it selected and shows the toast
 * "Clip moved earlier" or "Clip moved later" with Undo. Overlays and texts stay at their times.
 * Does nothing when `canMove` says no.
 *
 * @param editor - The open editor.
 * @param direction - `-1` for earlier, `1` for later.
 */
export function moveSelected(editor: EditorHandle, direction: -1 | 1): void {
  const { project, selection, dispatch, select, toast } = editor;
  if (selection?.track !== 'video' || !canMove(project, selection, direction)) {
    return;
  }
  dispatch({ type: 'edit', action: { type: 'moveClip', index: selection.index, direction } });
  select({ track: 'video', index: selection.index + direction });
  toast(direction < 0 ? 'Clip moved earlier' : 'Clip moved later', true);
}
