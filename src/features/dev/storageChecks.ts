import { VideoSampleSink } from 'mediabunny';
import { openMediaInput } from '../../engine/mediaSource';
import { probeVideo } from '../../engine/probe';
import type { MediaAccess, MediaTransport } from '../../platform/storage';

/**
 * The project id the storage check saves its record under. Reserved: the projects home never
 * lists it.
 */
export const STORAGE_CHECK_PROJECT_ID = 'storage-check';

/** The checks, in the order they run. */
export type CheckId =
  'range-head' | 'range-tail' | 'video-element' | 'mediabunny-url' | 'mediabunny-ipc';

/** The outcome of one check. */
export interface CheckResult {
  /** Which check. */
  id: CheckId;
  /** Whether it passed. */
  ok: boolean;
  /** What was seen, or why it failed. */
  detail: string;
}

/** How long the `<video>` check waits for each event, in milliseconds. */
const VIDEO_WAIT_MS = 8000;

/** How many bytes the range checks ask for. */
const PROBE_BYTES = 16;

/** Where in the file the seek and frame checks look, as a fraction of its duration. */
const LATE_POINT = 0.8;

/**
 * Turns a thrown value into a readable message.
 *
 * @param error - Whatever was thrown.
 * @returns The message.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Fetches a byte range of the media URL and checks the answer is a partial response.
 *
 * @param access - The file.
 * @param first - The first byte.
 * @param last - The last byte.
 * @returns The `Content-Range` header and the bytes received.
 * @throws Error naming the status when it is not `206`. The body of such a response is cancelled
 *   unread: a web view that ignored `Range` would be sending the whole video.
 */
