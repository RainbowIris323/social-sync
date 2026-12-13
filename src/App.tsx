import { useEffect, useState } from 'react';
import { getAppInfo, type AppInfo } from './platform/appInfo';

/** The root screen: shows the product name and the running version and platform. */
export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    void getAppInfo().then(setInfo);
  }, []);

  return (
    <main>
      <h1>Social Sync</h1>
      {info && (
        <p>
          v{info.version} · {info.platform}
        </p>
      )}
    </main>
  );
}
