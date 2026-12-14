// The Milestone 3 proof on Windows: drives the built app through image search, a file from a
// link, paste and drop, and exports, with a local stub standing in for every outside service.
//
//   node scripts/proof-m3.mjs --base <video> --out <dir>
//
// It starts `scripts/lib/stub-sources.mjs` on `127.0.0.1` and then
// `src-tauri/target/release/social-sync.exe` (build it first with `npm run tauri build`) the way
// `scripts/proof-m2.mjs` does, through `scripts/lib/app-driver.mjs`, with the stub's origin in
// `SOCIAL_SYNC_AUTOMATION_ORIGIN`: the Rust core then asks the stub in place of Openverse and
// Wikimedia Commons, lets links to exactly that origin through its https-only and public-address
// rules, and reports the origin to the link pane, which then takes an `http` link on it. No
// request goes to a real site: the stub's answers are the saved ones in
// `src-tauri/tests/fixtures/sources/`, with every thumbnail and file link rewritten to the stub
// and the first Openverse result's title, creator and landing page made up (so no real person's
// name reaches the run or its record), and the one outside link typed (`http://example.com/a.mp4`) must be refused before any request.
//
// It drives the interface by accessible name through Playwright, with these exceptions:
//
// - the image results are found as the buttons of the results grid (`.igrid`), and a result's
//   credit is read from its credit line (`.icredit`), because their names are made from catalogue
//   text the script does not know in advance;
// - a fetch's own Cancel is found inside its progress card (`.gen`), because the sheet's footer
//   has a Cancel button with the same name;
// - the description is read from its text element, and the export is copied out of the page
//   through a wrapped `URL.createObjectURL`, as `scripts/proof-m1.mjs` describes;
// - the paste and the drops are page events built in the page (`ClipboardEvent`, `DragEvent`
//   carrying a `DataTransfer`), dispatched on the window, because the operating system's clipboard
//   and drag cannot be driven through the debugging connection;
// - the project's media folder is listed on disk (under the app's data folder in `%APPDATA%`), to
//   see that a refused or cancelled fetch leaves no file behind;
// - check 1 asks the core for its automation origin through the page's Tauri `invoke`, the same
//   command the overlay sheet calls, to see that the app took the stub's origin.
//
// The link is typed and Fetch pressed once per check, never retried: the overlay sheet asks the
// core for the automation origin as it opens, and a link pressed before the answer came would be
// refused and fail the check rather than be tried again.
//
// In one launch of the app it runs twelve checks, in order, each printed as one or more pass or
// FAIL lines starting with its number:
//
//  1. the app starts with the stub's origin, which the core reports; a project is made from
//     `--base` through an automated pick;
//  2. Add overlay → Images → `mountain lake`: at least six results; within 10 s every thumbnail
//     is a decoded picture; the Openverse-and-Commons line is on screen;
//  3. the stub saw exactly one request to each search path, each with the API user agent;
//  4. the first result makes a draft credited with that result's credit; Add to slot; one overlay;
//  5. From link → `<origin>/files/clip.mp4`: a draft with its part to use, credited `127.0.0.1`;
//  6. From link → `<origin>/files/page.html`: the web-page sentence, no draft, no new file;
//  7. From link → `<origin>/files/slow.mp4`, Cancel once bytes have arrived and the status row
//     shows: the progress goes within 2 s, no draft, no `.part` file;
//  8. From link → `http://example.com/a.mp4`: the https sentence, and the stub saw no request;
//  9. a pasted PNG opens the overlay sheet with a draft, which is added;
// 10. a dropped PNG does the same; a dropped text file shows the toast that refuses it;
// 11. the export is 1080×1920 H.264 with AAC-LC 48 kHz stereo, as long as the project, and its
//     description carries the picked result's attribution line and a line `127.0.0.1`;
// 12. the diagnostics log gained no entry, the web view logged no error and made no request off
//     the app's own hosts, and the stub saw no request it does not serve.
//
// It writes `m3-windows.mp4`, `description.txt` and `run.json` (step timings, the checks, the
// stub's requests) to the output directory, a screenshot of the page when a step fails, and
// screenshots for a person to look at: the Images pane with results at 1280 px and at 390 px
// wide (`images-1280.png`, `images-390.png`), the link pane while it fetches
// (`link-fetching-1280.png`) and its refusal of the outside link (`link-refusal-1280.png`).
// Every check prints pass or FAIL at the end; the exit code is 0 only when all pass. A check whose
// failure makes the next steps meaningless stops the run there. It always stops the app it
// started and the stub, also on Ctrl+C or SIGTERM, and it never deletes projects.
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  banner,
  check,
  clip,
  copyExport,
  DESKTOP,
  EXE,
  exportShort,
  newShort,
  openTool,
  PHONE,
  readDescription,
  readDiagnostics,
  readout,
  rowClips,
  run,
  sheetClosed,
  stopOnSignals,
  timeline,
  waitUntil,
  withApp,
  writeRun,
} from './lib/app-driver.mjs';
import { startStubSources } from './lib/stub-sources.mjs';

