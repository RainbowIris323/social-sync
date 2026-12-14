// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  detectCapabilities,
  type ExportCapabilities,
  findH264CodecString,
  planExport,
} from '../../engine/capabilities';
import { exportProofClip, probeMp4 } from '../../engine/proofExport';
import { getAppInfo } from '../../platform/appInfo';
import { saveFile } from '../../platform/saveFile';
import { ProofScreen } from './ProofScreen';

vi.mock('../../engine/capabilities', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/capabilities')>()),
  detectCapabilities: vi.fn(),
  findH264CodecString: vi.fn(),
  planExport: vi.fn(),
}));
vi.mock('../../engine/proofExport', () => ({
  exportProofClip: vi.fn(),
  probeMp4: vi.fn(),
}));
vi.mock('../../platform/appInfo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/appInfo')>()),
  getAppInfo: vi.fn(),
}));
vi.mock('../../platform/saveFile', () => ({ saveFile: vi.fn() }));

const OK_PLAN = { ok: true, audioEncoder: 'addon' } as const;

const CAPS: ExportCapabilities = {
  h264Encode: true,
  aacEncode: false,
  audioEncoderPresent: true,
  audioDecoderPresent: true,
};

/** Chooses a video, an image and an audio file in the form. */
async function chooseAllFiles(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(
    screen.getByLabelText('Video'),
    new File(['v'], 'v.mp4', { type: 'video/mp4' }),
  );
  await user.upload(
    screen.getByLabelText('Image'),
    new File(['i'], 'i.png', { type: 'image/png' }),
  );
  await user.upload(
    screen.getByLabelText('Audio'),
    new File(['a'], 'a.mp3', { type: 'audio/mpeg' }),
  );
}

/** Makes the next export succeed with a 2.5 MB file and typical probe values. */
function mockSuccessfulExport() {
  vi.mocked(exportProofClip).mockResolvedValue({
    file: new Blob([new Uint8Array(2_500_000)], { type: 'video/mp4' }),
    plan: OK_PLAN,
  });
  vi.mocked(probeMp4).mockResolvedValue({
    width: 1080,
    height: 1920,
    durationSeconds: 5.04,
    videoCodec: 'avc1.640028',
    audioCodec: 'mp4a.40.2',
  });
}

/** Makes the next export report one progress step and then never finish. */
function mockHangingExport(fraction: number, stage: 'encoding' | 'opening inputs') {
  vi.mocked(exportProofClip).mockImplementation((_inputs, options) => {
    options?.onProgress?.(fraction, stage);
    return new Promise(() => undefined);
  });
}

/**
 * Renders the screen, waits for the capability check, chooses all files and presses Export.
 *
 * @param user - The user-event instance.
 */
async function renderAndExport(user: ReturnType<typeof userEvent.setup>) {
  render(<ProofScreen />);
  await screen.findByText(/H\.264 encode: yes/);
  await chooseAllFiles(user);
  await user.click(screen.getByRole('button', { name: 'Export' }));
}

/**
 * Installs stand-ins for `navigator.canShare` and `navigator.share`.
 *
 * @param canShare - What `canShare` answers.
 * @param share - The `share` implementation.
 */
function stubShare(canShare: boolean, share = vi.fn(() => Promise.resolve())) {
  Object.defineProperty(navigator, 'canShare', {
    configurable: true,
    value: vi.fn(() => canShare),
  });
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  return share;
}

beforeEach(() => {
  vi.mocked(detectCapabilities).mockResolvedValue(CAPS);
  vi.mocked(findH264CodecString).mockResolvedValue('avc1.640028');
  vi.mocked(planExport).mockReturnValue(OK_PLAN);
  vi.mocked(getAppInfo).mockResolvedValue({ version: '0.1.0', platform: 'windows' });
  URL.createObjectURL = vi.fn(() => 'blob:test-url');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
  // Remove the share stand-ins so each test starts without them, as jsdom does.
  Reflect.deleteProperty(navigator, 'canShare');
  Reflect.deleteProperty(navigator, 'share');
});

