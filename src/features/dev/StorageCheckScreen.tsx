import { type JSX, useCallback, useEffect, useRef, useState } from 'react';
import type { MediaStorage } from '../../project/schema';
import { getAppInfo } from '../../platform/appInfo';
import { type ImportedFile, type Storage, StorageError } from '../../platform/storage';
import { createTauriStorage } from '../../platform/tauriStorage';
import { messageOf, useWindowErrors } from '../common/useDiagnostics';
import { type CheckResult, runStorageChecks, STORAGE_CHECK_PROJECT_ID } from './storageChecks';

/** The media id the checked file is copied under. */
const CHECK_MEDIA_ID = 'checked-file';

/** The record the check saves, so "Check again" can find the file after a restart. */
interface CheckRecord {
  id: typeof STORAGE_CHECK_PROJECT_ID;
  name: 'Storage check';
  storage: MediaStorage;
}

/**
 * Reads the media storage out of a loaded check record.
 *
 * @param record - The parsed record.
 * @returns Its storage, or `null` when the record is not one this screen saved.
 */
function storageOf(record: unknown): MediaStorage | null {
  if (typeof record !== 'object' || record === null || !('storage' in record)) {
    return null;
  }
  const { storage } = record;
  if (typeof storage !== 'object' || storage === null || !('kind' in storage)) {
    return null;
  }
  if (storage.kind === 'linked' && 'path' in storage && typeof storage.path === 'string') {
    return { kind: 'linked', path: storage.path };
  }
  if (storage.kind === 'stored' && 'file' in storage && typeof storage.file === 'string') {
    return { kind: 'stored', file: storage.file };
  }
  return null;
}

/**
 * Formats a byte count in megabytes.
 *
 * @param bytes - The count.
 * @returns For example `86.2 MB`.
 */
function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/**
 * The developer storage check, at `#storage`. It imports a video the way the editor will (picked
 * in place on desktop, copied in on phones), saves a record of it, and checks that the file reads
 * back by byte range, in a `<video>` element and through Mediabunny by both transports. "Check
 * again" reruns the checks from the saved record without importing, which is the restart test.
 *
 * @returns The screen.
 */
