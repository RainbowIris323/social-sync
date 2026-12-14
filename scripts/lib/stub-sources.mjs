// A stand-in for every outside service the Milestone 3 proof touches, on `127.0.0.1`, so that the
// built app makes no request to a real site. `scripts/proof-m3.mjs` starts it and passes its
// origin to the app in `SOCIAL_SYNC_AUTOMATION_ORIGIN`; with that set, the Rust core asks
// Openverse at `<origin>/openverse` and Wikimedia Commons at `<origin>/commons/w/api.php`, and
// lets links to exactly that origin through its https-only and public-address rules.
//
// It answers:
//
// - `/openverse/v1/images/`: the saved Openverse search, every `thumbnail` and `url` rewritten
//   to `<origin>/files/card.png`, and the first result's `title`, `creator` and
//   `foreign_landing_url` rewritten to made-up values (`FIRST_OPENVERSE`);
// - `/commons/w/api.php`: for a `generator=search` request the saved Commons search, for a
//   `titles=` request the saved Commons file answer, each `thumburl` rewritten the same way;
// - `/files/card.png`, `/files/clip.mp4`: test fixtures (`tests/fixtures/card.png`,
//   `tests/fixtures/landscape.mp4`);
// - `/files/page.html`: a small web page;
// - `/files/slow.mp4`: the first 64 KiB of the video (all of it: the fixture is smaller) with a
//   declared length of 1 MiB, then nothing until the client goes away.
//
// Every request is recorded with its path, query, `User-Agent` and the status answered. Anything
// else is answered 404, printed as an error and recorded with `served: false`, so a check can
// fail on it. It uses Node's `http` only.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath, URL } from 'node:url';

// Node's globals that ESLint does not know in a plain script.
/* global console */

/** A file in the repository, read once. */
const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)));

/** The length `/files/slow.mp4` declares, in bytes: more than it ever sends. */
export const SLOW_DECLARED_BYTES = 1_048_576;
/** The most `/files/slow.mp4` sends before it stops, in bytes. */
export const SLOW_SENT_BYTES = 65_536;

/** The web page `/files/page.html` answers with. */
const PAGE = `<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8"><title>A page, not a file</title></head>
  <body><p>This is a web page with a video on it, not a video file.</p></body>
</html>
`;

/**
 * The made-up title, creator and landing page the first Openverse result is given in place of the
 * saved ones, so that neither the proof nor its record carries a real person's name or account.
 */
export const FIRST_OPENVERSE = {
  title: 'Mountain lake at dawn',
  creator: 'Ann Example',
  landing: 'https://example.org/photos/1',
};

/**
 * Rewrites the saved Openverse search: every result's `thumbnail` and `url` point at the stub,
 * and the first result's title, creator and landing page become {@link FIRST_OPENVERSE}'s.
 *
 * @param saved - The saved answer's bytes.
 * @param file - The link every result gets.
 * @returns The answer to send.
 */
function openverseAnswer(saved, file) {
  const answer = JSON.parse(saved.toString('utf8'));
  for (const result of answer.results) {
    result.thumbnail = file;
    result.url = file;
  }
  const [first] = answer.results;
  first.title = FIRST_OPENVERSE.title;
  first.creator = FIRST_OPENVERSE.creator;
  first.foreign_landing_url = FIRST_OPENVERSE.landing;
  return JSON.stringify(answer);
}

/**
 * Rewrites a saved Commons answer: every page's `thumburl` points at the stub.
 *
 * @param saved - The saved answer's bytes.
 * @param file - The link every page gets.
 * @returns The answer to send.
 */
function commonsAnswer(saved, file) {
  const answer = JSON.parse(saved.toString('utf8'));
  for (const page of answer.query?.pages ?? []) {
    for (const info of page.imageinfo ?? []) {
      info.thumburl = file;
    }
  }
  return JSON.stringify(answer);
}

/**
 * Starts the stub on `127.0.0.1` at a free port.
 *
 * @param options - `log`: where to print an unserved request (`console.error` by default).
 * @returns Its origin (`http://127.0.0.1:<port>`), the requests it has seen (path, query,
 *   `User-Agent`, status answered, whether it serves that path; the slow file's entry also gets
 *   `clientLeft: true` once the client goes away), and `close`, which ends every connection and
 *   stops it.
 */
export async function startStubSources(options = {}) {
  const log = options.log ?? ((line) => console.error(line));
  const fixtures = {
    openverse: read('src-tauri/tests/fixtures/sources/openverse-search.json'),
    commonsSearch: read('src-tauri/tests/fixtures/sources/commons-search.json'),
    commonsFile: read('src-tauri/tests/fixtures/sources/commons-file.json'),
    card: read('tests/fixtures/card.png'),
    clip: read('tests/fixtures/landscape.mp4'),
  };
  const requests = [];
  let origin = '';

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', origin);
    const entry = {
      path: url.pathname,
      query: url.search,
      userAgent: request.headers['user-agent'] ?? '',
      method: request.method ?? '',
      served: true,
      status: 200,
    };
    requests.push(entry);
    const card = `${origin}/files/card.png`;
    const send = (type, body) => {
      response.writeHead(200, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
      response.end(body);
    };
    if (request.method !== 'GET') {
      entry.served = false;
    } else if (url.pathname === '/openverse/v1/images/') {
      send('application/json', openverseAnswer(fixtures.openverse, card));
      return;
    } else if (
      url.pathname === '/commons/w/api.php' &&
      url.searchParams.get('generator') === 'search'
    ) {
      send('application/json', commonsAnswer(fixtures.commonsSearch, card));
      return;
    } else if (url.pathname === '/commons/w/api.php' && url.searchParams.has('titles')) {
      send('application/json', commonsAnswer(fixtures.commonsFile, card));
      return;
    } else if (url.pathname === '/files/card.png') {
      send('image/png', fixtures.card);
      return;
    } else if (url.pathname === '/files/clip.mp4') {
      send('video/mp4', fixtures.clip);
      return;
    } else if (url.pathname === '/files/page.html') {
      send('text/html; charset=utf-8', PAGE);
      return;
    } else if (url.pathname === '/files/slow.mp4') {
      response.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': SLOW_DECLARED_BYTES,
      });
      response.write(fixtures.clip.subarray(0, SLOW_SENT_BYTES));
      // Nothing more, until the client goes away.
      response.on('close', () => {
        entry.clientLeft = true;
      });
      return;
    } else {
      entry.served = false;
    }
    entry.status = 404;
    log(`stub: unserved request ${String(request.method)} ${url.pathname}${url.search}`);
    send('text/plain; charset=utf-8', 'Not served by the stub\n');
  });

  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', fail);
      done();
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The stub has no port');
  }
  origin = `http://127.0.0.1:${String(address.port)}`;

  return {
    origin,
    requests,
    close: () =>
      new Promise((done) => {
        // The slow file's connection would otherwise keep the server open.
        server.closeAllConnections();
        server.close(() => {
          done();
        });
      }),
  };
}
