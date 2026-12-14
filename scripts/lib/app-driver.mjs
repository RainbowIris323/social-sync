// What the Windows proof scripts (`scripts/proof-m1.mjs`, `scripts/proof-m2.mjs`) share: starting
// the built app with WebView2 remote debugging and the queued automation picks, connecting with
// Playwright, bounded waits, the checks and the record written to `run.json`, stopping the app on
// Ctrl+C or SIGTERM, the editor's parts found by accessible name, and exporting a short and
// reading the exported file out of the page. See `scripts/proof-m1.mjs` for how and why each part
// works as it does.
import { spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { closeSync, openSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { release } from 'node:os';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { chromium } from 'playwright';

// Node's and the web view's globals that ESLint does not know in a plain script.
/* global AbortSignal, clearTimeout, console, fetch, FileReader, setTimeout, window */

/** The release build of the app; build it with `npm run tauri build`. */
export const EXE = fileURLToPath(
  new URL('../../src-tauri/target/release/social-sync.exe', import.meta.url),
);
/** The web view's remote debugging port. */
export const PORT = 9333;
/** The desktop size of the web view. */
export const DESKTOP = { width: 1280, height: 800 };
/** A phone's size, for the narrow layout. */
export const PHONE = { width: 390, height: 844 };

/** What the run did and found; written to `run.json`. */
export const run = {
  startedAt: new Date().toISOString(),
  windows: release(),
  app: 'src-tauri/target/release/social-sync.exe',
  port: PORT,
  inputs: {},
  steps: [],
  checks: [],
  console: [],
  diagnostics: {},
  result: 'running',
};

/**
 * Throws with a message when a condition does not hold, and records the check.
 *
 * @param condition - The condition.
 * @param message - What must be true, as a sentence.
 */
export function check(condition, message) {
  run.checks.push({ check: message, passed: Boolean(condition) });
  if (!condition) {
    throw new Error(`Check failed: ${message}`);
  }
}

/**
 * Waits until a function returns a truthy value.
 *
 * @param probe - Called every 200 ms; may be async.
 * @param what - What is awaited, for the error.
 * @param timeoutMs - How long to wait.
 * @returns The value.
 */
export async function waitUntil(probe, what, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) {
      return value;
    }
    if (Date.now() > end) {
      throw new Error(`Timed out after ${String(timeoutMs / 1000)} s waiting for ${what}`);
    }
    await sleep(200);
  }
}

/**
 * Gives up on a promise after a while.
 *
 * @param promise - The promise.
 * @param what - What is awaited, for the error.
 * @param timeoutMs - How long to wait.
 * @returns What the promise gives.
 */