// Node's and the web view's globals that ESLint does not know in a plain script.
/* global atob, ClipboardEvent, console, DataTransfer, DragEvent, File, window */

/** What is searched for. */
const QUERY = 'mountain lake';
/** The fewest results the search must show. */
const MIN_RESULTS = 6;
/** How long the thumbnails may take to arrive and decode, in milliseconds. */
const THUMBNAILS_MS = 10_000;
/** The user agent the core sends to the image services' APIs. */
const API_USER_AGENT = /^SocialSync\/\d+\.\d+\.\d+ \(https:\/\/github\.com\/.+\)$/;
/** The paths the core asks for a search, on the stub. */
const OPENVERSE_SEARCH = '/openverse/v1/images/';
const COMMONS_API = '/commons/w/api.php';
/**
 * The first result: the first Openverse record of the saved answer (results take turns,
 * Openverse first), whose title, creator and landing page the stub replaces with made-up ones
 * (`FIRST_OPENVERSE` in `scripts/lib/stub-sources.mjs`); its licence is the saved record's. Its
 * credit is `<creator> · <licence>`, and its attribution follows the core's form,
 * `"<title>" by <creator>. Licence: <licence> (<licence link>). Source: <page>`.
 */
const FIRST_TITLE = 'Mountain lake at dawn';
const FIRST_CREDIT = 'Ann Example · Public domain';
const FIRST_ATTRIBUTION =
  '"Mountain lake at dawn" by Ann Example. Licence: Public domain (https://creativecommons.org/publicdomain/mark/1.0/). Source: https://example.org/photos/1';
/** The credit of an overlay fetched from the stub: the link's host. */
const LINK_CREDIT = '127.0.0.1';
/** The outside link that must be refused without a request. */
const OUTSIDE_LINK = 'http://example.com/a.mp4';
/** The interface's sentences. */
const IMAGES_LINE =
  'Images come from Openverse and Wikimedia Commons, which do not endorse this app.';
const WEB_PAGE =
  'This link is a web page or another kind of file, not a video or image. Download the file yourself, then use From file.';
const HTTPS_ONLY = 'Only links that start with https:// can be fetched.';
const NOT_VISUAL = 'Only a video or an image can be added this way.';
const CREDIT_FIELD = /^Source credit/;
const LINK_FIELD = 'Link to a video or image file';
/** How long the fetch's progress may stay after Cancel, in milliseconds. */
const CANCEL_MS = 2000;
/** How far an exported stream's length may be from the project's, in seconds. */
const LENGTH_TOLERANCE_S = 0.1;
/** The hosts the web view loads the app from and talks to the core through. */
const APP_HOSTS = new Set(['tauri.localhost', 'ipc.localhost', 'asset.localhost']);

/** The stub, once started. */
let stub = null;

/**
 * Records a check, like `check`, without stopping the run when it fails: for the checks after
 * which the next steps still mean something.
 *
 * @param condition - The condition.
 * @param message - What must be true, as a sentence.
 * @returns Whether it holds.
 */
function expect(condition, message) {
  run.checks.push({ check: message, passed: Boolean(condition) });
  return Boolean(condition);
}

/**
 * Runs ffprobe and returns what it printed.
 *
 * @param args - Its arguments.
 * @returns Its standard output.
 */
