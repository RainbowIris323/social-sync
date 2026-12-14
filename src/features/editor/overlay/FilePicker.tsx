import { type JSX, useEffect, useId, useRef, useState } from 'react';
import { formatDuration } from '../../common/format';
import { Icon } from '../../common/Icon';
import { ImportStatus } from '../../home/HomeParts';
import { mediaDisplaySize, type MediaEntry } from '../../../project/schema';
import { useEditorContext } from '../EditorContext';
import { WAIT_FOR_FILE } from '../useIncomingFiles';
import type { MediaImport } from '../useMediaImport';

/**
 * Describes a media file for the recent list.
 *
 * @param media - The media.
 * @returns For example `0:48, 1920 by 1080` for a video or `Image, 1600 by 900`.
 */
function describe(media: MediaEntry): string {
  const { width, height } = mediaDisplaySize(media);
  const size = `${String(width)} by ${String(height)}`;
  return media.kind === 'video'
    ? `${formatDuration(media.durationSeconds)}, ${size}`
    : `Image, ${size}`;
}

/** The image types "Paste an image" takes from the clipboard, with the extension each is named with. */
const PASTE_TYPES: ReadonlyMap<string, string> = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
]);

/**
 * Reads the first image on the clipboard.
 *
 * @returns The image as `pasted-image.<ext>`, or `null` when the clipboard holds none.
 * @throws When the clipboard cannot be read (permission refused, or another failure).
 */
async function readClipboardImage(): Promise<File | null> {
  for (const item of await navigator.clipboard.read()) {
    for (const type of item.types) {
      const extension = PASTE_TYPES.get(type);
      if (extension !== undefined) {
        const blob = await item.getType(type);
        return new File([blob], `pasted-image.${extension}`, { type });
      }
    }
  }
  return null;
}

/**
 * The "From file" pane: the "Choose a video or image" button with its line, "Paste an image"
 * where the web view can read the clipboard, the copy progress and refusal, and "Recent on this
 * device", the videos and images in this project's media table.
 *
 * @param props - The import in progress (from `useMediaImport`), and what choosing a recent file does.
 * @returns The pane.
 */
export function FilePicker(props: {
  fileImport: MediaImport;
  onPick: (media: MediaEntry) => void;
}): JSX.Element {
  const { fileImport, onPick } = props;
  const { project, storage } = useEditorContext();
  const lineId = useId();
  /** Why "Paste an image" found nothing to import, or `null`. */
  const [pasteProblem, setPasteProblem] = useState<string | null>(null);
  const importing = fileImport.importing !== null;
  const recent = project.media.filter((m) => m.kind !== 'audio');
  // Absent where the web view has no asynchronous clipboard.
  const canPaste = typeof (navigator.clipboard as Clipboard | undefined)?.read === 'function';

  /** Whether the clipboard is being read for "Paste an image". */
  const [reading, setReading] = useState(false);
  /** Whether the pane is still shown; an answer that comes after it went is dropped. */
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const pasteImage = (): void => {
    setPasteProblem(null);
    fileImport.dismiss();
    setReading(true);
    const answer = (problem: string | null, file: File | null = null): void => {
      if (!shown.current) {
        return;
      }
      setReading(false);
      if (file && !fileImport.importFile(file)) {
        setPasteProblem(WAIT_FOR_FILE);
      } else {
        setPasteProblem(problem);
      }
    };
    readClipboardImage().then(
      (file) => {
        answer(file ? null : 'There is no image to paste.', file);
      },
      () => {
        answer('The clipboard could not be read. Copy the image again, or use the file chooser.');
      },
    );
  };

  return (
    <>
      <div className="grp">
        <button
          type="button"
          className="drop"
          aria-label="Choose a video or image"
          aria-describedby={lineId}
          disabled={importing}
          onClick={() => {
            setPasteProblem(null);
            fileImport.start();
          }}
        >
          <Icon name="file" />
          <b>Choose a video or image</b>
          <span id={lineId}>MP4, MOV, WebM, JPG or PNG from this device</span>
        </button>
        {canPaste && (
          <button
            type="button"
            className="btn sec paste"
            disabled={importing || reading}
            onClick={pasteImage}
          >
            Paste an image
          </button>
        )}
      </div>
      <ImportStatus
        importing={fileImport.importing}
        what={fileImport.importing?.what ?? 'video'}
        copying={storage.mode === 'copy'}
        problem={pasteProblem ?? fileImport.problem}
        onCancel={fileImport.cancel}
        onDismiss={() => {
          setPasteProblem(null);
          fileImport.dismiss();
        }}
      />
      {recent.length > 0 && (
        <div className="grp">
          <span className="lab">Recent on this device</span>
          <div className="recent">
            {recent.map((media) => (
              <button
                key={media.id}
                type="button"
                disabled={importing}
                onClick={() => {
                  setPasteProblem(null);
                  onPick(media);
                }}
              >
                <span className="sw16">
                  <Icon name={media.kind === 'video' ? 'cam' : 'image'} />
                </span>
                <span>
                  <b>{media.name}</b>
                  <small>{describe(media)}</small>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
