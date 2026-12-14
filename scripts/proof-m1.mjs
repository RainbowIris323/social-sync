// The Milestone 1 device proof on Windows: drives the built app through the editor end to end,
// exports, quits, starts the app again and checks that the project reopens as it was left.
//
//   node scripts/proof-m1.mjs --base <16:9 recording> --base2 <second video> --clip <video> --out <dir>
//
// It starts `src-tauri/target/release/social-sync.exe` (build it first with `npm run tauri build`)
// with WebView2 remote debugging on port 9333 and `SOCIAL_SYNC_AUTOMATION_PICKS` holding the base,
// the second base and the clip, in that order, so each "choose a file" takes the next one without
// a dialog. It connects with Playwright and drives the interface by accessible name, with two
// exceptions:
//
// - Seeking: the playhead has no control with an accessible name (the timeline's ruler is a
//   pointer-only scrubber hidden from assistive technology), so this one step is driven by
//   position: the script presses the ruler just above the row named "Video" at the time's
//   position, and confirms the playhead from the transport's time readout.
// - Reading the description: the text sits in a `<pre>` with no role of its own inside the region
//   named "Description", so it is read from that element, to keep its line breaks.
//
// The "preview is not blank" check counts the colours in the middle of the preview only (see
// `PREVIEW_COUNTED`), after clearing the selection and waiting for the toast to go, so that nothing
// the page draws over the preview is counted.
//
// Test instrumentation: before Export, the script wraps `URL.createObjectURL` in the page to keep
// the Blobs passed to it, because the app's content security policy blocks `fetch` of a `blob:`
// address. The finished file is the largest of them; it is read in 1 MiB slices with
// `FileReader` and written from Node, and then the original `URL.createObjectURL` is put back.
// Nothing else in the page is changed.
//
// It writes `m1-windows.mp4`, `description.txt` and `run.json` (step timings, export time, the
// diagnostics log, the clips before and after the restart) to the output directory, plus
// `preview-3s.png` (the part of the preview that was counted) and, when a step fails, a
// screenshot of the page. It exits non-zero at the first check that does not hold, and every wait
// has a time limit. It always stops the app it started, also on Ctrl+C (SIGINT) or SIGTERM. It
// never deletes projects: it finds its own by the id the app gave it. The diagnostics log lives in
// memory for one launch of the app, so it is read at the start and the end of each launch and
// must have gained no entries.
import { spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { release } from 'node:os';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { inflateSync } from 'node:zlib';
import { chromium } from 'playwright';

// Node's and the web view's globals that ESLint does not know in a plain script.
/* global AbortSignal, clearTimeout, console, fetch, FileReader, setTimeout, window */

const EXE = fileURLToPath(new URL('../src-tauri/target/release/social-sync.exe', import.meta.url));
const PORT = 9333;
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
/** The ruler's height in CSS pixels (`.ruler` in `Timeline.css`); it sits on top of the rows. */
const RULER_HEIGHT = 26;
/** The part of the preview whose colours are counted, as fractions of its width and height. */
const PREVIEW_COUNTED = { left: 0.1, right: 0.9, top: 0.4, bottom: 0.85 };
/** The fewest colours (channels reduced to 16 levels) that part must show to count as a picture. */
const MIN_PREVIEW_COLOURS = 16;
const CREDIT = 'Proof Channel';
const TITLE_WORDS = 'Proof run';

/** What the run did and found; written to `run.json`. */
const run = {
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
function check(condition, message) {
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
async function waitUntil(probe, what, timeoutMs = 15_000) {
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
async function bounded(promise, what, timeoutMs) {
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
function stopApp() {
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
 * Parses a time as the app shows it, such as `2:35.0`.
 *
 * @param text - The time.
 * @returns Seconds.
 */
function parseTime(text) {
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
 * Counts the colours of a PNG, each channel reduced to 16 levels. Handles the 8-bit RGB and RGBA,
 * non-interlaced PNGs that Chromium's screenshots are.
 *
 * @param png - The file.
 * @returns The number of colours.
 */
function pngColours(png) {
  let pos = 8;
  let header = null;
  const data = [];
  while (pos < png.length) {
    const length = png.readUInt32BE(pos);
    const type = png.toString('latin1', pos + 4, pos + 8);
    const body = png.subarray(pos + 8, pos + 8 + length);
    if (type === 'IHDR') {
      header = {
        width: body.readUInt32BE(0),
        height: body.readUInt32BE(4),
        depth: body[8],
        colour: body[9],
        interlace: body[12],
      };
    } else if (type === 'IDAT') {
      data.push(body);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + length;
  }
  if (!header || header.depth !== 8 || ![2, 6].includes(header.colour) || header.interlace) {
    throw new Error('The screenshot is not an 8-bit RGB or RGBA PNG');
  }
  const bpp = header.colour === 6 ? 4 : 3;
  const stride = header.width * bpp;
  const raw = inflateSync(Buffer.concat(data));
  const pixels = Buffer.alloc(stride * header.height);
  const colours = new Set();
  for (let y = 0; y < header.height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? pixels[row + x - bpp] : 0;
      const b = y > 0 ? pixels[row - stride + x] : 0;
      const c = x >= bpp && y > 0 ? pixels[row - stride + x - bpp] : 0;
      const p = a + b - c;
      const nearest =
        Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c)
          ? a
          : Math.abs(p - b) <= Math.abs(p - c)
            ? b
            : c;
      const add = [0, a, b, (a + b) >> 1, nearest][filter] ?? 0;
      pixels[row + x] = (raw[line + x] + add) & 255;
    }
    for (let x = 0; x < stride; x += bpp) {
      colours.add(
        (pixels[row + x] >> 4) * 256 + (pixels[row + x + 1] >> 4) * 16 + (pixels[row + x + 2] >> 4),
      );
    }
  }
  return colours.size;
}

/**
 * Starts the app, connects to its web view, runs `body`, and always stops the app it started.
 *
 * @param session - The launch's name, for the step timings.
 * @param picks - The files the native picks return, in order.
 * @param out - The output directory, for failure screenshots.
 * @param body - What to do, given the page and a `step` function.
 */
async function withApp(session, picks, out, body) {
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
const newShort = (page) => page.getByRole('button', { name: /^New short/ }).first();
const timeline = (page) => page.getByRole('group', { name: 'Timeline' });
const tools = (page) => page.getByRole('navigation', { name: 'Editing tools' });
const banner = (page) => page.getByRole('banner');
const inspector = (page) => page.getByRole('region', { name: 'Selected clip' });

/**
 * Finds the clips of one timeline row.
 *
 * @param page - The page.
 * @param row - The row's name: `Video`, `Overlay 1`, … or `Text`.
 * @returns The clips' buttons.
 */
function rowClips(page, row) {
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
function clip(page, prefix) {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return timeline(page).getByRole('button', { name: new RegExp(`^${escaped}, `) });
}

/**
 * Lists every clip on the timeline by its accessible name.
 *
 * @param page - The page.
 * @returns The names, top row first.
 */
async function clipNames(page) {
  return timeline(page)
    .getByRole('button', { name: /^(Video|Overlay \d+|Text): / })
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')));
}

/**
 * Reads the transport's time readout.
 *
 * @param page - The page.
 * @returns The playhead and the timeline's length, in seconds, and the text shown.
 */
async function readout(page) {
  const text = (await page.getByRole('timer').innerText()).replace(/\s+/g, ' ').trim();
  const match = /^(\S+) \/ (\S+)$/.exec(text);
  if (!match) {
    throw new Error(`Unexpected time readout: ${text}`);
  }
  return { time: parseTime(match[1]), length: parseTime(match[2]), text };
}

/**
 * Moves the playhead by pressing the ruler above the Video row, then corrects for rounding.
 *
 * @param page - The page.
 * @param seconds - The time to go to.
 * @returns The readout's text afterwards.
 */
async function seek(page, seconds) {
  // Scroll the rows back to the start: an earlier click (Add video, at the end of the Video row)
  // may have scrolled them.
  const area = await timeline(page).boundingBox();
  if (!area) {
    throw new Error('The timeline is not on screen');
  }
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.mouse.wheel(-100_000, 0);
  await sleep(300);
  const row = await timeline(page).getByRole('group', { name: 'Video', exact: true }).boundingBox();
  const first = clip(page, 'Video: Take 1');
  const box = await first.boundingBox();
  const label = (await first.getAttribute('aria-label')) ?? '';
  const span = /, (\S+) to (\S+)$/.exec(label);
  if (!row || !box || !span) {
    throw new Error('The Video row or its first clip is not on screen');
  }
  // A clip is drawn (length × scale − 2) px wide from its start (Lane.tsx).
  const scale = (box.width + 2) / (parseTime(span[2]) - parseTime(span[1]));
  const y = row.y - RULER_HEIGHT / 2;
  let x = box.x + seconds * scale;
  if (x < area.x || x > area.x + area.width) {
    throw new Error(`${String(seconds)} s is outside the visible part of the timeline`);
  }
  let now = await readout(page);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.mouse.click(x, y);
    await sleep(250);
    now = await readout(page);
    if (Math.abs(now.time - seconds) < 0.05) {
      return now.text;
    }
    x += (seconds - now.time) * scale;
  }
  throw new Error(`The playhead did not reach ${String(seconds)} s; the readout shows ${now.text}`);
}

/**
 * Opens a tool's sheet from the tool bar and returns the dialog.
 *
 * @param page - The page.
 * @param tool - The tool's name.
 * @param dialog - The dialog's name.
 * @returns The dialog.
 */
async function openTool(page, tool, dialog) {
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
async function sheetClosed(page) {
  await waitUntil(async () => (await page.getByRole('dialog').count()) === 0, 'the sheet to close');
}

/**
 * Chooses a reframe mode for the clip the Reframe sheet opens on, and applies it.
 *
 * @param page - The page.
 * @param mode - `Crop to fill`, `Fit with blur` or `Stacked`.
 * @param take - The clip the sheet must be working on, such as `Take 1`.
 */
async function reframe(page, mode, take) {
  const sheet = await openTool(page, 'Reframe', 'Reframe');
  check(
    (await sheet.getByText(take, { exact: true }).count()) === 1,
    `the Reframe sheet works on ${take}`,
  );
  const button = sheet.getByRole('button', { name: mode, exact: true });
  await button.click();
  await waitUntil(
    async () => (await button.getAttribute('aria-pressed')) === 'true',
    `${mode} to be chosen`,
  );
  await sheet.getByRole('button', { name: 'Apply', exact: true }).click();
  await sheetClosed(page);
  await page.getByRole('status').getByText(`Reframe applied to ${take}`).waitFor();
}

/**
 * Reads the diagnostics screen's recorded errors from the projects home, and goes back.
 *
 * @param page - The page, on the projects home.
 * @returns The entries, newest first.
 */
async function readDiagnostics(page) {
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
async function toggleClip(page, prefix, selected) {
  const button = clip(page, prefix);
  await button.click();
  await waitUntil(
    async () => (await button.getAttribute('aria-pressed')) === String(selected),
    `${prefix} to be ${selected ? 'selected' : 'unselected'}`,
  );
}

/**
 * Clears the selection by tapping each selected clip again.
 *
 * @param page - The page.
 */
async function clearSelection(page) {
  const selected = timeline(page).getByRole('button', {
    name: /^(Video|Overlay \d+|Text): /,
    pressed: true,
  });
  for (let i = 0; i < 3 && (await selected.count()) > 0; i += 1) {
    await selected.first().click();
  }
  check((await selected.count()) === 0, 'no clip is selected');
}

/**
 * The first launch: make, edit and export the short, and leave it saved.
 *
 * @param page - The page.
 * @param step - Times and names each step.
 * @param inputs - The input paths.
 * @param out - The output directory.
 */
async function firstLaunch(page, step, inputs, out) {
  await step('projects home', () => newShort(page).waitFor({ timeout: 30_000 }));
  run.diagnostics.firstLaunchStart = await step('diagnostics at start', () =>
    readDiagnostics(page),
  );

  await step('New short', async () => {
    await newShort(page).click();
    await page.waitForURL(/#\/project\//, { timeout: 120_000 });
    await clip(page, 'Video: Take 1').waitFor({ timeout: 30_000 });
    const name = basename(inputs.base, extname(inputs.base));
    check(
      (await banner(page).getByText(name, { exact: true }).count()) === 1,
      `the project is named ${name}`,
    );
    run.project = { id: new URL(page.url()).hash.replace('#/project/', ''), name };
    check((await rowClips(page, 'Video').count()) === 1, 'the new short has one Video clip');
  });

  await step('Reframe: Fit with blur', () => reframe(page, 'Fit with blur', 'Take 1'));
  await step('Reframe: Crop to fill', () => reframe(page, 'Crop to fill', 'Take 1'));

  const split = async (at, count) => {
    run.playheads ??= {};
    run.playheads[`split at ${String(at)} s`] = await seek(page, at);
    await tools(page).getByRole('button', { name: 'Split', exact: true }).click();
    await waitUntil(
      async () => (await rowClips(page, 'Video').count()) === count,
      `${String(count)} Video clips`,
    );
  };
  await step('select Take 1, split at 10 s', async () => {
    await toggleClip(page, 'Video: Take 1', true);
    await split(10, 2);
  });
  await step('split at 20 s', () => split(20, 3));
  await step('select Take 2, Delete', async () => {
    await toggleClip(page, 'Video: Take 2', true);
    check(
      (await clip(page, 'Video: Take 2').getAttribute('aria-label'))?.endsWith('0:10.0 to 0:20.0'),
      'Take 2 runs from 0:10.0 to 0:20.0',
    );
    await tools(page).getByRole('button', { name: 'Delete', exact: true }).click();
    await waitUntil(async () => (await rowClips(page, 'Video').count()) === 2, '2 Video clips');
  });
  await step('Undo, Redo', async () => {
    await banner(page).getByRole('button', { name: 'Undo', exact: true }).click();
    await waitUntil(
      async () => (await rowClips(page, 'Video').count()) === 3,
      'Undo to bring back 3 clips',
    );
    await banner(page).getByRole('button', { name: 'Redo', exact: true }).click();
    await waitUntil(
      async () => (await rowClips(page, 'Video').count()) === 2,
      'Redo to leave 2 clips',
    );
  });

  await step('Add video (the second base)', async () => {
    await timeline(page).getByRole('button', { name: 'Add video', exact: true }).click();
    await waitUntil(
      async () => (await rowClips(page, 'Video').count()) === 3,
      'the second video to be added',
      120_000,
    );
    check(
      (await clip(page, 'Video: Take 3').getAttribute('aria-pressed')) === 'true',
      'the added video is Take 3, at the end, and selected',
    );
  });
  await step('Move earlier', async () => {
    await inspector(page).getByRole('button', { name: 'Move earlier', exact: true }).click();
    await waitUntil(
      async () => (await clip(page, 'Video: Take 2').getAttribute('aria-pressed')) === 'true',
      'the added video to become Take 2',
    );
    check(
      (await clip(page, 'Video: Take 2').getAttribute('aria-label'))?.startsWith(
        'Video: Take 2, 0:10.0 to ',
      ),
      'the moved clip starts at 0:10.0',
    );
  });
  await step('Reframe the added clip: Fit with blur', () =>
    reframe(page, 'Fit with blur', 'Take 2'),
  );

  await step('Overlay: choose the clip, credit, Crop zoom 150, Add to slot', async () => {
    run.playheads[`overlay at 2 s`] = await seek(page, 2);
    const sheet = await openTool(page, 'Overlay', 'Add overlay');
    await sheet.getByRole('button', { name: 'Choose a video or image', exact: true }).click();
    const add = sheet.getByRole('button', { name: 'Add to slot', exact: true });
    await waitUntil(() => add.isEnabled(), 'the clip to be ready to add', 120_000);
    await sheet.getByRole('textbox', { name: /^Source credit/ }).fill(CREDIT);
    const zoom = sheet.getByRole('slider', { name: 'Crop zoom' });
    await zoom.focus();
    await zoom.press('Home');
    for (let i = 0; i < 50; i += 1) {
      await zoom.press('ArrowRight');
    }
    check((await zoom.inputValue()) === '150', 'Crop zoom reads 150');
    await add.click();
    await sheetClosed(page);
    await clip(page, `Overlay 1: ${CREDIT} clip`).waitFor();
  });
  await step('tap the overlay again to clear the selection', () =>
    toggleClip(page, `Overlay 1: ${CREDIT} clip`, false),
  );
  await step('Overlay again from Recent on this device', async () => {
    const sheet = await openTool(page, 'Overlay', 'Add overlay');
    const name = basename(inputs.clip);
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    await sheet.getByRole('button', { name: new RegExp(`^${escaped}`) }).click();
    const add = sheet.getByRole('button', { name: 'Add to slot', exact: true });
    await waitUntil(() => add.isEnabled(), 'the recent clip to be ready to add');
    await add.click();
    await sheetClosed(page);
    await clip(page, `Overlay 2: ${name}`).waitFor();
    check(
      (await timeline(page).getByRole('group', { name: 'Overlay 2', exact: true }).count()) === 1,
      'a row "Overlay 2" exists',
    );
  });
  await step('select the first overlay, Bring forward', async () => {
    await toggleClip(page, `Overlay 1: ${CREDIT} clip`, true);
    await inspector(page).getByRole('button', { name: 'Bring forward', exact: true }).click();
    await clip(page, `Overlay 2: ${CREDIT} clip`).waitFor();
    await clip(page, `Overlay 1: ${basename(inputs.clip)}`).waitFor();
  });

  await step('Text: Title banner', async () => {
    const sheet = await openTool(page, 'Text', 'Text');
    const kind = sheet.getByRole('button', { name: 'Title banner', exact: true });
    if ((await kind.getAttribute('aria-pressed')) !== 'true') {
      await kind.click();
    }
    await sheet.getByRole('textbox', { name: 'Words' }).fill(TITLE_WORDS);
    await sheet.getByRole('button', { name: 'Done', exact: true }).click();
    await sheetClosed(page);
    check((await rowClips(page, 'Text').count()) === 1, 'the Text row has one clip');
    await clip(page, 'Text: Title banner').waitFor();
  });

  await step('preview at 3 s is not blank', async () => {
    run.playheads['preview at 3 s'] = await seek(page, 3);
    // Nothing the page draws over the preview may be counted: no selection box, no toast.
    await clearSelection(page);
    await waitUntil(
      async () =>
        (await page.getByRole('status').getByRole('button', { name: 'Undo' }).count()) === 0,
      'the toast to go',
    );
    await sleep(2000);
    // Only the middle of the picture is counted: clear of the rounded corners, the overlay slot
    // and the title above it, and the toast's place near the bottom.
    const box = await page.getByRole('img', { name: 'Preview, 1080 by 1920' }).boundingBox();
    if (!box) {
      throw new Error('The preview is not on screen');
    }
    const clip = {
      x: box.x + box.width * PREVIEW_COUNTED.left,
      y: box.y + box.height * PREVIEW_COUNTED.top,
      width: box.width * (PREVIEW_COUNTED.right - PREVIEW_COUNTED.left),
      height: box.height * (PREVIEW_COUNTED.bottom - PREVIEW_COUNTED.top),
    };
    const png = await page.screenshot({ clip });
    writeFileSync(join(out, 'preview-3s.png'), png);
    run.previewCounted = PREVIEW_COUNTED;
    run.previewColours = pngColours(png);
    check(
      run.previewColours >= MIN_PREVIEW_COLOURS,
      `the middle of the preview shows at least ${String(MIN_PREVIEW_COLOURS)} colours`,
    );
  });

  run.firstLaunchClips = await clipNames(page);
  run.project.length = (await readout(page)).length;

  const exported = await step('Export', async () => {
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
  });
  run.export = { seconds: exported.seconds, player: exported.player };
  check(
    exported.player.loaded,
    `the result's player loads within 30 s (${exported.player.error ?? 'no error given'})`,
  );
  check(
    exported.player.width === 1080 && exported.player.height === 1920,
    'the result plays at 1080 by 1920 in the sheet',
  );
  check(
    Math.abs(exported.player.duration - run.project.length) <= 0.1,
    `the result's length (${String(exported.player.duration)} s) is within 0.1 s of the project's`,
  );

  await step('read the description', async () => {
    const block = exported.sheet.getByRole('region', { name: 'Description' });
    run.description = (await block.locator('pre').textContent()) ?? '';
    writeFileSync(join(out, 'description.txt'), `${run.description}\n`);
    const expected = `${run.project.name}\n\nClips used:\n${CREDIT}`;
    check(run.description === expected, 'the description is the name, Clips used: and the credit');
  });

  await step('copy the exported file out', async () => {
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
    const file = join(out, 'm1-windows.mp4');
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
    run.export.bytes = statSync(file).size;
    check(run.export.bytes === size, 'the whole file was written');
  });

  await step('close the sheet, wait for the save', async () => {
    await exported.sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await sheetClosed(page);
    await banner(page).getByText('Saved on this device').waitFor({ timeout: 30_000 });
  });
  await step('back to projects: the project is listed', async () => {
    await banner(page).getByRole('button', { name: 'Back to projects' }).click();
    await newShort(page).waitFor();
    const links = page.getByRole('list', { name: 'Projects' }).getByRole('link');
    const hrefs = await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')));
    check(hrefs.includes(`#/project/${run.project.id}`), 'the project is listed');
  });
  run.diagnostics.firstLaunchEnd = await step('diagnostics at end', () => readDiagnostics(page));
  check(
    JSON.stringify(run.diagnostics.firstLaunchEnd) ===
      JSON.stringify(run.diagnostics.firstLaunchStart),
    'the diagnostics log gained no entries during the first launch',
  );
}

/**
 * The second launch: the project is listed, reopens as it was left, and the phone layout appears
 * below 900 px.
 *
 * @param page - The page.
 * @param step - Times and names each step.
 * @param inputs - The input paths.
 */
async function secondLaunch(page, step, inputs) {
  await step('projects home', () => newShort(page).waitFor({ timeout: 30_000 }));
  run.diagnostics.secondLaunchStart = await step('diagnostics at start', () =>
    readDiagnostics(page),
  );

  await step('reopen the project from the list', async () => {
    const links = page.getByRole('list', { name: 'Projects' }).getByRole('link');
    const hrefs = await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')));
    const index = hrefs.indexOf(`#/project/${run.project.id}`);
    check(index >= 0, 'the project is listed after the restart');
    run.reopen = { listedAt: index + 1, listed: hrefs.length };
    check(
      (await links.nth(index).innerText()).startsWith(run.project.name),
      'its list entry starts with its name',
    );
    await links.nth(index).click();
    await clip(page, 'Video: Take 1').waitFor({ timeout: 30_000 });
    await banner(page).getByText('Saved on this device').waitFor();
  });

  await step('it reopens as it was left', async () => {
    const names = await clipNames(page);
    run.secondLaunchClips = names;
    run.reopen.videoClips = await rowClips(page, 'Video').count();
    run.reopen.overlayRow1 = await rowClips(page, 'Overlay 1').count();
    run.reopen.overlayRow2 = await rowClips(page, 'Overlay 2').count();
    run.reopen.overlayRow3Exists =
      (await timeline(page).getByRole('group', { name: 'Overlay 3', exact: true }).count()) > 0;
    run.reopen.textClips = await rowClips(page, 'Text').count();
    run.reopen.missingMedia = await page.getByRole('button', { name: 'Locate' }).count();
    check(run.reopen.videoClips === 3, 'three Video clips');
    check(
      run.reopen.overlayRow1 === 1 && run.reopen.overlayRow2 === 1 && !run.reopen.overlayRow3Exists,
      'two overlays, on two rows',
    );
    check(
      run.reopen.textClips === 1 && (await clip(page, 'Text: Title banner').count()) === 1,
      'one title',
    );
    check(run.reopen.missingMedia === 0, 'no media is reported missing');
    check(
      JSON.stringify(names) === JSON.stringify(run.firstLaunchClips),
      'every clip has the same place and length as before the restart',
    );
    check(
      (await clip(page, `Overlay 2: ${CREDIT} clip`).count()) === 1 &&
        (await clip(page, `Overlay 1: ${basename(inputs.clip)}`).count()) === 1,
      'the credited overlay is still the one in front',
    );
  });

  await step('the title reads Proof run', async () => {
    await toggleClip(page, 'Text: Title banner', true);
    const sheet = await openTool(page, 'Text', 'Text');
    run.reopen.titleWords = await sheet.getByRole('textbox', { name: 'Words' }).inputValue();
    await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
    await sheetClosed(page);
    await toggleClip(page, 'Text: Title banner', false);
    check(run.reopen.titleWords === TITLE_WORDS, `the title's words are ${TITLE_WORDS}`);
  });

  await step('phone layout below 900 px', async () => {
    await toggleClip(page, 'Video: Take 1', true);
    const desktop = {
      inspector: await inspector(page).count(),
      clipDetails: await page.getByRole('button', { name: /^Clip details, / }).count(),
    };
    await page.setViewportSize(PHONE);
    await page.getByRole('button', { name: 'Clip details, Video: Take 1' }).waitFor();
    const phone = {
      inspector: await inspector(page).count(),
      clipDetails: await page.getByRole('button', { name: /^Clip details, / }).count(),
    };
    run.layouts = { desktop: { ...DESKTOP, ...desktop }, phone: { ...PHONE, ...phone } };
    check(desktop.inspector === 1 && desktop.clipDetails === 0, 'at 1280 px the inspector shows');
    check(phone.inspector === 0 && phone.clipDetails === 1, 'at 390 px the phone layout shows');
    await page.setViewportSize(DESKTOP);
    await toggleClip(page, 'Video: Take 1', false);
  });

  await step('back to projects', async () => {
    await banner(page).getByRole('button', { name: 'Back to projects' }).click();
    await newShort(page).waitFor();
  });
  run.diagnostics.secondLaunchEnd = await step('diagnostics at end', () => readDiagnostics(page));
  check(
    JSON.stringify(run.diagnostics.secondLaunchEnd) ===
      JSON.stringify(run.diagnostics.secondLaunchStart),
    'the diagnostics log gained no entries during the second launch',
  );
}

/**
 * Reads the arguments, runs both launches, and writes `run.json`.
 */
async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      base2: { type: 'string' },
      clip: { type: 'string' },
      out: { type: 'string' },
    },
  });
  if (!values.base || !values.base2 || !values.clip || !values.out) {
    console.error(
      'Usage: node scripts/proof-m1.mjs --base <16:9 recording> --base2 <video> --clip <video> --out <dir>',
    );
    process.exitCode = 2;
    return;
  }
  const inputs = {
    base: resolve(values.base),
    base2: resolve(values.base2),
    clip: resolve(values.clip),
  };
  const out = resolve(values.out);
  for (const [key, path] of Object.entries(inputs)) {
    if (!existsSync(path) || !statSync(path).isFile()) {
      throw new Error(`--${key}: no such file`);
    }
    if (path.includes(';')) {
      throw new Error(`--${key}: the path contains ";", which would split the app's pick list`);
    }
    // File names and sizes only: run.json never holds a path.
    run.inputs[key] = { file: basename(path), bytes: statSync(path).size };
  }
  if (!existsSync(EXE)) {
    throw new Error('The release build is missing: run `npm run tauri build` first');
  }
  mkdirSync(out, { recursive: true });

  // Ctrl+C or a stop request must not leave the app running: stop it by its pid and exit.
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ]) {
    process.on(signal, () => {
      const stopped = stopApp();
      console.log(`${signal}: ${stopped ? 'stopped the app' : 'no app was running'}; exiting`);
      run.result = 'interrupted';
      run.finishedAt = new Date().toISOString();
      writeFileSync(join(out, 'run.json'), `${JSON.stringify(run, null, 2)}\n`);
      process.exit(code);
    });
  }

  try {
    await withApp('first launch', [inputs.base, inputs.base2, inputs.clip], out, (page, step) =>
      firstLaunch(page, step, inputs, out),
    );
    await withApp('second launch', [], out, (page, step) => secondLaunch(page, step, inputs));
    const uncaught = run.console.filter((line) => /: (error|uncaught): /.test(line));
    check(uncaught.length === 0, 'the web view logged no errors');
    run.result = 'pass';
  } catch (error) {
    run.result = 'fail';
    run.failure = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    run.finishedAt = new Date().toISOString();
    writeFileSync(join(out, 'run.json'), `${JSON.stringify(run, null, 2)}\n`);
    const passed = run.checks.filter((c) => c.passed).length;
    console.log(`${run.result}: ${String(passed)} of ${String(run.checks.length)} checks passed`);
    if (run.export) {
      console.log(
        `export: ${run.export.seconds.toFixed(1)} s for ${String(run.project?.length)} s`,
      );
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