function ffprobe(args) {
  const result = spawnSync('ffprobe', args, {
    encoding: 'utf8',
    timeout: 300_000,
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`ffprobe could not run: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`ffprobe exited with ${String(result.status)}: ${result.stderr.slice(-500)}`);
  }
  return result.stdout;
}

/**
 * Reads a file's streams with ffprobe, as `scripts/proof-m2.mjs` does.
 *
 * @param file - The file.
 * @returns The video and audio streams' fields, numbers as numbers.
 */
function probe(file) {
  const stdout = ffprobe([
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type,codec_name,profile,width,height,r_frame_rate,sample_rate,channels,duration',
    '-of',
    'json',
    file,
  ]);
  const streams = JSON.parse(stdout).streams ?? [];
  const pick = (type) => {
    const stream = streams.find((s) => s.codec_type === type);
    return stream
      ? {
          ...stream,
          duration: Number(stream.duration),
          sample_rate: stream.sample_rate === undefined ? undefined : Number(stream.sample_rate),
        }
      : null;
  };
  return { video: pick('video'), audio: pick('audio'), streams: streams.length };
}

/**
 * The folder the app keeps a project's copied and fetched files in:
 * `%APPDATA%\<app identifier>\media\<project id>`.
 *
 * @param projectId - The project's id.
 * @returns The folder's path.
 */
function mediaFolder(projectId) {
  const config = fileURLToPath(new URL('../src-tauri/tauri.conf.json', import.meta.url));
  const { identifier } = JSON.parse(readFileSync(config, 'utf8'));
  if (!process.env.APPDATA) {
    throw new Error('APPDATA is not set: the app data folder cannot be found');
  }
  return join(process.env.APPDATA, identifier, 'media', projectId);
}

/**
 * Lists the files in the project's media folder.
 *
 * @returns Their names, sorted; none when the folder does not exist yet.
 */
function mediaFiles() {
  const folder = mediaFolder(run.project.id);
  return existsSync(folder) ? readdirSync(folder).sort() : [];
}

/** The overlay clips on the timeline, on any overlay row. */
const overlayClips = (page) => timeline(page).getByRole('button', { name: /^Overlay \d+: / });

/**
 * Tells whether the page really is a given width, after `setViewportSize`.
 *
 * @param page - The page.
 * @param width - The width.
 * @returns Whether `window.innerWidth` is that width.
 */
async function isWidth(page, width) {
  return (await page.evaluate(() => window.innerWidth)) === width;
}

/**
 * Saves a screenshot for a person to look at, after the sheet's slide-in.
 *
 * @param page - The page.
 * @param out - The output directory.
 * @param file - The file's name.
 */
async function shot(page, out, file) {
  await sleep(600);
  await page.screenshot({ path: join(out, file) });
  run.screenshots.push(file);
}

/**
 * Opens the Overlay tool's sheet and chooses one of its ways in.
 *
 * @param page - The page, in the editor with no sheet open.
 * @param way - `From file`, `From link` or `Images`.
 * @returns The sheet.
 */
async function openOverlay(page, way) {
  const sheet = await openTool(page, 'Overlay', 'Add overlay');
  const ways = sheet.getByRole('group', { name: 'Where the overlay comes from' });
  const button = ways.getByRole('button', { name: way, exact: true });
  await button.click();
  await waitUntil(
    async () => (await button.getAttribute('aria-pressed')) === 'true',
    `${way} to be chosen`,
  );
  return sheet;
}

/**
 * Types a link into the link pane and presses Fetch, once.
 *
 * @param sheet - The overlay sheet, on "From link".
 * @param link - The link.
 */
async function fetchLink(sheet, link) {
  await sheet.getByRole('textbox', { name: LINK_FIELD }).fill(link);
  await sheet.getByRole('button', { name: 'Fetch', exact: true }).click();
}

/**
 * Closes the sheet with its Close button.
 *
 * @param page - The page.
 * @param sheet - The sheet.
 */
async function closeSheet(page, sheet) {
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await sheetClosed(page);
}

/**
 * Presses "Add to slot" and waits for the sheet to close and the overlay to show.
 *
 * @param page - The page.
 * @param sheet - The overlay sheet, with a draft.
 * @param count - How many overlays the timeline must then have.
 */
async function addToSlot(page, sheet, count) {
  await sheet.getByRole('button', { name: 'Add to slot', exact: true }).click();
  await sheetClosed(page);
  await waitUntil(
    async () => (await overlayClips(page).count()) === count,
    `${String(count)} overlays on the timeline`,
  ).catch(() => undefined);
  await clearSelection(page);
}

/**
 * Clears the timeline's selection by pressing the selected clip again, so that the Overlay tool
 * opens "Add overlay" (with an overlay selected it opens "Edit overlay" on it).
 *
 * @param page - The page, in the editor with no sheet open.
 */
async function clearSelection(page) {
  const selected = timeline(page).getByRole('button', { pressed: true });
  if ((await selected.count()) > 0) {
    await selected.first().click();
    await waitUntil(async () => (await selected.count()) === 0, 'the selection to clear');
  }
}

/**
 * Waits for the overlay sheet to show a draft (its credit field).
 *
 * @param sheet - The overlay sheet, open or about to open.
 * @returns Whether it did within 30 s.
 */
async function drafted(sheet) {
  return sheet
    .getByRole('textbox', { name: CREDIT_FIELD })
    .waitFor({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
}

/**
 * Dispatches a paste or a drop carrying one file on the window, built in the page.
 *
 * @param page - The page.
 * @param kind - `paste` or `drop` (a drop is preceded by a `dragover`).
 * @param file - The file: its name, type and bytes in base64.
 * @returns What the page saw: how many files the event carried and whether each event's default
 *   was prevented.
 */
async function dispatchFile(page, kind, file) {
  return page.evaluate(
    ([how, name, type, base64]) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], name, { type }));
      const init = { bubbles: true, cancelable: true };
      if (how === 'paste') {
        const event = new ClipboardEvent('paste', { ...init, clipboardData: data });
        const files = event.clipboardData?.files.length ?? 0;
        return { files, prevented: [!window.dispatchEvent(event)] };
      }
      const over = new DragEvent('dragover', { ...init, dataTransfer: data });
      const drop = new DragEvent('drop', { ...init, dataTransfer: data });
      const files = drop.dataTransfer?.files.length ?? 0;
      return { files, prevented: [!window.dispatchEvent(over), !window.dispatchEvent(drop)] };
    },
    [kind, file.name, file.type, file.bytes.toString('base64')],
  );
}

/**
 * The launch: the twelve checks up to the export and the diagnostics.
 *
 * @param page - The page.
 * @param step - Times and names each step.
 * @param inputs - The input paths and the fixtures pasted and dropped.
 * @param out - The output directory.
 */
async function launch(page, step, inputs, out) {
  run.offAppRequests = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['data:', 'blob:'].includes(url.protocol) && !APP_HOSTS.has(url.hostname)) {
      run.offAppRequests.push(request.url());
    }
  });
  run.screenshots = [];
  const requestCount = () => stub.requests.length;

  // 1. The app starts with the stub's origin; a project from the base.
  await step('projects home', () => newShort(page).waitFor({ timeout: 30_000 }));
  run.diagnostics.start = await step('diagnostics at start', () => readDiagnostics(page));
  await step('1. the core reports the stub origin', async () => {
    run.reportedOrigin = await page.evaluate(() =>
      window.__TAURI_INTERNALS__.invoke('automation_origin'),
    );
    check(
      run.reportedOrigin === stub.origin,
      `1. the core reports the stub's origin as its automation origin (${String(run.reportedOrigin)})`,
    );
  });
  await step('1. New short from the base', async () => {
    await newShort(page).click();
    await page.waitForURL(/#\/project\//, { timeout: 120_000 });
    await clip(page, 'Video: Take 1').waitFor({ timeout: 30_000 });
    const name = basename(inputs.base, extname(inputs.base));
    run.project = { id: new URL(page.url()).hash.replace('#/project/', ''), name };
    check(
      (await rowClips(page, 'Video').count()) === 1,
      `1. a project is made from the base through an automated pick (${name}, one Video clip)`,
    );
    run.project.length = (await readout(page)).length;
    run.mediaFiles = { start: mediaFiles() };
  });

  // 2. Images: search.
  let sheet = await step('2. Images: search', async () => {
    const images = await openOverlay(page, 'Images');
    await images.getByRole('searchbox', { name: 'Search for an image' }).fill(QUERY);
    await images.getByRole('button', { name: 'Search', exact: true }).click();
    return images;
  });
  const results = sheet.locator('.igrid').getByRole('button');
  await step('2. results and thumbnails', async () => {
    const count = await waitUntil(
      async () => {
        const n = await results.count();
        return n >= MIN_RESULTS ? n : null;
      },
      `at least ${String(MIN_RESULTS)} results`,
      30_000,
    ).catch(() => 0);
    run.search = { results: count };
    check(
      count >= MIN_RESULTS,
      `2. the search shows at least ${String(MIN_RESULTS)} results (${String(count)})`,
    );
    const started = Date.now();
    const thumbnails = () =>
      results.evaluateAll((buttons) =>
        buttons.map((button) => {
          const img = button.querySelector('img');
          return img ? img.naturalWidth : -1;
        }),
      );
    const widths = await waitUntil(
      async () => {
        const all = await thumbnails();
        return all.every((width) => width > 0) ? all : null;
      },
      'every thumbnail to be drawn',
      THUMBNAILS_MS,
    ).catch(() => thumbnails());
    run.search.thumbnailWidths = widths;
    run.search.thumbnailSeconds = (Date.now() - started) / 1000;
    expect(
      widths.length === count &&
        widths.every((width) => width > 0) &&
        run.search.thumbnailSeconds <= THUMBNAILS_MS / 1000,
      `2. within ${String(THUMBNAILS_MS / 1000)} s every thumbnail is a picture with a natural width above 0 (${widths.join(', ')}; ${String(run.search.thumbnailSeconds)} s)`,
    );
    expect(
      await sheet.getByText(IMAGES_LINE).isVisible(),
      '2. the line about Openverse and Wikimedia Commons is on screen',
    );
  });
  await step('screenshots of the Images pane', async () => {
    await shot(page, out, `images-${String(DESKTOP.width)}.png`);
    await page.setViewportSize(PHONE);
    if (await isWidth(page, PHONE.width)) {
      await shot(page, out, `images-${String(PHONE.width)}.png`);
    } else {
      run.phoneScreenshot = 'skipped: the web view did not take the phone width';
      console.log(`The web view did not take ${String(PHONE.width)} px; no phone screenshot`);
    }
    await page.setViewportSize(DESKTOP);
    await waitUntil(() => isWidth(page, DESKTOP.width), 'the desktop width again');
  });

  // 3. One request to each search path, with the API user agent.
  await step('3. the search requests', () => {
    for (const [name, path] of [
      ['Openverse', OPENVERSE_SEARCH],
      ['Commons', COMMONS_API],
    ]) {
      const seen = stub.requests.filter((r) => r.path === path);
      expect(
        seen.length === 1 && API_USER_AGENT.test(seen[0].userAgent),
        `3. the stub saw exactly one ${name} search request (${String(seen.length)}), with the API user agent (${seen.map((r) => r.userAgent).join(' | ')})`,
      );
    }
  });

  // 4. Pick the first result.
  await step('4. pick the first result', async () => {
    const first = results.first();
    const label = (await first.getAttribute('aria-label')) ?? '';
    const shown = await first.locator('.icredit').innerText();
    run.picked = { label, credit: shown };
    check(label.startsWith(`${FIRST_TITLE}, `), `4. the first result is "${FIRST_TITLE}"`);
    await first.click();
    const credit = sheet.getByRole('textbox', { name: CREDIT_FIELD });
    await credit.waitFor({ timeout: 30_000 });
    const value = await credit.inputValue();
    run.picked.field = value;
    check(
      value === shown && value === FIRST_CREDIT,
      `4. a draft appears and its credit field holds the result's credit ("${value}")`,
    );
    await addToSlot(page, sheet, 1);
    check(
      (await overlayClips(page).count()) === 1,
      '4. after Add to slot the timeline has one overlay',
    );
  });

  // 5. A clip from a link on the stub.
  await step('5. From link: a clip', async () => {
    sheet = await openOverlay(page, 'From link');
    await fetchLink(sheet, `${stub.origin}/files/clip.mp4`);
    const credit = sheet.getByRole('textbox', { name: CREDIT_FIELD });
    const refusal = sheet.getByRole('alert');
    await credit.or(refusal).first().waitFor({ timeout: 30_000 });
    if ((await refusal.count()) > 0) {
      check(false, `5. the link is fetched (it said: ${await refusal.innerText()})`);
    }
    await sheet.getByRole('group', { name: 'Part to use' }).waitFor();
    const value = await credit.inputValue();
    check(
      value === LINK_CREDIT,
      `5. a draft with its part to use appears, credited "${LINK_CREDIT}" ("${value}")`,
    );
    await addToSlot(page, sheet, 2);
    check(
      (await overlayClips(page).count()) === 2,
      '5. after Add to slot the timeline has two overlays',
    );
    run.mediaFiles.afterClip = mediaFiles();
  });

  // 6. A web page.
  await step('6. From link: a web page', async () => {
    const before = mediaFiles();
    sheet = await openOverlay(page, 'From link');
    await fetchLink(sheet, `${stub.origin}/files/page.html`);
    const alert = sheet.getByRole('alert');
    await alert.waitFor({ timeout: 30_000 });
    const said = await alert.innerText();
    run.webPage = { said };
    expect(said.includes(WEB_PAGE), `6. the web-page sentence is shown ("${said}")`);
    expect(
      stub.requests.some((r) => r.path === '/files/page.html'),
      '6. the core asked the stub for the page',
    );
    expect(
      (await sheet.getByRole('textbox', { name: CREDIT_FIELD }).count()) === 0,
      '6. no draft is made',
    );
    const after = mediaFiles();
    run.webPage.mediaFiles = after;
    expect(
      JSON.stringify(after) === JSON.stringify(before),
      `6. the project's media folder has no new file (${after.join(', ')})`,
    );
    await closeSheet(page, sheet);
  });

  // 7. A slow file, cancelled.
  await step('7. From link: cancel a slow fetch', async () => {
    const before = mediaFiles();
    sheet = await openOverlay(page, 'From link');
    await fetchLink(sheet, `${stub.origin}/files/slow.mp4`);
    const progress = sheet.getByRole('progressbar', { name: 'Fetching the file' });
    const arrived = await waitUntil(
      async () =>
        (await progress.count()) > 0 && Number(await progress.getAttribute('aria-valuenow')) > 0
          ? await progress.getAttribute('aria-valuenow')
          : null,
      'the fetch to show progress',
      30_000,
    );
    run.slow = { progressShown: `${String(arrived)}%`, duringFetch: mediaFiles() };
    expect(
      run.slow.duringFetch.some((name) => name.endsWith('.part')),
      `7. while the fetch runs, its .part file is in the project's media folder (${run.slow.duringFetch.join(', ')})`,
    );
    await shot(page, out, `link-fetching-${String(DESKTOP.width)}.png`);
    const status = sheet.getByText('Fetching the file', { exact: true });
    // Without the row on screen first, its going would prove nothing.
    expect((await status.count()) > 0, '7. before Cancel the status row says "Fetching the file"');
    const pressed = Date.now();
    await sheet.locator('.gen').getByRole('button', { name: 'Cancel', exact: true }).click();
    const gone = await waitUntil(
      async () => (await status.count()) === 0,
      'the progress to go',
      CANCEL_MS,
    )
      .then(() => true)
      .catch(() => false);
    run.slow.goneAfterSeconds = gone ? (Date.now() - pressed) / 1000 : null;
    expect(
      gone && run.slow.goneAfterSeconds <= CANCEL_MS / 1000,
      `7. after Cancel the progress goes within ${String(CANCEL_MS / 1000)} s (${String(run.slow.goneAfterSeconds)} s)`,
    );
    expect(
      (await sheet.getByRole('textbox', { name: CREDIT_FIELD }).count()) === 0,
      '7. no draft is made',
    );
    const entry = stub.requests.find((r) => r.path === '/files/slow.mp4');
    const left = await waitUntil(
      () => entry?.clientLeft === true,
      'the stub to see the client go',
      10_000,
    )
      .then(() => true)
      .catch(() => false);
    run.slow.clientLeft = left;
    expect(left, '7. the stub saw the app close the connection');
    const after = await waitUntil(
      () => {
        const files = mediaFiles();
        return files.some((name) => name.endsWith('.part')) ? null : files;
      },
      'no .part file',
      5000,
    ).catch(() => mediaFiles());
    run.slow.mediaFiles = after;
    expect(
      !after.some((name) => name.endsWith('.part')) &&
        JSON.stringify(after) === JSON.stringify(before),
      `7. no .part file, and no other new file, is left in the project's media folder (${after.join(', ')})`,
    );
    await closeSheet(page, sheet);
  });

  // 8. An outside link.
  await step('8. From link: an outside http link', async () => {
    const before = requestCount();
    sheet = await openOverlay(page, 'From link');
    await fetchLink(sheet, OUTSIDE_LINK);
    const alert = sheet.getByRole('alert');
    await alert.waitFor();
    const said = await alert.innerText();
    await shot(page, out, `link-refusal-${String(DESKTOP.width)}.png`);
    // Time for a request to have been made, had one been sent.
    await sleep(1000);
    run.outside = { said, requestsBefore: before, requestsAfter: requestCount() };
    expect(said.includes(HTTPS_ONLY), `8. the https sentence is shown ("${said}")`);
    expect(
      requestCount() === before,
      `8. the stub's request count has not changed (${String(before)}, then ${String(requestCount())})`,
    );
    await closeSheet(page, sheet);
  });

  // 9. Paste.
  await step('9. paste a PNG', async () => {
    const seen = await dispatchFile(page, 'paste', inputs.png);
    run.paste = seen;
    check(seen.files === 1, '9. the paste event carries the PNG');
    sheet = page.getByRole('dialog', { name: 'Add overlay', exact: true });
    expect(seen.prevented.every(Boolean), "9. the paste's default is prevented");
    check(await drafted(sheet), '9. the overlay sheet opens with a draft of the pasted image');
    await addToSlot(page, sheet, 3);
    check(
      (await overlayClips(page).count()) === 3,
      '9. after Add to slot the timeline has three overlays',
    );
  });

  // 10. Drop.
  await step('10. drop a PNG, then a text file', async () => {
    const seen = await dispatchFile(page, 'drop', inputs.png);
    run.drop = { png: seen };
    check(seen.files === 1, '10. the drop event carries the PNG');
    sheet = page.getByRole('dialog', { name: 'Add overlay', exact: true });
    expect(
      seen.prevented.every(Boolean),
      "10. the dragover's and the drop's defaults are prevented (the window does not open the file)",
    );
    check(await drafted(sheet), '10. the overlay sheet opens with a draft of the dropped image');
    await addToSlot(page, sheet, 4);
    check(
      (await overlayClips(page).count()) === 4,
      '10. after Add to slot the timeline has four overlays',
    );
    const text = await dispatchFile(page, 'drop', inputs.text);
    run.drop.text = text;
    const toast = page.getByText(NOT_VISUAL, { exact: true });
    const shown = await toast
      .waitFor({ timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    expect(shown, `10. a dropped text file shows the toast "${NOT_VISUAL}"`);
    expect((await page.getByRole('dialog').count()) === 0, '10. no sheet opens for the text file');
  });

  // 11. Export.
  run.export = {};
  const exported = await step('11. export', () => exportShort(page));
  run.export.seconds = exported.seconds;
  run.export.player = exported.player;
  check(
    exported.player.loaded,
    `11. the result's player loads (${exported.player.error ?? 'no error given'})`,
  );
  await step('11. copy the exported file out', () =>
    copyExport(page, join(out, 'm3-windows.mp4'), run.export),
  );
  await step('11. read the description', async () => {
    run.description = await readDescription(exported.sheet);
    writeFileSync(join(out, 'description.txt'), `${run.description}\n`);
    const lines = run.description.split('\n');
    expect(
      lines.includes(FIRST_ATTRIBUTION),
      "11. the description carries the picked result's full attribution line",
    );
    expect(lines.includes(LINK_CREDIT), `11. the description has the line "${LINK_CREDIT}"`);
  });
  await step('close the Export sheet, wait for the save', async () => {
    await exported.sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await sheetClosed(page);
    await banner(page).getByText('Saved on this device').waitFor({ timeout: 30_000 });
  });
  await step('back to projects', async () => {
    await banner(page).getByRole('button', { name: 'Back to projects' }).click();
    await newShort(page).waitFor();
  });
  run.diagnostics.end = await step('12. diagnostics at end', () => readDiagnostics(page));
  expect(
    JSON.stringify(run.diagnostics.end) === JSON.stringify(run.diagnostics.start),
    '12. the diagnostics log gained no entries',
  );
}

/**
 * Checks the exported file's streams and lengths.
 *
 * @param out - The output directory.
 */
function checkFile(out) {
  const streams = probe(join(out, 'm3-windows.mp4'));
  run.ffprobe = streams;
  const { video, audio } = streams;
  const length = run.project.length;
  expect(
    video?.codec_name === 'h264' && video.width === 1080 && video.height === 1920,
    `11. the export's picture is H.264 1080×1920 (${String(video?.codec_name)} ${String(video?.width)}×${String(video?.height)})`,
  );
  expect(
    audio?.codec_name === 'aac' &&
      audio.profile === 'LC' &&
      audio.sample_rate === 48_000 &&
      audio.channels === 2,
    `11. the export's sound is AAC-LC 48 kHz stereo (${String(audio?.codec_name)} ${String(audio?.profile)} ${String(audio?.sample_rate)} Hz, ${String(audio?.channels)} channels)`,
  );
  for (const [what, stream] of [
    ['picture', video],
    ['sound', audio],
  ]) {
    expect(
      stream !== null && Math.abs(stream.duration - length) <= LENGTH_TOLERANCE_S,
      `11. the export's ${what} (${String(stream?.duration)} s) is within ${String(LENGTH_TOLERANCE_S)} s of the project's length (${String(length)} s)`,
    );
  }
}

/**
 * Reads the arguments, starts the stub, runs the launch, checks the file, and writes `run.json`.
 */
async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      out: { type: 'string' },
    },
  });
  if (!values.base || !values.out) {
    console.error('Usage: node scripts/proof-m3.mjs --base <video> --out <dir>');
    process.exitCode = 2;
    return;
  }
  const base = resolve(values.base);
  const out = resolve(values.out);
  if (!existsSync(base) || !statSync(base).isFile()) {
    throw new Error('--base: no such file');
  }
  if (base.includes(';')) {
    throw new Error('--base: the path contains ";", which would split the app\'s pick list');
  }
  // File names and sizes only: run.json never holds a path.
  run.inputs.base = { file: basename(base), bytes: statSync(base).size };
  if (!existsSync(EXE)) {
    throw new Error('The release build is missing: run `npm run tauri build` first');
  }
  mkdirSync(out, { recursive: true });
  const fixture = (path) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)));
  const inputs = {
    base,
    png: { name: 'pasted.png', type: 'image/png', bytes: fixture('tests/fixtures/card.png') },
    text: { name: 'notes.txt', type: 'text/plain', bytes: Buffer.from('Some notes.\n') },
  };

  // Ctrl+C or a stop request must not leave the app running: stop it by its pid and exit.
  stopOnSignals(out);

  try {
    stub = await startStubSources({
      log: (line) => {
        console.error(line);
      },
    });
    run.stub = { origin: stub.origin, requests: stub.requests };
    // The app is started with this process's environment, so the origin reaches it from here.
    process.env.SOCIAL_SYNC_AUTOMATION_ORIGIN = stub.origin;
    await withApp('launch', [base], out, (page, step) => launch(page, step, inputs, out));
    const uncaught = run.console.filter((line) => /: (error|uncaught): /.test(line));
    expect(uncaught.length === 0, '12. the web view logged no errors');
    expect(
      run.offAppRequests.length === 0,
      `12. the web view made no request off the app's own hosts while the script was attached (${run.offAppRequests.join(', ')})`,
    );
    const unserved = stub.requests.filter((r) => !r.served);
    expect(
      unserved.length === 0,
      `12. the stub saw no request it does not serve (${unserved.map((r) => `${r.method} ${r.path}${r.query}`).join(', ')})`,
    );
    checkFile(out);
    run.result = run.checks.every((c) => c.passed) ? 'pass' : 'fail';
  } catch (error) {
    run.result = 'fail';
    run.failure = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    await stub?.close();
    run.finishedAt = new Date().toISOString();
    writeRun(out);
    for (const c of run.checks) {
      console.log(`${c.passed ? 'pass' : 'FAIL'}  ${c.check}`);
    }
    if (run.failure) {
      console.log(`stopped: ${run.failure}; the checks after it did not run`);
    }
    const passed = run.checks.filter((c) => c.passed).length;
    console.log(`${run.result}: ${String(passed)} of ${String(run.checks.length)} checks passed`);
    if (run.export?.seconds !== undefined) {
      console.log(
        `export: ${run.export.seconds.toFixed(1)} s for ${String(run.project?.length)} s, ${String(run.export.bytes)} bytes`,
      );
    }
    console.log(`stub: ${String(stub?.requests.length ?? 0)} requests`);
    if (run.result !== 'pass') {
      process.exitCode = 1;
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
