// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MediaEntry } from '../../../project/schema';
import type { MediaFetch } from '../useMediaFetch';
import { LinkPane } from './LinkPane';

afterEach(cleanup);

const LINE =
  'A direct link to an MP4, MOV, WebM, JPG, PNG or WebP file. A page on a video site is not a file: download the video there, then use From file.';

/** A fetched clip. */
const CLIP: MediaEntry = {
  id: 'm9',
  kind: 'video',
  name: 'clip.mp4',
  durationSeconds: 6,
  codedSize: { width: 320, height: 180 },
  rotation: 0,
  hasAudio: false,
  storage: { kind: 'stored', file: 'm9.mp4' },
};

/** A stand-in for `useMediaFetch`, with its actions as spies. */
function fetcher(state: Partial<Pick<MediaFetch, 'fetching' | 'problem'>> = {}) {
  return {
    fetching: null,
    problem: null,
    start: vi.fn<MediaFetch['start']>(),
    cancel: vi.fn(),
    dismiss: vi.fn(),
    ...state,
  };
}

const field = () => screen.getByRole('textbox', { name: 'Link to a video or image file' });
const type = (text: string) => {
  fireEvent.change(field(), { target: { value: text } });
};

describe('LinkPane', () => {
  it('shows the field, Fetch and the line about what a link must be', () => {
    render(<LinkPane fetcher={fetcher()} onFetched={vi.fn()} />);
    expect(field()).toHaveAttribute('type', 'url');
    expect(field()).toHaveAttribute('inputmode', 'url');
    expect(field()).toHaveAttribute('placeholder', 'https://');
    // The parser refuses a link that is too long; the field does not cut it short.
    expect(field()).not.toHaveAttribute('maxlength');
    expect(field()).toHaveAccessibleDescription(LINE);
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fetch' })).toBeEnabled();
  });

  it('fetches the tidied link and hands the media over credited to its host', () => {
    const fetch = fetcher();
    const onFetched = vi.fn();
    render(<LinkPane fetcher={fetch} onFetched={onFetched} />);
    type('https://www.Example.com/clip.mp4');
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    const url = 'https://www.example.com/clip.mp4';
    expect(fetch.start).toHaveBeenCalledExactlyOnceWith(
      { kind: 'link', url },
      { sourceUrl: url },
      expect.any(Function),
    );
    const then = fetch.start.mock.calls[0]?.[2];
    then?.(CLIP);
    expect(onFetched).toHaveBeenCalledExactlyOnceWith(CLIP, 'example.com');
    // The link stays in the field.
    expect(field()).toHaveValue('https://www.Example.com/clip.mp4');
  });

  it('fetches when Enter is pressed in the field', () => {
    const fetch = fetcher();
    render(<LinkPane fetcher={fetch} onFetched={vi.fn()} />);
    type('https://example.com/a.png');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(fetch.start).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(field(), { key: 'a' });
    expect(fetch.start).toHaveBeenCalledTimes(1);
  });

  it('refuses a bad link without fetching, until the field is changed', () => {
    const fetch = fetcher();
    render(<LinkPane fetcher={fetch} onFetched={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Paste a link first.');
    type('http://example.com/a.mp4');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Only links that start with https:// can be fetched.',
    );
    expect(fetch.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('fetches an http link on the automation origin, credited to its host', () => {
    const fetch = fetcher();
    const onFetched = vi.fn();
    render(
      <LinkPane fetcher={fetch} onFetched={onFetched} automationOrigin="http://127.0.0.1:8123" />,
    );
    type('http://127.0.0.1:8123/files/clip.mp4');
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    const url = 'http://127.0.0.1:8123/files/clip.mp4';
    expect(fetch.start).toHaveBeenCalledExactlyOnceWith(
      { kind: 'link', url },
      { sourceUrl: url },
      expect.any(Function),
    );
    const then = fetch.start.mock.calls[0]?.[2];
    then?.(CLIP);
    expect(onFetched).toHaveBeenCalledExactlyOnceWith(CLIP, '127.0.0.1');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('refuses the same http link without an automation origin and fetches nothing', () => {
    for (const given of [true, false]) {
      const fetch = fetcher();
      render(
        given ? (
          <LinkPane fetcher={fetch} onFetched={vi.fn()} automationOrigin={null} />
        ) : (
          <LinkPane fetcher={fetch} onFetched={vi.fn()} />
        ),
      );
      type('http://127.0.0.1:8123/files/clip.mp4');
      fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Only links that start with https:// can be fetched.',
      );
      expect(fetch.start).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('shows the fetch with its percentage and Cancel, and disables Fetch meanwhile', () => {
    const fetch = fetcher({ fetching: { fraction: 0.4 } });
    render(<LinkPane fetcher={fetch} onFetched={vi.fn()} />);
    expect(screen.getByText('Fetching the file')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Fetching the file' })).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
    expect(screen.getByRole('button', { name: 'Fetch' })).toBeDisabled();
    type('https://example.com/a.png');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(fetch.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(fetch.cancel).toHaveBeenCalledTimes(1);
  });

  it('shows the fetch without a percentage when the size is not known', () => {
    render(<LinkPane fetcher={fetcher({ fetching: { fraction: null } })} onFetched={vi.fn()} />);
    expect(screen.getByText('Fetching the file')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('shows the core refusal, and OK dismisses it', () => {
    const fetch = fetcher({ problem: 'The site could not be reached.' });
    render(<LinkPane fetcher={fetch} onFetched={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The site could not be reached.');
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(fetch.dismiss).toHaveBeenCalledTimes(1);
  });
});
