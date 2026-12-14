// The Milestone 2 sound proof on Windows: drives the built app to make a short, export it without
// music, add a music file through the Music sheet, set the volumes, export again, and checks the
// exported files with ffprobe and ffmpeg.
//
//   node scripts/proof-m2.mjs --base <video> --music <audio file> --out <dir> [--tone <Hz>]
//
// It starts `src-tauri/target/release/social-sync.exe` (build it first with `npm run tauri build`)
// the way `scripts/proof-m1.mjs` does, through `scripts/lib/app-driver.mjs`: WebView2 remote
// debugging on port 9333, `SOCIAL_SYNC_AUTOMATION_PICKS` holding the base and then the music, so
// "New short" takes the base and the Music sheet's "Choose a music file" takes the music without
// a dialog. It drives the interface by accessible name through Playwright, with the two
// exceptions `proof-m1.mjs` describes (the description is read from its text element, and the
// export is copied out of the page through a wrapped `URL.createObjectURL`); this script does not
// move the playhead by position.
//
// In one launch of the app it:
//
// 1. makes a short from `--base`; straight after it opens, presses Play, waits for the playhead to
//    move, plays on for a second and presses Pause, then goes back to the projects and requires
//    that the diagnostics log gained no entry (a sound that failed to start records one), and
//    opens the project again from the list; then exports it before any music is added
//    (`no-music.mp4`);
// 2. adds `--music` with the Music sheet: the Music row must show the clip, named `Music: …`;
// 3. types an NCS-form credit into the Music panel's "Credit, added to your description";
// 4. sets Music to 60 % and switches "Lower music while you talk" off in the Volume sheet;
// 5. presses Play (the playhead must move) and Pause (it must hold);
// 6. exports again (`m2-windows.mp4`): the description must carry the credit and the line
//    `@nocopyrightsounds #ncs`; ffprobe must find 1080×1920 H.264 and AAC-LC 48 kHz stereo, each
//    as long as the project;
// 7. measures the energy near `--tone` (ffmpeg `bandpass` + `volumedetect`) in both exports: the
//    music export's reading must be at least `MIN_TONE_RISE_DB` above the no-music export's. Pick
//    a base whose own sound is quiet at that tone (the script prints the base's reading too) and
//    music that carries it.
//
// The diagnostics log, read on the projects home at the start and the end, must gain no entries,
// and the web view must log no errors. It writes `no-music.mp4`, `m2-windows.mp4`,
// `description.txt` and `run.json` (step timings, the checks, the readings) to the output
// directory, and a screenshot of the page when a step fails. It also saves screenshots for a
// person to look at (not checked): the Music panel, the Music sheet and the Volume sheet, at the
// desktop size and at a phone's width (`music-panel-<width>.png`, `music-sheet-<width>.png`,
// `volume-sheet-<width>.png`).
//
// It never presses "Open ncs.io" (that would open the system browser), and it makes no network
// request itself; it records any request the web view makes to ncs.io while it is attached, and
// fails if there is one. Every check prints pass or FAIL at the end; the exit code is 0 only when
// all pass. A check whose failure makes the next steps meaningless stops the run there. It always
// stops the app it started, also on Ctrl+C or SIGTERM, and it never deletes projects.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';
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
  PHONE,
  readDescription,
  readDiagnostics,
  readout,
  rowClips,
  run,
  sheetClosed,
  stopOnSignals,
  waitUntil,
  withApp,
  writeRun,
} from './lib/app-driver.mjs';
import { toneRises } from './lib/tone.mjs';

// Node's globals that ESLint does not know in a plain script.
/* global console, window */

/** The credit typed into the Music panel, in the form NCS's "Copy credit" gives. */
const CREDIT = [
  'Song: Test Artist - Test Song [NCS Release]',
  'Music provided by NoCopyrightSounds',
  'Free Download/Stream: https://ncs.io/test',
].join('\n');
/** The line the description must carry for a credit that names NoCopyrightSounds. */
const NCS_TAGS = '@nocopyrightsounds #ncs';
/** The Music volume set in the Volume sheet, in percent. */
const MUSIC_PERCENT = 60;
/** How far above the no-music export the music export's reading at the tone must be, in dB. */
const MIN_TONE_RISE_DB = 10;
/** The band-pass filter's quality factor for the tone reading. */
const TONE_Q = 10;
/** How far an exported stream's length may be from the project's, in seconds. */
const LENGTH_TOLERANCE_S = 0.1;
/** How long Play runs before Pause, and how long the playhead must then hold, in milliseconds. */
const PLAY_MS = 1000;
const HOLD_MS = 1000;
/** Requests to these hosts are recorded; there must be none. */
const NCS_HOST = /(^|\.)ncs\.io$/i;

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
 * Runs ffprobe or ffmpeg and returns what it printed.
 *
 * @param tool - `ffprobe` or `ffmpeg`.
 * @param args - Its arguments.
 * @returns Its standard output and standard error.
 */
