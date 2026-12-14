import { useEffect, useState } from 'react';
import { StorageCheckScreen } from './features/dev/StorageCheckScreen';
import { ProofScreen } from './features/proof/ProofScreen';
import { getAppInfo, type AppInfo } from './platform/appInfo';

/**
 * The root screen: the home view, the developer proof screen at `#proof`, or the developer storage
 * check at `#storage`.
 */
export default function App() {
  const [info, setInfo] = useState<AppInfo | null | 'unavailable'>(null);
  const [hash, setHash] = useState(window.location.hash);

  useEffect(() => {
    let active = true;
    getAppInfo().then(
      (value) => {
        if (active) setInfo(value);
      },
      () => {
        if (active) setInfo('unavailable');
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setHash(window.location.hash);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  if (hash === '#proof') {
    return <ProofScreen />;
  }
  if (hash === '#storage') {
    return <StorageCheckScreen />;
  }

  return (
    <main>
      <h1>Social Sync</h1>
      {info === 'unavailable' && <p>version unavailable</p>}
      {info !== null && info !== 'unavailable' && (
        <p>
          v{info.version} · {info.platform}
        </p>
      )}
      <footer>
        <a href="#proof">Developer: export proof</a>
        <br />
        <a href="#storage">Developer: storage check</a>
      </footer>
    </main>
  );
}
