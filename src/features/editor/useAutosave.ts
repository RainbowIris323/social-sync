import { useEffect, useRef, useState } from 'react';
import { recordError } from '../../platform/errorLog';
import type { Storage } from '../../platform/storage';
import { parseProject, type Project } from '../../project/schema';
import { messageOf } from '../common/useDiagnostics';
import { holdWhileEditorCloses } from './editorClosing';

/** How long after the last change the project is saved, in milliseconds. */
export const AUTOSAVE_DELAY_MS = 800;

/** Whether the project on screen is saved: saved, a change pending or being written, or failed. */
export type SaveState = 'saved' | 'saving' | 'error';

/** What is known about the saves of one project. */
interface SaveRecord {
  /** The project's id. */
  id: string;
  /** The version last saved, or loaded. */
  saved: Project;
  /** The version whose save failed last, or `null`. */
  failed: Project | null;
}

/**
 * Saves a project as it is edited: `AUTOSAVE_DELAY_MS` after the last change, and at once when the
 * page is hidden or left (`visibilitychange` to hidden, `pagehide`, or the editor closing, when
 * the save is held with `holdWhileEditorCloses` for the projects home to wait on). The
 * saved copy carries the time of the save as `updatedAt`. A failed save gives `error` and is tried
 * again on the next change. The first project seen, and a project with another id, are taken as
 * already saved.
 *
 * Every save is first read back through `parseProject`, as the next open will read it. A version
 * the loader would refuse is not written: the file keeps the last good save, the state is
 * `error`, and the loader's message goes to the diagnostics log, once for each distinct message.
 * That version is not tried again; the next change is.
 *
 * @param project - The project being edited.
 * @param storage - Where it is saved.
 * @returns The save state.
 */
export function useAutosave(project: Project, storage: Storage): SaveState {
  const [record, setRecord] = useState<SaveRecord>({
    id: project.id,
    saved: project,
    failed: null,
  });
  if (record.id !== project.id) {
    // Another project: what it is now is what was loaded.
    setRecord({ id: project.id, saved: project, failed: null });
  }

  /** The version last written or being written; `null` after a failed save. */
  const written = useRef<Project | null>(project);
  /** The id of the project being edited. */
  const projectId = useRef(project.id);
  const latest = useRef(project);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const flushRef = useRef<() => void>(() => undefined);
  /** The loader's message for the last version refused, so that each is logged once. */
  const refused = useRef<string | null>(null);

  useEffect(() => {
    let mounted = true;
    /** Writes the latest version now, after any save already under way. */
    const flush = (): void => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      const target = latest.current;
      if (target === written.current) {
        return;
      }
      written.current = target;
      queue.current = queue.current.then(async () => {
        const data = { ...target, updatedAt: Date.now() };
        // Read it back as the next open will: never write a file the editor would refuse.
        const check = parseProject(JSON.parse(JSON.stringify(data)));
        if (!check.ok) {
          if (refused.current !== check.message) {
            refused.current = check.message;
            recordError(
              `Saving the project was stopped: it would not open again: ${check.message}`,
            );
          }
          if (mounted) {
            setRecord((r) => (r.id === target.id ? { ...r, failed: target } : r));
          }
          return;
        }
        refused.current = null;
        try {
          await storage.saveProject(target.id, data);
          if (mounted) {
            setRecord((r) => (r.id === target.id ? { ...r, saved: target, failed: null } : r));
          }
        } catch (error) {
          recordError(`Saving the project failed: ${messageOf(error)}`);
          // Unsaved, so the next change, or leaving, tries again.
          if (written.current === target) {
            written.current = null;
          }
          if (mounted) {
            setRecord((r) => (r.id === target.id ? { ...r, failed: target } : r));
          }
        }
      });
    };
    flushRef.current = flush;
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') {
        flush();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      // Leaving the editor saves a pending change at once; the projects home waits for it.
      flush();
      holdWhileEditorCloses(queue.current);
      mounted = false;
    };
  }, [storage]);

  useEffect(() => {
    latest.current = project;
    if (project.id !== projectId.current) {
      projectId.current = project.id;
      written.current = project;
      return;
    }
    if (project === written.current) {
      return;
    }
    if (timer.current !== null) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      flushRef.current();
    }, AUTOSAVE_DELAY_MS);
  }, [project]);

  if (project === record.failed) {
    return 'error';
  }
  return project === record.saved || record.id !== project.id ? 'saved' : 'saving';
}
