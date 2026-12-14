import { type JSX, useEffect, useState } from 'react';
import { DiagnosticsScreen } from './features/dev/DiagnosticsScreen';
import { StorageCheckScreen } from './features/dev/StorageCheckScreen';
import { EditorScreen } from './features/editor/EditorScreen';
import { ProjectsHome } from './features/home/ProjectsHome';
import { ProofScreen } from './features/proof/ProofScreen';
import { getAppInfo } from './platform/appInfo';
import type { MediaSources } from './platform/sources';
import type { Storage } from './platform/storage';
import { createTauriSources } from './platform/tauriSources';
import { createTauriStorage } from './platform/tauriStorage';

/** The pattern of the editor's route: `#/project/<id>`. */
const PROJECT_ROUTE = /^#\/project\/([A-Za-z0-9-]{1,64})$/;

/** The app's storage and image sources once the platform is known, or why there are none. */
type StorageState =
  | { status: 'loading' }
  | { status: 'ready'; storage: Storage; sources: MediaSources; platform: string }
  | { status: 'none' };

/**
 * Shows a developer screen in a scrolling frame, with the browser's own controls.
 *
 * @param props - The screen.
 * @returns The framed screen.
 */
function DevView({ children }: { children: JSX.Element }): JSX.Element {
  return <div className="dev-view">{children}</div>;
}

/**
 * The root: routes by the URL hash. `#/` (or no hash) is the projects home and
 * `#/project/<id>` the editor; `#proof`, `#storage` and `#diagnostics` are developer screens,
 * linked from the foot of the projects home.
 *
 * @returns The screen for the current route.
 */
export default function App(): JSX.Element {
  const [hash, setHash] = useState(window.location.hash);
  const [store, setStore] = useState<StorageState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    getAppInfo().then(
      (info) => {
        if (active) {
          setStore({
            status: 'ready',
            storage: createTauriStorage(info.platform),
            sources: createTauriSources(),
            platform: info.platform,
          });
        }
      },
      () => {
        if (active) setStore({ status: 'none' });
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onHashChange = (): void => {
      setHash(window.location.hash);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  if (hash === '#proof') {
    return (
      <DevView>
        <ProofScreen />
      </DevView>
    );
  }
  if (hash === '#storage') {
    return (
      <DevView>
        <StorageCheckScreen />
      </DevView>
    );
  }
  if (hash === '#diagnostics') {
    return (
      <DevView>
        <DiagnosticsScreen />
      </DevView>
    );
  }
  if (store.status === 'loading') {
    return <div className="view" aria-busy="true" />;
  }
  if (store.status === 'none') {
    return (
      <DevView>
        <main className="diag">
          <h1>Social Sync</h1>
          <p>Projects are kept by the app. Open Social Sync itself, not this page in a browser.</p>
          <p>
            <a href="#proof">Developer: export proof</a>
          </p>
        </main>
      </DevView>
    );
  }
  const project = PROJECT_ROUTE.exec(hash)?.[1];
  if (project !== undefined) {
    return (
      <EditorScreen
        key={project}
        projectId={project}
        storage={store.storage}
        sources={store.sources}
        platform={store.platform}
      />
    );
  }
  return <ProjectsHome storage={store.storage} />;
}
