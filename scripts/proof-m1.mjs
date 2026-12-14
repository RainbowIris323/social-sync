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
//
// Starting and stopping the app, the waits, the checks and the export's copy-out live in
// `scripts/lib/app-driver.mjs`, which `scripts/proof-m2.mjs` shares.
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';
import { inflateSync } from 'node:zlib';
import {
  banner,
  check,
  clip,
  copyExport,
  DESKTOP,
  EXE,
  exportShort,
  inspector,
  newShort,
  openTool,
  parseTime,
  PHONE,
  readDescription,
  readDiagnostics,
  readout,
  rowClips,
  run,
  sheetClosed,
  stopOnSignals,
  timeline,
  toggleClip,
  tools,
  waitUntil,
  withApp,
  writeRun,
} from './lib/app-driver.mjs';

// Node's globals that ESLint does not know in a plain script.
/* global console */

/** The ruler's height in CSS pixels (`.ruler` in `Timeline.css`); it sits on top of the rows. */
const RULER_HEIGHT = 26;
/** The part of the preview whose colours are counted, as fractions of its width and height. */
const PREVIEW_COUNTED = { left: 0.1, right: 0.9, top: 0.4, bottom: 0.85 };
/** The fewest colours (channels reduced to 16 levels) that part must show to count as a picture. */
const MIN_PREVIEW_COLOURS = 16;
const CREDIT = 'Proof Channel';
const TITLE_WORDS = 'Proof run';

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

  const exported = await step('Export', () => exportShort(page));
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
    run.description = await readDescription(exported.sheet);
    writeFileSync(join(out, 'description.txt'), `${run.description}\n`);
    const expected = `${run.project.name}\n\nClips used:\n${CREDIT}`;
    check(run.description === expected, 'the description is the name, Clips used: and the credit');
  });

  await step('copy the exported file out', () =>
    copyExport(page, join(out, 'm1-windows.mp4'), run.export),
  );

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
  stopOnSignals(out);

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
    writeRun(out);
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