async function fetchRange(
  access: MediaAccess,
  first: number,
  last: number,
): Promise<{ contentRange: string; bytes: number }> {
  const response = await fetch(access.url, {
    headers: { Range: `bytes=${String(first)}-${String(last)}` },
  });
  if (response.status !== 206) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Expected HTTP 206 Partial Content, got HTTP ${String(response.status)}.`);
  }
  const bytes = (await response.arrayBuffer()).byteLength;
  return { contentRange: response.headers.get('Content-Range') ?? '(none)', bytes };
}

/**
 * Checks that the first bytes come back as a range whose `Content-Range` states the whole size.
 *
 * @param access - The file.
 * @returns The detail.
 */
async function rangeHead(access: MediaAccess): Promise<string> {
  const { contentRange, bytes } = await fetchRange(access, 0, PROBE_BYTES - 1);
  if (!contentRange.endsWith(`/${String(access.sizeBytes)}`)) {
    throw new Error(
      `HTTP 206, but Content-Range "${contentRange}" does not end in /${String(access.sizeBytes)}.`,
    );
  }
  return `HTTP 206, Content-Range ${contentRange}, ${String(bytes)} bytes`;
}

/**
 * Checks that the last bytes of the file come back.
 *
 * @param access - The file.
 * @returns The detail.
 */
async function rangeTail(access: MediaAccess): Promise<string> {
  const first = Math.max(0, access.sizeBytes - PROBE_BYTES);
  const last = access.sizeBytes - 1;
  const { contentRange, bytes } = await fetchRange(access, first, last);
  const expected = last - first + 1;
  if (bytes !== expected) {
    throw new Error(
      `HTTP 206, but ${String(bytes)} bytes came back instead of ${String(expected)}.`,
    );
  }
  return `HTTP 206, Content-Range ${contentRange}, ${String(bytes)} bytes`;
}

/**
 * Waits for a media element event, failing on an `error` event or after {@link VIDEO_WAIT_MS}.
 *
 * @param video - The element.
 * @param event - The event to wait for.
 * @param what - What is being waited for, for the failure message.
 * @returns A promise that settles when the event fires.
 */
function waitFor(video: HTMLVideoElement, event: 'loadedmetadata' | 'seeked', what: string) {
  return new Promise<void>((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      video.removeEventListener(event, onEvent);
      video.removeEventListener('error', onError);
    };
    const onEvent = () => {
      done();
      resolve();
    };
    const onError = () => {
      done();
      const error = video.error;
      reject(
        new Error(
          `The video element failed while ${what}: ${error ? `code ${String(error.code)} ${error.message}` : 'unknown error'}.`,
        ),
      );
    };
    const timer = setTimeout(() => {
      done();
      reject(
        new Error(
          `The video element did not finish ${what} within ${String(VIDEO_WAIT_MS / 1000)} s.`,
        ),
      );
    }, VIDEO_WAIT_MS);
    video.addEventListener(event, onEvent);
    video.addEventListener('error', onError);
  });
}

/**
 * Loads the media URL in a muted, inline `<video>`, then seeks it to 80 %.
 *
 * @param access - The file.
 * @returns The detail: duration, size and the time reached.
 */
async function videoElement(access: MediaAccess): Promise<string> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  // Attached but invisible: some web views load media only for elements in the document.
  video.style.cssText =
    'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.append(video);
  try {
    const loaded = waitFor(video, 'loadedmetadata', 'loading the metadata');
    video.src = access.url;
    await loaded;
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      throw new Error(`The video element reports a duration of ${String(video.duration)}.`);
    }
    const seeked = waitFor(video, 'seeked', 'seeking to 80 %');
    video.currentTime = video.duration * LATE_POINT;
    await seeked;
    return `duration ${video.duration.toFixed(2)} s, ${String(video.videoWidth)}×${String(video.videoHeight)}, seeked to ${video.currentTime.toFixed(2)} s`;
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
}

/**
 * Probes the file with Mediabunny through one transport and decodes one frame at 80 %.
 *
 * @param access - The file.
 * @param transport - The transport to use, whatever the platform's own choice.
 * @returns The detail: codec, frame size, duration and the frame's time.
 */
async function mediabunny(access: MediaAccess, transport: MediaTransport): Promise<string> {
  const input = openMediaInput({ ...access, transport });
  try {
    const probe = await probeVideo(input);
    const track = await input.getPrimaryVideoTrack();
    if (!track || probe.videoCodec === null) {
      throw new Error('The file has no video track.');
    }
    if (!probe.videoDecodable) {
      throw new Error(`This device cannot decode the ${probe.videoCodec} codec.`);
    }
    const start = await track.getFirstTimestamp();
    const end = await track.computeDuration();
    const at = start + (end - start) * LATE_POINT;
    const sample = await new VideoSampleSink(track).getSample(at);
    if (!sample) {
      throw new Error(`No frame could be decoded at ${at.toFixed(2)} s.`);
    }
    try {
      return `${probe.videoCodec} ${String(sample.displayWidth)}×${String(sample.displayHeight)}, duration ${probe.durationSeconds.toFixed(2)} s, frame decoded at ${sample.timestamp.toFixed(2)} s`;
    } finally {
      sample.close();
    }
  } finally {
    input.dispose();
  }
}

/**
 * Runs one check, turning a failure into a failed result.
 *
 * @param id - The check.
 * @param run - The check's work, returning its detail.
 * @returns The result.
 */
async function check(id: CheckId, run: () => Promise<string>): Promise<CheckResult> {
  try {
    return { id, ok: true, detail: await run() };
  } catch (error) {
    return { id, ok: false, detail: messageOf(error) };
  }
}

/**
 * Checks that a stored or linked media file can be read the ways the editor reads it: byte
 * ranges from its URL (`range-head`, `range-tail`), a `<video>` element (`video-element`), and
 * Mediabunny by URL and through the IPC read (`mediabunny-url`, `mediabunny-ipc`). Every check
 * runs, in that order, whether or not an earlier one failed.
 *
 * @param access - The file, from `Storage.accessMedia`.
 * @returns The results, one at a time as each check finishes.
 */
export async function* runStorageChecks(access: MediaAccess): AsyncGenerator<CheckResult> {
  yield await check('range-head', () => rangeHead(access));
  yield await check('range-tail', () => rangeTail(access));
  yield await check('video-element', () => videoElement(access));
  yield await check('mediabunny-url', () => mediabunny(access, 'url'));
  yield await check('mediabunny-ipc', () => mediabunny(access, 'ipc'));
}