function runTool(tool, args) {
  const result = spawnSync(tool, args, { encoding: 'utf8', timeout: 300_000, windowsHide: true });
  if (result.error) {
    throw new Error(`${tool} could not run: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${tool} exited with ${String(result.status)}: ${result.stderr.slice(-500)}`);
  }
  return { stdout: result.stdout, stderr: result.stderr };
}

/**
 * Reads a file's streams with ffprobe.
 *
 * @param file - The file.
 * @returns The video and audio streams' fields, numbers as numbers.
 */
function probe(file) {
  const { stdout } = runTool('ffprobe', [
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
 * Measures the mean level of a file's sound near one frequency: ffmpeg's `bandpass` around it,
 * then `volumedetect`.
 *
 * @param file - The file.
 * @param hz - The frequency.
 * @returns The mean volume in dB.
 */
function toneLevel(file, hz) {
  const { stderr } = runTool('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-i',
    file,
    '-vn',
    '-af',
    `bandpass=f=${String(hz)}:width_type=q:width=${String(TONE_Q)},volumedetect`,
    '-f',
    'null',
    '-',
  ]);
  const match = /mean_volume: (-?[\d.]+|-inf) dB/.exec(stderr);
  if (!match) {
    throw new Error(`No volume reading for ${basename(file)}`);
  }
  return match[1] === '-inf' ? -Infinity : Number(match[1]);
}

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
 * Reads the name of the clip on the Music row.
 *
 * @param page - The page.
 * @returns Its accessible name, such as `Music: music, 0:00.0 to 0:05.0`.
 */
async function musicClipName(page) {
  return (await rowClips(page, 'Music').first().getAttribute('aria-label')) ?? '';
}

/**
 * Saves the three screenshots for a person to look at, at the page's current size: the editor
 * with the music clip selected and its panel open, the Music sheet, the Volume sheet. It leaves
 * the project as it was: the sheets are closed without a change.
 *
 * @param page - The page, in the editor, with the music clip selected.
 * @param out - The output directory.
 * @param size - The page's size.
 * @param musicClip - The music clip's row and label, as the transport names it: `Music: …`.
 * @returns The names of the files written (names only: run.json never holds a path).
 */
async function screenshots(page, out, size, musicClip) {
  const files = [];
  const shot = async (name) => {
    // Let the sheet's slide-in finish before the picture.
    await sleep(600);
    const file = `${name}-${String(size.width)}.png`;
    await page.screenshot({ path: join(out, file) });
    files.push(file);
  };
  const narrow = size.width < 900;
  if (narrow) {
    // On a phone the clip panel is a sheet that the transport's clip label opens.
    await page.getByRole('button', { name: `Clip details, ${musicClip}` }).click();
    const sheet = page.getByRole('dialog', { name: 'Selected clip', exact: true });
    await sheet.getByRole('textbox', { name: 'Credit, added to your description' }).waitFor();
    await shot('music-panel');
    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await sheetClosed(page);
  } else {
    await inspector(page)
      .getByRole('textbox', { name: 'Credit, added to your description' })
      .waitFor();
    await shot('music-panel');
  }
  const music = await openTool(page, 'Music', 'Music');
  await shot('music-sheet');
  await music.getByRole('button', { name: 'Close', exact: true }).click();
  await sheetClosed(page);
  const volume = await openTool(page, 'Volume', 'Volume');
  await shot('volume-sheet');
  await volume.getByRole('button', { name: 'Done', exact: true }).click();
  await sheetClosed(page);
  return files;
}

/**
 * Exports the project and copies the file out, checking what the Export sheet shows.
 *
 * @param page - The page, in the editor.
 * @param step - Times and names each step.
 * @param label - The export's name in the step and the checks.
 * @param file - Where to write the file.
 * @returns What the export recorded, and the Export sheet.
 */
async function exportTo(page, step, label, file) {
  const exported = await step(`Export (${label})`, () => exportShort(page));
  const record = { seconds: exported.seconds, player: exported.player };
  check(
    exported.player.loaded,
    `${label}: the result's player loads within 30 s (${exported.player.error ?? 'no error given'})`,
  );
  await step(`copy the exported file out (${label})`, () => copyExport(page, file, record));
  return { record, sheet: exported.sheet };
}

/**
 * Closes the Export sheet.
 *
 * @param page - The page.
 * @param sheet - The Export sheet.
 */
async function closeExport(page, sheet) {
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await sheetClosed(page);
}

/**
 * The launch: make the short, export it, add music, set the volumes, play, export again.
 *
 * @param page - The page.
 * @param step - Times and names each step.
 * @param inputs - The input paths.
 * @param out - The output directory.
 */
async function launch(page, step, inputs, out) {
  run.ncsRequests = [];
  page.on('request', (request) => {
    if (NCS_HOST.test(new URL(request.url()).hostname)) {
      run.ncsRequests.push(request.url());
    }
  });

  await step('projects home', () => newShort(page).waitFor({ timeout: 30_000 }));
  run.diagnostics.start = await step('diagnostics at start', () => readDiagnostics(page));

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
    run.project.length = (await readout(page)).length;
  });

  // With a large recording the first clip is slow to load: the sound must still start.
  await step('Play straight after opening, then Pause', async () => {
    const before = await readout(page);
    const pressed = Date.now();
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    const moved = await waitUntil(
      async () => {
        const now = await readout(page);
        return now.time > before.time ? now : null;
      },
      'the playhead to move after Play',
      60_000,
    );
    run.firstPlay = {
      before: before.text,
      moved: moved.text,
      movedAfterSeconds: Math.round((Date.now() - pressed) / 100) / 10,
    };
    await sleep(PLAY_MS);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
    run.firstPlay.paused = (await readout(page)).text;
  });
  await step('diagnostics after the first Play, and open the project again', async () => {
    await banner(page).getByRole('button', { name: 'Back to projects' }).click();
    await newShort(page).waitFor();
    run.diagnostics.afterFirstPlay = await readDiagnostics(page);
    expect(
      JSON.stringify(run.diagnostics.afterFirstPlay) === JSON.stringify(run.diagnostics.start),
      'Play straight after opening: the diagnostics log gained no entry',
    );
    const links = page.getByRole('list', { name: 'Projects' }).getByRole('link');
    const hrefs = await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')));
    const index = hrefs.indexOf(`#/project/${run.project.id}`);
    check(index >= 0, 'the project is listed after the first Play');
    await links.nth(index).click();
    await clip(page, 'Video: Take 1').waitFor({ timeout: 120_000 });
  });

  run.exports = {};
  const silent = await exportTo(page, step, 'no music', join(out, 'no-music.mp4'));
  run.exports.noMusic = silent.record;
  await step('close the Export sheet (no music)', () => closeExport(page, silent.sheet));

  await step('Music: choose a music file', async () => {
    const sheet = await openTool(page, 'Music', 'Music');
    await sheet.getByRole('button', { name: /^Choose a music file/ }).click();
    await sheetClosed(page);
    const clips = rowClips(page, 'Music');
    await waitUntil(async () => (await clips.count()) === 1, 'the music on the Music row', 120_000);
    run.musicClip = { added: await musicClipName(page) };
    expect(
      run.musicClip.added.startsWith('Music: '),
      `the Music row shows the added clip, named "Music: …" (it is "${run.musicClip.added}")`,
    );
    check((await clips.first().getAttribute('aria-pressed')) === 'true', 'the music is selected');
  });

  await step('type the credit in the Music panel', async () => {
    const field = inspector(page).getByRole('textbox', {
      name: 'Credit, added to your description',
    });
    await field.fill(CREDIT);
    await field.blur();
    await waitUntil(async () => (await field.inputValue()) === CREDIT, 'the credit to be kept');
    // Once kept, the clip is named after the credit's first line.
    const named = `Music: ${CREDIT.split('\n')[0]}, `;
    run.musicClip.credited = await waitUntil(async () => {
      const name = await musicClipName(page);
      return name.startsWith(named) ? name : null;
    }, 'the music clip to take the credit as its name');
  });
  const musicClip = run.musicClip.credited.replace(/, \S+ to \S+$/, '');

  run.screenshots = [];
  await step(`screenshots at ${String(DESKTOP.width)} px`, async () => {
    run.screenshots.push(...(await screenshots(page, out, DESKTOP, musicClip)));
  });

  await step(`Volume: Music ${String(MUSIC_PERCENT)} %, ducking off`, async () => {
    const sheet = await openTool(page, 'Volume', 'Volume');
    const music = sheet.getByRole('slider', { name: 'Music', exact: true });
    await music.focus();
    await music.press('Home');
    for (let i = 0; i < MUSIC_PERCENT; i += 1) {
      await music.press('ArrowRight');
    }
    const duck = sheet.getByRole('switch', { name: 'Lower music while you talk' });
    if ((await duck.getAttribute('aria-checked')) === 'true') {
      await duck.click();
    }
    await waitUntil(
      async () => (await duck.getAttribute('aria-checked')) === 'false',
      'ducking to be off',
    );
    run.volumes = {
      voice: await sheet.getByRole('slider', { name: 'Your voice', exact: true }).inputValue(),
      overlays: await sheet
        .getByRole('slider', { name: 'Overlay clips', exact: true })
        .inputValue(),
      music: await music.inputValue(),
      duck: await duck.getAttribute('aria-checked'),
    };
    check(
      run.volumes.music === String(MUSIC_PERCENT),
      `the Music range reads ${String(MUSIC_PERCENT)}`,
    );
    await sheet.getByRole('button', { name: 'Done', exact: true }).click();
    await sheetClosed(page);
  });

  await step('Play moves the playhead, Pause holds it', async () => {
    const before = await readout(page);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    const pause = page.getByRole('button', { name: 'Pause', exact: true });
    await pause.waitFor({ timeout: 15_000 });
    await sleep(PLAY_MS);
    await pause.click();
    await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
    const paused = await readout(page);
    await sleep(HOLD_MS);
    const held = await readout(page);
    run.playback = { before: before.text, paused: paused.text, held: held.text };
    expect(paused.time > before.time, `Play moves the playhead (${before.text} to ${paused.text})`);
    expect(
      held.time === paused.time,
      `Pause holds the playhead for ${String(HOLD_MS / 1000)} s (${paused.text}, then ${held.text})`,
    );
  });

  // The phone width, if the web view takes it from the debugging connection.
  await step(`screenshots at ${String(PHONE.width)} px`, async () => {
    await page.setViewportSize(PHONE);
    if (await isWidth(page, PHONE.width)) {
      await page.getByRole('button', { name: `Clip details, ${musicClip}` }).waitFor();
      run.screenshots.push(...(await screenshots(page, out, PHONE, musicClip)));
    } else {
      run.phoneScreenshots = 'skipped: the web view did not take the phone width';
      console.log(`The web view did not take ${String(PHONE.width)} px; no phone screenshots`);
    }
    await page.setViewportSize(DESKTOP);
    await waitUntil(() => isWidth(page, DESKTOP.width), 'the desktop width again');
  });

  const mixed = await exportTo(page, step, 'with music', join(out, 'm2-windows.mp4'));
  run.exports.withMusic = mixed.record;
  await step('read the description', async () => {
    run.description = await readDescription(mixed.sheet);
    writeFileSync(join(out, 'description.txt'), `${run.description}\n`);
    const lines = run.description.split('\n');
    expect(run.description.includes(CREDIT), 'the description carries the music credit');
    expect(lines.includes(NCS_TAGS), `the description has the line "${NCS_TAGS}"`);
  });
  await step('close the Export sheet, wait for the save', async () => {
    await closeExport(page, mixed.sheet);
    await banner(page).getByText('Saved on this device').waitFor({ timeout: 30_000 });
  });
  await step('back to projects: the project is listed', async () => {
    await banner(page).getByRole('button', { name: 'Back to projects' }).click();
    await newShort(page).waitFor();
    const links = page.getByRole('list', { name: 'Projects' }).getByRole('link');
    const hrefs = await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')));
    expect(hrefs.includes(`#/project/${run.project.id}`), 'the project is listed');
  });
  run.diagnostics.end = await step('diagnostics at end', () => readDiagnostics(page));
  expect(
    JSON.stringify(run.diagnostics.end) === JSON.stringify(run.diagnostics.start),
    'the diagnostics log gained no entries',
  );
}