export function StorageCheckScreen(): JSX.Element {
  const [storage, setStorage] = useState<Storage | null>(null);
  const [platform, setPlatform] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [header, setHeader] = useState<string[]>([]);
  const [results, setResults] = useState<CheckResult[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  /** Adds a line to the problem box, keeping what is already there. */
  const appendProblem = useCallback((message: string) => {
    setProblem((previous) => (previous ? `${previous}\n${message}` : message));
  }, []);
  useWindowErrors(appendProblem);

  useEffect(() => {
    let active = true;
    getAppInfo().then(
      (info) => {
        if (!active) return;
        setPlatform(info.platform);
        setStorage(createTauriStorage(info.platform));
      },
      () => {
        if (active) setProblem('Storage is only available in the app, not in a plain browser.');
      },
    );
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  /**
   * Runs the checks on the recorded file and shows each result as it arrives.
   *
   * @param store - The storage.
   * @param media - Where the file is.
   * @param lines - What to show above the results.
   */
  async function check(store: Storage, media: MediaStorage, lines: string[]) {
    const access = await store.accessMedia(STORAGE_CHECK_PROJECT_ID, media);
    if (!access) {
      throw new Error('The checked file is missing. Choose it again.');
    }
    setHeader([...lines, `Size: ${megabytes(access.sizeBytes)}`, `Transport: ${access.transport}`]);
    for await (const result of runStorageChecks(access)) {
      setResults((previous) => [...previous, result]);
    }
  }

  /** Clears the last run and marks the screen busy. */
  function begin() {
    setBusy(true);
    setProblem(null);
    setHeader([]);
    setResults([]);
    setCopied(null);
  }

  /** Imports the file (picking it, or copying the chosen one), records it and checks it. */
  async function importAndCheck() {
    if (!storage) return;
    begin();
    try {
      let imported: ImportedFile | null;
      let howImported: string;
      if (storage.mode === 'link') {
        imported = await storage.pickMedia('video');
        howImported = 'Linked in place (no copy)';
      } else {
        if (!file) return;
        const controller = new AbortController();
        abortRef.current = controller;
        const started = performance.now();
        imported = await storage.copyMedia(STORAGE_CHECK_PROJECT_ID, CHECK_MEDIA_ID, file, {
          signal: controller.signal,
          onProgress: setCopied,
        });
        const seconds = (performance.now() - started) / 1000;
        const speed = file.size / 1_000_000 / Math.max(seconds, 0.001);
        howImported = `Copied in ${seconds.toFixed(1)} s, copy speed ${speed.toFixed(1)} MB/s`;
        if (imported.storage.kind === 'stored') {
          await storage.sweepMedia(STORAGE_CHECK_PROJECT_ID, [imported.storage.file]);
        }
      }
      if (!imported) return;
      const record: CheckRecord = {
        id: STORAGE_CHECK_PROJECT_ID,
        name: 'Storage check',
        storage: imported.storage,
      };
      await storage.saveProject(STORAGE_CHECK_PROJECT_ID, record);
      await check(storage, imported.storage, [
        `Platform: ${platform ?? 'unknown'}`,
        `File: ${imported.name}`,
        howImported,
      ]);
    } catch (error) {
      appendProblem(messageOf(error));
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }

  /** Reruns the checks from the saved record, without importing anything. */
  async function checkAgain() {
    if (!storage) return;
    begin();
    try {
      const media = storageOf(await storage.loadProject(STORAGE_CHECK_PROJECT_ID));
      if (!media) {
        throw new Error('The saved storage check record cannot be read. Choose a file again.');
      }
      await check(storage, media, [
        `Platform: ${platform ?? 'unknown'}`,
        'Checked again from the saved record',
      ]);
    } catch (error) {
      appendProblem(
        error instanceof StorageError && error.code === 'not-found'
          ? 'Nothing has been checked yet. Choose a file first.'
          : messageOf(error),
      );
    } finally {
      setBusy(false);
    }
  }

  const passed = results.filter((result) => result.ok).length;
  const report = [
    ...header,
    ...results.map((result) => `${result.ok ? 'PASS' : 'FAIL'} ${result.id}: ${result.detail}`),
    ...(results.length === 5 ? [`${String(passed)} of 5 passed`] : []),
  ].join('\n');

  return (
    <main>
      <a href="#">Back</a>
      <h1>Storage check</h1>
      <p>
        Imports a video as the editor will, then checks it reads back by byte range, in a video
        element and through Mediabunny. Close and reopen the app, then press “Check again”.
      </p>

      {storage?.mode === 'copy' && (
        <label>
          Video
          <input
            type="file"
            accept="video/*"
            disabled={busy}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
            }}
          />
        </label>
      )}
      <p>
        <button
          type="button"
          disabled={!storage || busy || (storage.mode === 'copy' && !file)}
          onClick={() => {
            void importAndCheck();
          }}
        >
          {storage?.mode === 'copy' ? 'Copy and check' : 'Choose a video and check'}
        </button>{' '}
        <button
          type="button"
          disabled={!storage || busy}
          onClick={() => {
            void checkAgain();
          }}
        >
          Check again
        </button>
      </p>

      {copied !== null && busy && (
        <p>
          <label>
            Copying… {Math.round(copied * 100)}%
            <progress max={1} value={copied} />
          </label>{' '}
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
            }}
          >
            Cancel
          </button>
        </p>
      )}

      {problem && <p role="alert">{problem}</p>}

      {report && (
        <pre aria-label="Check results" style={{ whiteSpace: 'pre-wrap', userSelect: 'text' }}>
          {report}
        </pre>
      )}
    </main>
  );
}
