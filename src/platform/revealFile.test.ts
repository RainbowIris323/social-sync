import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  revealItemInDir: vi.fn(),
  openerImported: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));

/**
 * Loads a fresh `revealFile` for an app reporting the given platform.
 *
 * @param platform - The platform `app_info` reports.
 * @returns The `revealFile` function.
 */
async function loadRevealFile(platform: string) {
  vi.resetModules();
  vi.doMock('@tauri-apps/plugin-opener', () => {
    mocks.openerImported();
    return { revealItemInDir: mocks.revealItemInDir };
  });
  mocks.invoke.mockResolvedValue({ version: '0.1.0', platform });
  return (await import('./revealFile')).revealFile;
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('revealFile', () => {
  it('shows the file in its folder on desktop', async () => {
    const revealFile = await loadRevealFile('windows');
    mocks.revealItemInDir.mockResolvedValue(undefined);
    await revealFile('C:\\out\\a.mp4');
    expect(mocks.revealItemInDir).toHaveBeenCalledWith('C:\\out\\a.mp4');
  });

  it('does nothing on a phone, and does not load the plugin', async () => {
    const revealFile = await loadRevealFile('ios');
    await revealFile('/x/a.mp4');
    expect(mocks.revealItemInDir).not.toHaveBeenCalled();
    expect(mocks.openerImported).not.toHaveBeenCalled();
  });
});
