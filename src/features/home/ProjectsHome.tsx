import { type JSX, useEffect, useRef, useState } from 'react';
import { renderPoster } from '../../engine/poster';
import { recordError } from '../../platform/errorLog';
import type { ProjectSummary, Storage } from '../../platform/storage';
import { newId, newProject } from '../../project/schema';
import { editedLabel, formatDuration } from '../common/format';
import { Icon, Logo } from '../common/Icon';
import { STORAGE_CHECK_PROJECT_ID } from '../dev/storageChecks';
import { chooseFile } from '../editor/chooseFile';
import { editorClosing } from '../editor/editorClosing';
import { holdImportWarnings, importMedia } from '../editor/importFlow';
import { EmptyArt, ImportStatus } from './HomeParts';
import { ProjectSheet } from './ProjectSheet';
import { messageOf } from '../common/useDiagnostics';
import './ProjectsHome.css';

/** How the projects are ordered. */
type SortOrder = 'edited' | 'name';

/** The projects as last listed, with the time they were listed at for the "edited" labels. */
interface Listing {
  projects: ProjectSummary[];
  now: number;
}

/**
 * Names a project after its first video: the file name without its extension.
 *
 * @param fileName - The file name.
 * @returns The name, or "New short" when nothing is left.
 */
function projectNameFor(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const base = (dot > 0 ? fileName.slice(0, dot) : fileName).trim();
  return base === '' ? 'New short' : base;
}

/**
 * Orders projects.
 *
 * @param projects - The projects.
 * @param order - Newest edit first, or by name.
 * @returns A new, ordered list.
 */