/**
 * Checks the exported files: the music export's streams and length, and the tone in both.
 *
 * @param inputs - The input paths.
 * @param out - The output directory.
 * @param tone - The frequency checked, in Hz.
 */
function checkFiles(inputs, out, tone) {
  const withMusic = join(out, 'm2-windows.mp4');
  const noMusic = join(out, 'no-music.mp4');
  const streams = probe(withMusic);
  run.ffprobe = { withMusic: streams, noMusic: probe(noMusic) };
  const { video, audio } = streams;
  const length = run.project.length;
  expect(
    video?.codec_name === 'h264' && video.width === 1080 && video.height === 1920,
    `the music export's picture is H.264 1080×1920 (${String(video?.codec_name)} ${String(video?.width)}×${String(video?.height)})`,
  );
  expect(
    audio?.codec_name === 'aac' &&
      audio.profile === 'LC' &&
      audio.sample_rate === 48_000 &&
      audio.channels === 2,
    `the music export's sound is AAC-LC 48 kHz stereo (${String(audio?.codec_name)} ${String(audio?.profile)} ${String(audio?.sample_rate)} Hz, ${String(audio?.channels)} channels)`,
  );
  for (const [what, stream] of [
    ['picture', video],
    ['sound', audio],
  ]) {
    expect(
      stream !== null && Math.abs(stream.duration - length) <= LENGTH_TOLERANCE_S,
      `the music export's ${what} (${String(stream?.duration)} s) is within ${String(LENGTH_TOLERANCE_S)} s of the project's length (${String(length)} s)`,
    );
  }
  run.tone = {
    hz: tone,
    q: TONE_Q,
    base: toneLevel(inputs.base, tone),
    music: toneLevel(inputs.music, tone),
    noMusic: toneLevel(noMusic, tone),
    withMusic: toneLevel(withMusic, tone),
    minRiseDb: MIN_TONE_RISE_DB,
  };
  console.log(
    `tone ${String(tone)} Hz (bandpass Q ${String(TONE_Q)}, mean volume): base ${String(run.tone.base)} dB, music file ${String(run.tone.music)} dB, no-music export ${String(run.tone.noMusic)} dB, music export ${String(run.tone.withMusic)} dB`,
  );
  expect(
    toneRises(run.tone.noMusic, run.tone.withMusic, MIN_TONE_RISE_DB),
    `the music export's sound at ${String(tone)} Hz (${String(run.tone.withMusic)} dB) is at least ${String(MIN_TONE_RISE_DB)} dB above the no-music export's (${String(run.tone.noMusic)} dB)`,
  );
}

