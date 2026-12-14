import { type JSX, type ReactNode, useState } from 'react';
import type { ProjectSummary, Storage } from '../../platform/storage';
import { Icon } from '../common/Icon';
import { Sheet } from '../editor/Sheet';
import { messageOf } from '../common/useDiagnostics';

/**
 * The sheet a project's "More" button opens: rename it, or delete it after asking. A project that
 * cannot be opened can only be deleted.
 *
 * @param props - The project, the storage, what closing does, and what to do after a change.
 * @returns The sheet.
 */
export function ProjectSheet(props: {
  project: ProjectSummary;
  storage: Storage;
  onClose: () => void;
  onChanged: () => void;
}): JSX.Element {
  const { project, storage, onClose, onChanged } = props;
  const [name, setName] = useState(project.name);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /**
   * Runs a change, then closes the sheet and lists the projects again.
   *
   * @param change - The change.
   */
  async function run(change: () => Promise<void>): Promise<void> {
    setWorking(true);
    setProblem(null);
    try {
      await change();
      onChanged();
      onClose();
    } catch (error) {
      setProblem(messageOf(error));
      setWorking(false);
    }
  }

  const trimmed = name.trim();
  let body: ReactNode;
  let footer: ReactNode;
  if (confirming) {
    body = (
      <p className="hint">
        Delete “{project.name}”? The project and the videos copied into it are removed from this
        device. This can’t be undone.
      </p>
    );
    footer = (
      <>
        <button
          type="button"
          className="btn sec"
          disabled={working}
          onClick={() => {
            setConfirming(false);
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          className="btn sec danger"
          disabled={working}
          onClick={() => void run(() => storage.deleteProject(project.id))}
        >
          Delete project
        </button>
      </>
    );
  } else {
    body = project.readable ? (
      <form
        id="rename-form"
        className="grp"
        onSubmit={(event) => {
          event.preventDefault();
          if (trimmed !== '' && trimmed !== project.name) {
            void run(() => storage.renameProject(project.id, trimmed));
          }
        }}
      >
        <label className="lab" htmlFor="project-name">
          Name
        </label>
        <input
          id="project-name"
          className="field"
          value={name}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </form>
    ) : (
      <p className="hint">
        This project can’t be opened. Its file is damaged, so it can only be deleted.
      </p>
    );
    footer = (
      <>
        <button
          type="button"
          className="btn sec danger"
          disabled={working}
          onClick={() => {
            setConfirming(true);
          }}
        >
          <Icon name="trash" />
          Delete
        </button>
        {project.readable && (
          <button
            type="submit"
            form="rename-form"
            className="btn pri"
            disabled={working || trimmed === '' || trimmed === project.name}
          >
            Rename
          </button>
        )}
      </>
    );
  }

  return (
    <Sheet title={project.name} footer={footer} onClose={onClose}>
      {body}
      {problem !== null && (
        <p className="hint" role="alert">
          {problem}
        </p>
      )}
    </Sheet>
  );
}
