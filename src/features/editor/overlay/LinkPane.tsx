import { type JSX, useId, useState } from 'react';
import { linkHost, parseMediaLink } from '../../../project/links';
import type { MediaEntry } from '../../../project/schema';
import { ImportStatus } from '../../home/HomeParts';
import type { MediaFetch } from '../useMediaFetch';

/**
 * The "From link" pane: a field for a direct link to a video or image file, Fetch (Enter in the
 * field presses it), the line that says what a link must be, and the fetch's progress, with
 * Cancel, or its refusal. A link the app cannot fetch is refused here without asking the core; the
 * refusal goes when the field is changed or Fetch is pressed again. The field keeps its link after
 * a fetch.
 *
 * @param props - The fetch flow (from `useMediaFetch`, held by the sheet), what a finished fetch
 *   does (it gets the media and its credit, the link's host), and the automation origin the
 *   sources reported (`null` or left out in ordinary use, and until it is known), on which an
 *   `http` link is taken too.
 * @returns The pane.
 */
export function LinkPane(props: {
  fetcher: MediaFetch;
  onFetched: (media: MediaEntry, credit: string) => void;
  automationOrigin?: string | null;
}): JSX.Element {
  const { fetcher, onFetched, automationOrigin } = props;
  const [text, setText] = useState('');
  /** Why the link in the field was refused before asking the core, or `null`. */
  const [refusal, setRefusal] = useState<string | null>(null);
  const fieldId = useId();
  const lineId = useId();
  const fetching = fetcher.fetching !== null;

  const pressFetch = (): void => {
    if (fetching) {
      return;
    }
    const link = parseMediaLink(text, automationOrigin);
    if (!link.ok) {
      fetcher.dismiss();
      setRefusal(link.message);
      return;
    }
    setRefusal(null);
    const { url } = link;
    fetcher.start({ kind: 'link', url }, { sourceUrl: url }, (media) => {
      onFetched(media, linkHost(url));
    });
  };

  return (
    <>
      <div className="grp">
        <label className="lab" htmlFor={fieldId}>
          Link to a video or image file
        </label>
        <div className="link-row">
          <input
            id={fieldId}
            className="field"
            type="url"
            inputMode="url"
            placeholder="https://"
            aria-describedby={lineId}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setRefusal(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                pressFetch();
              }
            }}
          />
          <button type="button" className="btn sec" disabled={fetching} onClick={pressFetch}>
            Fetch
          </button>
        </div>
        <p className="hint" id={lineId}>
          A direct link to an MP4, MOV, WebM, JPG, PNG or WebP file. A page on a video site is not a
          file: download the video there, then use From file.
        </p>
      </div>
      <ImportStatus
        importing={fetcher.fetching}
        copying
        doing="Fetching the file"
        problem={refusal ?? fetcher.problem}
        onCancel={fetcher.cancel}
        onDismiss={() => {
          setRefusal(null);
          fetcher.dismiss();
        }}
      />
    </>
  );
}