describe('ProofScreen', () => {
  it('disables Export until a video, an image and an audio file are chosen', async () => {
    const user = userEvent.setup();
    render(<ProofScreen />);
    const button = await screen.findByRole('button', { name: 'Export' });
    expect(button).toBeDisabled();
    await chooseAllFiles(user);
    expect(button).toBeEnabled();
  });

  it('shows the capability summary, version and platform on load', async () => {
    render(<ProofScreen />);
    expect(await screen.findByText(/H\.264 encode: yes/)).toBeInTheDocument();
    expect(screen.getByText(/AAC encode: no/)).toBeInTheDocument();
    expect(screen.getByText(/v0\.1\.0 · windows/)).toBeInTheDocument();
  });

  it('shows encoder and decoder presence, the H.264 codec string and the user agent', async () => {
    vi.mocked(detectCapabilities).mockResolvedValue({
      ...CAPS,
      audioEncoderPresent: false,
      audioDecoderPresent: false,
    });
    vi.mocked(findH264CodecString).mockResolvedValue('avc1.4d0028');
    render(<ProofScreen />);
    expect(await screen.findByText(/AudioEncoder: absent/)).toBeInTheDocument();
    expect(screen.getByText(/AudioDecoder: absent/)).toBeInTheDocument();
    expect(await screen.findByText(/H\.264 codec: avc1\.4d0028/)).toBeInTheDocument();
    expect(screen.getByText(navigator.userAgent, { exact: false })).toBeInTheDocument();
  });

  it('shows encoder and decoder presence and "none" when no H.264 codec is accepted', async () => {
    vi.mocked(findH264CodecString).mockResolvedValue(null);
    render(<ProofScreen />);
    expect(await screen.findByText(/AudioEncoder: present/)).toBeInTheDocument();
    expect(screen.getByText(/AudioDecoder: present/)).toBeInTheDocument();
    expect(await screen.findByText(/H\.264 codec: none/)).toBeInTheDocument();
  });

  it('explains a failed plan and keeps Export disabled', async () => {
    vi.mocked(planExport).mockReturnValue({ ok: false, reason: 'no-h264-encoder' });
    const user = userEvent.setup();
    render(<ProofScreen />);
    expect(await screen.findByText(/This device cannot encode H\.264 video/)).toBeInTheDocument();
    await chooseAllFiles(user);
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
  });

  it('accepts audio or video files as the audio, with a hint for the sync check', async () => {
    render(<ProofScreen />);
    const audio = await screen.findByLabelText('Audio');
    expect(audio).toHaveAttribute('accept', 'audio/*,video/*');
    expect(audio).toHaveAccessibleDescription(
      'For the sync check, choose the same talking clip as both Video and Audio.',
    );
  });

  it('shows the probe values, the audio encoder and a playable video after export', async () => {
    mockSuccessfulExport();
    const user = userEvent.setup();
    await renderAndExport(user);
    expect(await screen.findByText('1080×1920')).toBeInTheDocument();
    expect(screen.getByText('avc1.640028')).toBeInTheDocument();
    expect(screen.getByText('mp4a.40.2')).toBeInTheDocument();
    expect(screen.getByText('5.0 s')).toBeInTheDocument();
    expect(screen.getByText('addon')).toBeInTheDocument();
    expect(screen.getByText('2.5 MB')).toBeInTheDocument();
    expect(screen.getByTestId('result-video')).toHaveAttribute('src', 'blob:test-url');
    expect(vi.mocked(exportProofClip).mock.calls[0]?.[1]?.durationSeconds).toBe(5);
  });

  it('passes a 60-second clip length when 60 s is chosen', async () => {
    mockSuccessfulExport();
    const user = userEvent.setup();
    render(<ProofScreen />);
    await screen.findByText(/H\.264 encode: yes/);
    await chooseAllFiles(user);
    await user.click(screen.getByLabelText('60 s'));
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await screen.findByText('1080×1920');
    expect(vi.mocked(exportProofClip).mock.calls[0]?.[1]?.durationSeconds).toBe(60);
  });

  it('shows the error of a rejected export and re-enables Export', async () => {
    vi.mocked(exportProofClip).mockRejectedValue(new Error('encoder exploded'));
    const user = userEvent.setup();
    await renderAndExport(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('encoder exploded');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled();
    });
  });

  it('shows the stage beside the percentage while exporting', async () => {
    mockHangingExport(0.42, 'encoding');
    const user = userEvent.setup();
    await renderAndExport(user);
    expect(await screen.findByText(/Exporting… 42% · encoding/)).toBeInTheDocument();
  });

  it('shows a notice after 20 s without progress, without cancelling the export', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockHangingExport(0.1, 'opening inputs');
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    await renderAndExport(user);
    await screen.findByText(/Exporting… 10% · opening inputs/);

    act(() => {
      vi.advanceTimersByTime(19_000);
    });
    expect(screen.queryByText(/No progress for 20 s/)).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1_500);
    });
    expect(screen.getByText('No progress for 20 s — the encoder may have stalled.')).toBeVisible();
    // Still exporting: the progress line stays and Export stays disabled.
    expect(screen.getByText(/Exporting… 10%/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
  });

  it('shows uncaught errors and unhandled rejections in the alert box', async () => {
    render(<ProofScreen />);
    await screen.findByText(/H\.264 encode: yes/);
    act(() => {
      window.dispatchEvent(new ErrorEvent('error', { message: 'worker crashed' }));
    });
    const rejection = new Event('unhandledrejection');
    Object.defineProperty(rejection, 'reason', { value: new Error('decoder closed') });
    act(() => {
      window.dispatchEvent(rejection);
    });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('worker crashed');
    expect(alert).toHaveTextContent('decoder closed');
  });

  it('stops listening for window errors once closed', async () => {
    const { unmount } = render(<ProofScreen />);
    await screen.findByText(/H\.264 encode: yes/);
    const removed = vi.spyOn(window, 'removeEventListener');
    unmount();
    expect(removed).toHaveBeenCalledWith('error', expect.any(Function));
    expect(removed).toHaveBeenCalledWith('unhandledrejection', expect.any(Function));
  });

  it('offers "Save copy" on desktop and saves the file', async () => {
    mockSuccessfulExport();
    vi.mocked(saveFile).mockResolvedValue('C:/Videos/social-sync-proof.mp4');
    const user = userEvent.setup();
    await renderAndExport(user);
    await user.click(await screen.findByRole('button', { name: 'Save copy' }));
    expect(await screen.findByText('Saved to C:/Videos/social-sync-proof.mp4')).toBeInTheDocument();
    expect(vi.mocked(saveFile).mock.calls[0]?.[0]).toBe('social-sync-proof.mp4');
  });

  it('does not offer "Save copy" on a phone', async () => {
    vi.mocked(getAppInfo).mockResolvedValue({ version: '0.1.0', platform: 'ios' });
    mockSuccessfulExport();
    const user = userEvent.setup();
    await renderAndExport(user);
    await screen.findByText('1080×1920');
    expect(screen.queryByRole('button', { name: 'Save copy' })).not.toBeInTheDocument();
  });

  it('shares the MP4 when the device can share files', async () => {
    const share = stubShare(true);
    mockSuccessfulExport();
    const user = userEvent.setup();
    await renderAndExport(user);
    await user.click(await screen.findByRole('button', { name: 'Share / save to Photos' }));
    expect(share).toHaveBeenCalledTimes(1);
    const [data] = share.mock.calls[0] as unknown as [ShareData];
    const [file] = data.files ?? [];
    expect(file?.name).toBe('social-sync-proof.mp4');
    expect(file?.type).toBe('video/mp4');
    expect(file?.size).toBe(2_500_000);
  });

  it('ignores a cancelled share but shows other share errors', async () => {
    const share = stubShare(
      true,
      vi.fn(() => Promise.reject(new DOMException('Share cancelled', 'AbortError'))),
    );
    mockSuccessfulExport();
    const user = userEvent.setup();
    await renderAndExport(user);
    const button = await screen.findByRole('button', { name: 'Share / save to Photos' });
    await user.click(button);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    share.mockImplementation(() =>
      Promise.reject(new DOMException('Sharing is not allowed', 'NotAllowedError')),
    );
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sharing is not allowed');
  });

  it('does not offer sharing when the device cannot share the file', async () => {
    stubShare(false);
    mockSuccessfulExport();
    const user = userEvent.setup();
    await renderAndExport(user);
    await screen.findByText('1080×1920');
    expect(
      screen.queryByRole('button', { name: 'Share / save to Photos' }),
    ).not.toBeInTheDocument();
  });
});
