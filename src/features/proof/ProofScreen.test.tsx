// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectCapabilities, planExport } from '../../engine/capabilities';
import { exportProofClip, probeMp4 } from '../../engine/proofExport';
import { getAppInfo } from '../../platform/appInfo';
import { ProofScreen } from './ProofScreen';

vi.mock('../../engine/capabilities', () => ({
  detectCapabilities: vi.fn(),
  planExport: vi.fn(),
}));
vi.mock('../../engine/proofExport', () => ({
  exportProofClip: vi.fn(),
  probeMp4: vi.fn(),
}));
vi.mock('../../platform/appInfo', () => ({ getAppInfo: vi.fn() }));
vi.mock('../../platform/saveFile', () => ({ saveFile: vi.fn() }));

const OK_PLAN = { ok: true, audioEncoder: 'addon' } as const;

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

beforeEach(() => {
  vi.mocked(detectCapabilities).mockResolvedValue({ h264Encode: true, aacEncode: false });
  vi.mocked(planExport).mockReturnValue(OK_PLAN);
  vi.mocked(getAppInfo).mockResolvedValue({ version: '0.1.0', platform: 'windows' });
  URL.createObjectURL = vi.fn(() => 'blob:test-url');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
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

  it('explains a failed plan and keeps Export disabled', async () => {
    vi.mocked(planExport).mockReturnValue({ ok: false, reason: 'no-h264-encoder' });
    const user = userEvent.setup();
    render(<ProofScreen />);
    expect(await screen.findByText(/This device cannot encode H\.264 video/)).toBeInTheDocument();
    await chooseAllFiles(user);
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
  });

  it('shows the probe values, the audio encoder and a playable video after export', async () => {
    vi.mocked(exportProofClip).mockResolvedValue({
      file: new Blob([new Uint8Array(2_500_000)]),
      plan: OK_PLAN,
    });
    vi.mocked(probeMp4).mockResolvedValue({
      width: 1080,
      height: 1920,
      durationSeconds: 5.04,
      videoCodec: 'avc1.640028',
      audioCodec: 'mp4a.40.2',
    });
    const user = userEvent.setup();
    render(<ProofScreen />);
    await screen.findByText(/H\.264 encode: yes/);
    await chooseAllFiles(user);
    await user.click(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByText('1080×1920')).toBeInTheDocument();
    expect(screen.getByText('avc1.640028')).toBeInTheDocument();
    expect(screen.getByText('mp4a.40.2')).toBeInTheDocument();
    expect(screen.getByText('5.0 s')).toBeInTheDocument();
    expect(screen.getByText('addon')).toBeInTheDocument();
    expect(screen.getByText('2.5 MB')).toBeInTheDocument();
    expect(screen.getByTestId('result-video')).toHaveAttribute('src', 'blob:test-url');
    expect(vi.mocked(exportProofClip).mock.calls[0]?.[1]?.durationSeconds).toBe(5);
  });

  it('shows the error of a rejected export and re-enables Export', async () => {
    vi.mocked(exportProofClip).mockRejectedValue(new Error('encoder exploded'));
    const user = userEvent.setup();
    render(<ProofScreen />);
    await screen.findByText(/H\.264 encode: yes/);
    await chooseAllFiles(user);
    const button = screen.getByRole('button', { name: 'Export' });
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('encoder exploded');
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
  });
});