/**
 * Reads the arguments, runs the launch, checks the files, and writes `run.json`.
 */
async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      music: { type: 'string' },
      out: { type: 'string' },
      tone: { type: 'string', default: '440' },
    },
  });
  const tone = Number(values.tone);
  if (!values.base || !values.music || !values.out || !(tone > 0)) {
    console.error(
      'Usage: node scripts/proof-m2.mjs --base <video> --music <audio file> --out <dir> [--tone <Hz>]',
    );
    process.exitCode = 2;
    return;
  }
  const inputs = { base: resolve(values.base), music: resolve(values.music) };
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
  run.inputs.tone = tone;
  if (!existsSync(EXE)) {
    throw new Error('The release build is missing: run `npm run tauri build` first');
  }
  mkdirSync(out, { recursive: true });

  // Ctrl+C or a stop request must not leave the app running: stop it by its pid and exit.
  stopOnSignals(out);

  try {
    await withApp('launch', [inputs.base, inputs.music], out, (page, step) =>
      launch(page, step, inputs, out),
    );
    const uncaught = run.console.filter((line) => /: (error|uncaught): /.test(line));
    expect(uncaught.length === 0, 'the web view logged no errors');
    expect(
      run.ncsRequests.length === 0,
      'the web view made no request to ncs.io while the script was attached',
    );
    checkFiles(inputs, out, tone);
    run.result = run.checks.every((c) => c.passed) ? 'pass' : 'fail';
  } catch (error) {
    run.result = 'fail';
    run.failure = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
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
    for (const [what, record] of Object.entries(run.exports ?? {})) {
      console.log(
        `export (${what}): ${record.seconds.toFixed(1)} s for ${String(run.project?.length)} s, ${String(record.bytes)} bytes`,
      );
    }
    if (run.result !== 'pass') {
      process.exitCode = 1;
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
