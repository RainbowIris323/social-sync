import { type JSX, useEffect, useState, useSyncExternalStore } from 'react';
import { type AppInfo, getAppInfo } from '../../platform/appInfo';
import { getErrors, subscribeErrors } from '../../platform/errorLog';
import './DiagnosticsScreen.css';

/**
 * Formats the time of an error, in local time.
 *
 * @param at - The time, in milliseconds since 1970.
 * @returns For example `14:03:27`.
 */
function clock(at: number): string {
  const date = new Date(at);
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

/**
 * The developer diagnostics screen, at `#diagnostics`: the app version and platform, and the
 * errors recorded since the app started, newest first. On a phone there is no console, so this
 * is where uncaught errors and failed saves or posters can be read.
 *
 * @returns The screen.
 */
export function DiagnosticsScreen(): JSX.Element {
  const errors = useSyncExternalStore(subscribeErrors, getErrors);
  const [info, setInfo] = useState<AppInfo | 'unavailable' | null>(null);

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

  return (
    <main className="diag">
      <a href="#/">Back to projects</a>
      <h1>Diagnostics</h1>
      <p>
        {info === null && 'Version…'}
        {info === 'unavailable' && 'Version unavailable outside the app'}
        {info !== null && info !== 'unavailable' && `Social Sync ${info.version}, ${info.platform}`}
      </p>
      <h2>Recorded errors</h2>
      {errors.length === 0 ? (
        <p>No errors recorded since the app started.</p>
      ) : (
        <ol aria-label="Recorded errors">
          {[...errors].reverse().map((error, i) => (
            <li key={`${String(error.at)}-${String(errors.length - i)}`}>
              <time className="num">{clock(error.at)}</time> {error.message}
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
