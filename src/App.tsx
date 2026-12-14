import { useEffect, useState } from 'react';
import { ProofScreen } from './features/proof/ProofScreen';
import { getAppInfo, type AppInfo } from './platform/appInfo';

/** The root screen: the home view, or the developer proof screen at `#proof`. */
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
      </footer>
    </main>
  );
}