function sorted(projects: readonly ProjectSummary[], order: SortOrder): ProjectSummary[] {
  return [...projects].sort((a, b) =>
    order === 'edited'
      ? b.updatedAt - a.updatedAt
      : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
}

/**
 * The projects home at `#/` (the mockup's `#v-home`): "New short", the projects with their
 * posters, a sort by last edit or name, and each project's "More" sheet; with no projects, the
 * mockup's "Make your first short". "New short" imports a video into a new project, showing the
 * copy's progress with Cancel, saves the project and its poster, and opens the editor. Three small
 * developer links sit at the foot.
 *
 * @param props - The storage.
 * @returns The screen.
 */
export function ProjectsHome({ storage }: { storage: Storage }): JSX.Element {
  const [listing, setListing] = useState<Listing | null>(null);
  const [reloads, setReloads] = useState(0);
  const [order, setOrder] = useState<SortOrder>('edited');
  const [importing, setImporting] = useState<{ fraction: number | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [more, setMore] = useState<ProjectSummary | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    storage.listProjects().then(
      (projects) => {
        if (active) {
          setListing({
            projects: projects.filter((p) => p.id !== STORAGE_CHECK_PROJECT_ID),
            now: Date.now(),
          });
        }
      },
      (error: unknown) => {
        if (active) {
          setListing({ projects: [], now: Date.now() });
          setProblem(`Listing the projects failed: ${messageOf(error)}`);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [storage, reloads]);

  // An editor that was just left may still be saving and making its poster: list again after.
  useEffect(() => {
    const closing = editorClosing();
    if (!closing) {
      return undefined;
    }
    let active = true;
    void closing.then(() => {
      if (active) {
        setReloads((n) => n + 1);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () => () => {
      abort.current?.abort();
    },
    [],
  );

  /**
   * Makes a project from a video: imports it, saves the project and its poster, and opens it.
   *
   * @param file - The chosen file in copy mode; in link mode the storage picks it.
   */
  async function createProject(file?: File): Promise<void> {
    const projectId = newId();
    const controller = new AbortController();
    abort.current = controller;
    setProblem(null);
    setImporting({ fraction: storage.mode === 'copy' ? 0 : null });
    let saved = false;
    /** Removes whatever the import left under the new id. Its own failure is only recorded. */
    const discard = (): Promise<void> =>
      storage.deleteProject(projectId).catch((error: unknown) => {
        recordError(`Removing a failed import failed: ${messageOf(error)}`);
      });
    try {
      const outcome = await importMedia({
        storage,
        projectId,
        role: 'base',
        accept: 'video',
        ...(file && { file }),
        onProgress: (fraction) => {
          setImporting({ fraction });
        },
        signal: controller.signal,
      });
      if (outcome.ok === 'cancelled') {
        await discard();
        return;
      }
      if (!outcome.ok) {
        setProblem(outcome.message);
        await discard();
        return;
      }
      const project = newProject({
        id: projectId,
        name: projectNameFor(outcome.media.name),
        base: outcome.media,
        clipId: newId(),
        now: Date.now(),
      });
      await storage.saveProject(projectId, project);
      saved = true;
      try {
        const access = await storage.accessMedia(projectId, outcome.media.storage);
        const poster = await renderPoster(
          project,
          new Map(access ? [[outcome.media.id, access]] : []),
        );
        await storage.savePoster(projectId, poster);
      } catch (error) {
        recordError(`Making the project's poster failed: ${messageOf(error)}`);
      }
      holdImportWarnings(projectId, outcome.warnings);
      window.location.hash = `#/project/${projectId}`;
    } catch (error) {
      setProblem(messageOf(error));
      if (!saved) {
        await discard();
      }
    } finally {
      abort.current = null;
      setImporting(null);
    }
  }

  /** Starts a new short from the tap: on a phone the file chooser opens inside the tap. */
  function startNewShort(): void {
    if (importing) {
      return;
    }
    if (storage.mode === 'copy') {
      void chooseFile('video').then((file) => {
        if (file) {
          void createProject(file);
        }
      });
    } else {
      void createProject();
    }
  }

  const status = (
    <ImportStatus
      importing={importing}
      copying={storage.mode === 'copy'}
      problem={problem}
      onCancel={() => {
        abort.current?.abort();
      }}
      onDismiss={() => {
        setProblem(null);
      }}
    />
  );

  const projects = listing ? sorted(listing.projects, order) : [];
  const now = listing?.now ?? 0;

  return (
    <main className="view home">
      <div className="hm-top">
        <div className="mark">
          <Logo />
          Social Sync
        </div>
      </div>
      <div className="hm-body">
        {listing && projects.length > 0 && (
          <div className="hm-grid-wrap">
            <button
              type="button"
              className="newbtn"
              disabled={importing !== null}
              onClick={startNewShort}
            >
              <span className="plus">
                <Icon name="plus" />
              </span>
              <span>
                <b>New short</b>
                <small>Start from a camera clip or a screen recording</small>
              </span>
            </button>
            {status}
            <div className="hm-head">
              <h2>Projects</h2>
              <button
                type="button"
                onClick={() => {
                  setOrder(order === 'edited' ? 'name' : 'edited');
                }}
              >
                <Icon name="sort" className="sm" />
                <span className="sr">Sort order: </span>
                {order === 'edited' ? 'Last edited' : 'Name'}
              </button>
            </div>
            <ul className="plist" aria-label="Projects">
              {projects.map((project) => (
                <li key={project.id} className="proj">
                  {project.readable ? (
                    <a className="proj-open" href={`#/project/${project.id}`}>
                      <span className="thumb">
                        {project.posterUrl !== null && <img src={project.posterUrl} alt="" />}
                      </span>
                      <span className="meta">
                        <b>{project.name}</b>
                        <small>
                          <span className="dur">{formatDuration(project.durationSeconds)}</span>,{' '}
                          {editedLabel(project.updatedAt, now)}
                        </small>
                      </span>
                    </a>
                  ) : (
                    <div className="proj-open">
                      <span className="thumb" />
                      <span className="meta">
                        <b>{project.name}</b>
                        <small>This project can't be opened</small>
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    className="ib more"
                    aria-label={`More, ${project.name}`}
                    onClick={() => {
                      setMore(project);
                    }}
                  >
                    <Icon name="more" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {listing && projects.length === 0 && (
          <div className="empty">
            <EmptyArt />
            <h2>Make your first short</h2>
            <p>
              Start with a clip of you talking or a screen recording. Clips, titles, captions and
              music come after.
            </p>
            <div className="acts">
              <button
                type="button"
                className="btn pri block"
                disabled={importing !== null}
                onClick={startNewShort}
              >
                <Icon name="cam" />
                New short from a video
              </button>
              <button
                type="button"
                className="btn sec block"
                disabled={importing !== null}
                onClick={startNewShort}
              >
                <Icon name="rec" />
                Use a screen recording
              </button>
            </div>
            <div className="acts">{status}</div>
          </div>
        )}
        <footer className="dev-links">
          <a href="#proof">Developer: export proof</a>
          <a href="#storage">Developer: storage check</a>
          <a href="#diagnostics">Developer: diagnostics</a>
        </footer>
      </div>
      {more && (
        <div className="sheets modal has-open">
          <div
            className="scrim"
            aria-hidden="true"
            onClick={() => {
              setMore(null);
            }}
          />
          <ProjectSheet
            project={more}
            storage={storage}
            onClose={() => {
              setMore(null);
            }}
            onChanged={() => {
              setReloads((n) => n + 1);
            }}
          />
        </div>
      )}
    </main>
  );
}