export async function bounded(promise, what, timeoutMs) {
  let timer;
  const late = new Promise((_, fail) => {
    timer = setTimeout(() => {
      fail(new Error(`Timed out after ${String(timeoutMs / 1000)} s waiting for ${what}`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The app this script started and has not stopped yet, so a signal can stop it. */
let running = null;

/**
 * Stops the app this script started, by its own pid.
 *
 * @returns Whether a stop was sent.
 */
export function stopApp() {
  const child = running;
  running = null;
  if (child?.pid === undefined || child.exitCode !== null) {
    return false;
  }
  try {
    process.kill(child.pid);
    return true;
  } catch (error) {
    console.log(`Stopping the app: ${String(error)} (exit code ${String(child.exitCode)})`);
    return false;
  }
}

/**
 * Writes the run's record to `run.json` in the output directory.
 *
 * @param out - The output directory.
 */
export function writeRun(out) {
  writeFileSync(join(out, 'run.json'), `${JSON.stringify(run, null, 2)}\n`);
}

/**
 * Makes Ctrl+C or a stop request stop the app by its pid, record the run as interrupted, and exit,
 * so that neither leaves the app running.
 *
 * @param out - The output directory, for `run.json`.
 */
export function stopOnSignals(out) {
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ]) {
    process.on(signal, () => {
      const stopped = stopApp();
      console.log(`${signal}: ${stopped ? 'stopped the app' : 'no app was running'}; exiting`);
      run.result = 'interrupted';
      run.finishedAt = new Date().toISOString();
      writeRun(out);
      process.exit(code);
    });
  }
}

/**
 * Parses a time as the app shows it, such as `2:35.0`.
 *
 * @param text - The time.
 * @returns Seconds.
 */
export function parseTime(text) {
  const match = /^(\d+):(\d+(?:\.\d+)?)$/.exec(text.trim());
  if (!match) {
    throw new Error(`Not a time: ${text}`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Tells whether the debugging port answers.
 *
 * @returns Whether it is open.
 */
async function portOpen() {
  try {
    const address = `http://127.0.0.1:${String(PORT)}/json/version`;
    return (await fetch(address, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

/**
 * Starts the app, connects to its web view, runs `body`, and always stops the app it started.
 *
 * @param session - The launch's name, for the step timings.
 * @param picks - The files the native picks return, in order.
 * @param out - The output directory, for failure screenshots.
 * @param body - What to do, given the page and a `step` function.
 */
export async function withApp(session, picks, out, body) {
  await waitUntil(async () => !(await portOpen()), `port ${String(PORT)} to be free`, 20_000);
  const child = spawn(EXE, [], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${String(PORT)}`,
      SOCIAL_SYNC_AUTOMATION_PICKS: picks.join(';'),
    },
    stdio: 'ignore',
  });
  let startError = null;
  child.once('error', (error) => {
    startError = error;
  });
  running = child;
  let browser = null;
  try {
    await waitUntil(
      async () => {
        if (startError) {
          throw new Error(`The app could not be started: ${startError.message}`);
        }
        return portOpen();
      },
      'the web view to open its debugging port',
      30_000,
    );
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${String(PORT)}`, {
      timeout: 30_000,
    });
    run.webview = browser.version();
    const context = browser.contexts()[0];
    const page = await waitUntil(() => context?.pages()[0], 'the app window');
    page.setDefaultTimeout(15_000);
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') {
        run.console.push(`${session}: ${message.type()}: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => {
      run.console.push(`${session}: uncaught: ${error.message}`);
    });
    await page.setViewportSize(DESKTOP);
    const step = async (name, fn) => {
      const started = Date.now();
      try {
        const value = await fn();
        const seconds = (Date.now() - started) / 1000;
        run.steps.push({ session, step: name, seconds });
        console.log(`ok   ${session}: ${name} (${seconds.toFixed(1)} s)`);
        return value;
      } catch (error) {
        console.log(`FAIL ${session}: ${name}`);
        const shot = join(out, `failure-${session}-${name.replace(/\W+/g, '-')}.png`);
        await page.screenshot({ path: shot }).catch(() => undefined);
        throw error;
      }
    };
    await body(page, step);
  } finally {
    if (browser) {
      await bounded(browser.close(), 'the connection to close', 10_000).catch(() => undefined);
    }
    stopApp();
    await waitUntil(async () => !(await portOpen()), 'the app to stop', 20_000).catch(() => {
      console.log(`Port ${String(PORT)} still open after stopping the app`);
    });
  }
}

/** The "New short" button of the projects home (either form of it). */
export const newShort = (page) => page.getByRole('button', { name: /^New short/ }).first();
/** The timeline. */
export const timeline = (page) => page.getByRole('group', { name: 'Timeline' });
/** The tool bar. */
export const tools = (page) => page.getByRole('navigation', { name: 'Editing tools' });
/** The editor's top bar. */
export const banner = (page) => page.getByRole('banner');
/** The desktop inspector of the selected clip. */
export const inspector = (page) => page.getByRole('region', { name: 'Selected clip' });

/**
 * Finds the clips of one timeline row.
 *
 * @param page - The page.
 * @param row - The row's name: `Video`, `Overlay 1`, … or `Text`.
 * @returns The clips' buttons.
 */
export function rowClips(page, row) {
  return timeline(page)
    .getByRole('group', { name: row, exact: true })
    .getByRole('button', { name: new RegExp(`^${row}: `) });
}

/**
 * Finds one clip on the timeline by the start of its name.
 *
 * @param page - The page.
 * @param prefix - For example `Video: Take 1`.
 * @returns The clip's button.
 */
export function clip(page, prefix) {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return timeline(page).getByRole('button', { name: new RegExp(`^${escaped}, `) });
}

/**
 * Reads the transport's time readout.
 *
 * @param page - The page.
 * @returns The playhead and the timeline's length, in seconds, and the text shown.
 */
export async function readout(page) {
  const text = (await page.getByRole('timer').innerText()).replace(/\s+/g, ' ').trim();
  const match = /^(\S+) \/ (\S+)$/.exec(text);
  if (!match) {
    throw new Error(`Unexpected time readout: ${text}`);
  }
  return { time: parseTime(match[1]), length: parseTime(match[2]), text };
}

/**
 * Opens a tool's sheet from the tool bar and returns the dialog.
 *
 * @param page - The page.
 * @param tool - The tool's name.
 * @param dialog - The dialog's name.
 * @returns The dialog.
 */
export async function openTool(page, tool, dialog) {
  await tools(page).getByRole('button', { name: tool, exact: true }).click();
  const sheet = page.getByRole('dialog', { name: dialog, exact: true });
  await sheet.waitFor();
  return sheet;
}

/**
 * Waits until no sheet is open.
 *
 * @param page - The page.
 */
export async function sheetClosed(page) {
  await waitUntil(async () => (await page.getByRole('dialog').count()) === 0, 'the sheet to close');
}

/**
 * Reads the diagnostics screen's recorded errors from the projects home, and goes back.
 *
 * @param page - The page, on the projects home.
 * @returns The entries, newest first.
 */
export async function readDiagnostics(page) {
  await page.getByRole('link', { name: 'Developer: diagnostics' }).click();
  await page.getByRole('heading', { name: 'Diagnostics', level: 1 }).waitFor();
  const none = page.getByText('No errors recorded since the app started.');
  const list = page.getByRole('list', { name: 'Recorded errors' });
  await none.or(list).waitFor();
  const entries = (await list.count()) > 0 ? await list.getByRole('listitem').allInnerTexts() : [];
  await page.getByRole('link', { name: 'Back to projects' }).click();
  await newShort(page).waitFor();
  return entries;
}

/**
 * Selects a clip on the timeline (or clears it) and waits for it to show so.
 *
 * @param page - The page.
 * @param prefix - The start of the clip's name.
 * @param selected - Whether it must end up selected.
 */
export async function toggleClip(page, prefix, selected) {
  const button = clip(page, prefix);
  await button.click();
  await waitUntil(
    async () => (await button.getAttribute('aria-pressed')) === String(selected),
    `${prefix} to be ${selected ? 'selected' : 'unselected'}`,
  );
}

/**
 * Presses Export and waits for the result. Test instrumentation: before Export it wraps
 * `URL.createObjectURL` in the page to keep the Blobs passed to it (see `copyExport`).
 *
 * @param page - The page, in the editor.
 * @returns The seconds from pressing Export to the result, what the result's player loaded, and
 *   the Export sheet.
 */
export async function exportShort(page) {
  // Test instrumentation: keep every Blob given an address (see the header comment).
  await page.evaluate(() => {
    window.proofCreateObjectURL = URL.createObjectURL;
    window.proofBlobs = [];
    URL.createObjectURL = (blob) => {
      window.proofBlobs.push(blob);
      return window.proofCreateObjectURL.call(URL, blob);
    };
  });
  const started = Date.now();
  await banner(page).getByRole('button', { name: 'Export', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Export' });
  const ready = sheet.getByRole('heading', { name: 'Your short is ready' });
  const failed = sheet.getByRole('heading', { name: "Couldn't export" });
  await ready.or(failed).waitFor({ timeout: 20 * 60_000 });
  const seconds = (Date.now() - started) / 1000;
  if ((await failed.count()) > 0) {
    const message = await sheet.getByRole('alert').innerText();
    run.export = { seconds, failure: message };
    check(false, `the export finishes (after ${seconds.toFixed(1)} s it said: ${message})`);
  }
  const player = await sheet.getByLabel('Your short', { exact: true }).evaluate(async (video) => {
    if (video.readyState < 1) {
      await Promise.race([
        new Promise((done) => {
          video.addEventListener('loadedmetadata', done, { once: true });
        }),
        new Promise((done) => {
          setTimeout(done, 30_000);
        }),
      ]);
    }
    return {
      loaded: video.readyState >= 1,
      error: video.error ? video.error.message : null,
      width: video.videoWidth,
      height: video.videoHeight,
      duration: video.duration,
    };
  });
  return { seconds, player, sheet };
}

/**
 * Reads the description from the Export sheet, from the text element inside the region named
 * "Description", to keep its line breaks.
 *
 * @param sheet - The Export sheet.
 * @returns The description.
 */
export async function readDescription(sheet) {
  const block = sheet.getByRole('region', { name: 'Description' });
  return (await block.locator('pre').textContent()) ?? '';
}

/**
 * Copies the exported file out of the page: the largest Blob `exportShort` kept, read in 1 MiB
 * slices with `FileReader` and written from Node. Then it gives the page its own
 * `URL.createObjectURL` back.
 *
 * @param page - The page, after `exportShort`.
 * @param file - Where to write the file.
 * @param record - Where to note the bytes written, as `bytes`.
 */
export async function copyExport(page, file, record) {
  const { index, size, type } = await page.evaluate(() => {
    let best = 0;
    window.proofBlobs.forEach((blob, i) => {
      if (blob.size > window.proofBlobs[best].size) {
        best = i;
      }
    });
    const blob = window.proofBlobs[best];
    return { index: best, size: blob?.size ?? 0, type: blob?.type ?? '' };
  });
  check(size > 0 && type === 'video/mp4', 'the export handed an MP4 Blob to the player');
  const fd = openSync(file, 'w');
  try {
    const chunk = 1024 * 1024;
    for (let at = 0; at < size; at += chunk) {
      const base64 = await page.evaluate(
        async ([i, from, to]) => {
          const url = await new Promise((done, fail) => {
            setTimeout(() => {
              fail(new Error('Reading a slice of the exported file took over 30 s'));
            }, 30_000);
            const reader = new FileReader();
            reader.onload = () => {
              done(reader.result);
            };
            reader.onerror = () => {
              fail(reader.error);
            };
            reader.readAsDataURL(window.proofBlobs[i].slice(from, to));
          });
          return url.slice(url.indexOf(',') + 1);
        },
        [index, at, Math.min(size, at + chunk)],
      );
      writeSync(fd, Buffer.from(base64, 'base64'));
    }
  } finally {
    closeSync(fd);
    // The instrumentation ends here: the page gets its own createObjectURL back.
    await page.evaluate(() => {
      URL.createObjectURL = window.proofCreateObjectURL;
      delete window.proofCreateObjectURL;
      delete window.proofBlobs;
    });
  }
  record.bytes = statSync(file).size;
  check(record.bytes === size, 'the whole file was written');
}
