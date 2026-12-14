import { openBlobInput, openMediaInput, readMediaBlob } from '../../engine/mediaSource';
import {
  checkImportable,
  type ImportWarning,
  type MediaProbe,
  probeAudio,
  probeImage,
  probeVideo,
} from '../../engine/probe';
import type { ImportedFile, PickAccept, Storage } from '../../platform/storage';
import { type MediaEntry, newId } from '../../project/schema';
import { messageOf } from '../common/useDiagnostics';

/** The outcome of an import: the new media entry with its warnings, a refusal, or a cancel. */
export type ImportOutcome =
  | { ok: true; media: MediaEntry; warnings: ImportWarning[] }
  | { ok: false; message: string }
  | { ok: 'cancelled' };

/** The extensions of the images a picked file may be, in link mode. */
const IMAGE_EXTENSION = /\.(png|jpe?g|webp)$/i;

/**
 * Probes a video, or a sound file, through an opened input, disposing it afterwards.
 *
 * @param input - The input.
 * @param audio - Whether to probe it as a sound file.
 * @returns The probe.
 */
async function probeInput(
  input: ReturnType<typeof openBlobInput>,
  audio: boolean,
): Promise<MediaProbe> {
  try {
    return await (audio ? probeAudio(input) : probeVideo(input));
  } finally {
    input.dispose();
  }
}

/**
 * Tells whether a file of a kind is what the import asked for.
 *
 * @param accept - What the import accepts.
 * @param kind - What the file is.
 * @returns The refusal to show, or `null` when the file fits.
 */
function wrongKind(accept: PickAccept, kind: MediaProbe['kind']): string | null {
  if (accept === 'video' && kind === 'image') {
    return 'This is an image. Choose a video file.';
  }
  if (accept === 'image' && kind === 'video') {
    return 'This is a video. Choose an image file.';
  }
  return null;
}

/**
 * Tells whether a failure is a cancelled copy.
 *
 * @param error - The failure.
 * @returns `true` for a `DOMException` named `AbortError`.
 */
function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/**
 * Brings a video, an image or a music file into a project. In `copy` mode (phones) the chosen `File` is probed
 * first and checked with `checkImportable`, and only then copied in, so a refused file is never
 * copied. In `link` mode (desktop) the file is picked through storage, then probed where it is.
 * A file is an image when its MIME type starts with `image/` (copy mode) or its extension is
 * `png`, `jpg`, `jpeg` or `webp` (link mode); anything else is probed as a video. With `accept`
 * `audio` the file is probed as a sound file and judged as music.
 *
 * @param args - The storage, the project, the media's role (`base` for the Video row, `music` for the Music row), what to
 *   accept, the chosen file in copy mode, and copy progress and cancellation.
 * @returns The media entry, with a new id and its warnings; the refusal or failure as a sentence;
 *   or `cancelled` when nothing was chosen or the copy was cancelled.
 */
export async function importMedia(args: {
  storage: Storage;
  projectId: string;
  role: 'base' | 'overlay' | 'music';
  accept: PickAccept;
  file?: File;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<ImportOutcome> {
  const { storage, projectId, role, accept, file, onProgress, signal } = args;
  const mediaId = newId();
  /** Decides whether a probed file can be used, and with which warnings. */
  const judge = (
    probe: MediaProbe,
  ): { ok: true; warnings: ImportWarning[] } | { ok: false; message: string } => {
    const refusal = wrongKind(accept, probe.kind);
    if (refusal !== null) {
      return { ok: false, message: refusal };
    }
    const verdict = checkImportable(probe, role);
    return verdict.ok ? verdict : { ok: false, message: verdict.message };
  };
  try {
    let probe: MediaProbe;
    let imported: ImportedFile;
    let verdict: ReturnType<typeof judge>;
    if (storage.mode === 'copy') {
      if (!file) {
        return { ok: 'cancelled' };
      }
      probe =
        accept !== 'audio' && file.type.startsWith('image/')
          ? await probeImage(file)
          : await probeInput(openBlobInput(file), accept === 'audio');
      verdict = judge(probe);
      if (!verdict.ok) {
        return verdict;
      }
      imported = await storage.copyMedia(projectId, mediaId, file, {
        ...(onProgress && { onProgress }),
        ...(signal && { signal }),
      });
    } else {
      const picked = await storage.pickMedia(accept);
      if (!picked) {
        return { ok: 'cancelled' };
      }
      const access = await storage.accessMedia(projectId, picked.storage);
      if (!access) {
        return { ok: false, message: `The file ${picked.name} cannot be opened.` };
      }
      probe =
        accept !== 'audio' && IMAGE_EXTENSION.test(picked.name)
          ? await probeImage(await readMediaBlob(access))
          : await probeInput(openMediaInput(access), accept === 'audio');
      signal?.throwIfAborted();
      verdict = judge(probe);
      if (!verdict.ok) {
        return verdict;
      }
      imported = picked;
    }
    return {
      ok: true,
      media: {
        id: mediaId,
        kind: probe.kind,
        name: imported.name,
        durationSeconds: probe.durationSeconds,
        codedSize: probe.codedSize,
        rotation: probe.rotation,
        hasAudio: probe.hasAudio,
        storage: imported.storage,
      },
      warnings: verdict.warnings,
    };
  } catch (error) {
    return isAbort(error) ? { ok: 'cancelled' } : { ok: false, message: messageOf(error) };
  }
}

/** Warnings from creating a project, kept until its editor first opens. */
const heldWarnings = new Map<string, ImportWarning[]>();

/**
 * Keeps the warnings about a new project's first video until its editor opens and shows them:
 * the projects home opens the editor as soon as the project is saved.
 *
 * @param projectId - The new project.
 * @param warnings - The import's warnings; nothing is kept when there are none.
 */
export function holdImportWarnings(projectId: string, warnings: readonly ImportWarning[]): void {
  if (warnings.length > 0) {
    heldWarnings.set(projectId, [...warnings]);
  }
}

/**
 * Takes the warnings held for a project, so they are shown once.
 *
 * @param projectId - The project.
 * @returns The warnings, or none.
 */
export function takeImportWarnings(projectId: string): ImportWarning[] {
  const warnings = heldWarnings.get(projectId) ?? [];
  heldWarnings.delete(projectId);
  return warnings;
}
