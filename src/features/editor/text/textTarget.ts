import type { ClipRef } from '../../../project/editorState';
import { defaultText } from '../../../project/items';
import { newId, type Project, type TextItem } from '../../../project/schema';
import { EPSILON, totalDuration } from '../../../project/timeline';

/** What the Text sheet is editing: a title or free text. */
export type TextKind = TextItem['role'];

/** The most characters of words a text may have. */
export const MAX_WORDS = 120;

/**
 * Cuts words to `MAX_WORDS` characters, counting a character as one however many UTF-16 units it
 * takes, so an emoji is never split.
 *
 * @param value - The words as typed or pasted.
 * @returns At most `MAX_WORDS` characters of them.
 */
export function limitWords(value: string): string {
  const characters = Array.from(value);
  return characters.length <= MAX_WORDS ? value : characters.slice(0, MAX_WORDS).join('');
}

/**
 * Finds the existing text a sheet of one kind should edit: the selected text clip when it is of
 * that kind, else the one of that kind showing at the playhead (the last, when several are).
 *
 * @param project - The project.
 * @param kind - The kind chosen in the sheet.
 * @param selection - The selected clip.
 * @param time - The playhead time, in seconds; at the very end it counts as just before it.
 * @returns The text item, or `null` when there is none.
 */
export function pickText(
  project: Project,
  kind: TextKind,
  selection: ClipRef | null,
  time: number,
): TextItem | null {
  const selected =
    selection?.track === 'text' ? project.texts.find((t) => t.id === selection.id) : undefined;
  if (selected?.role === kind) {
    return selected;
  }
  const at = Math.min(time, Math.max(0, totalDuration(project.segments) - EPSILON));
  return project.texts.filter((t) => t.role === kind && t.start <= at && at < t.end).at(-1) ?? null;
}

/** The item a sheet edits and what stands in for it until the first character is typed. */
export interface TextTarget {
  /** The kind chosen in the sheet. */
  kind: TextKind;
  /** The id of the project's text item being edited, or `null` before one exists. */
  id: string | null;
  /** Whether this sheet session added that item (so that switching the kind removes it). */
  created: boolean;
  /** A new item with empty words: edited in place of the item until the first character is typed. */
  draft: TextItem;
}

/**
 * Decides what the sheet edits for a kind: an existing text, or a draft to add with the first
 * character, starting at the playhead.
 *
 * @param kind - The kind.
 * @param project - The project.
 * @param selection - The selected clip when the sheet opened.
 * @param time - The playhead time, in seconds.
 * @returns The target.
 */
export function targetFor(
  kind: TextKind,
  project: Project,
  selection: ClipRef | null,
  time: number,
): TextTarget {
  return {
    kind,
    id: pickText(project, kind, selection, time)?.id ?? null,
    created: false,
    draft: defaultText({
      id: newId(),
      role: kind,
      at: time,
      timelineDuration: totalDuration(project.segments),
    }),
  };
}
