import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NCS_URL, openExternal } from './openExternal';

const mocks = vi.hoisted(() => ({ openUrl: vi.fn() }));

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: mocks.openUrl }));

beforeEach(() => {
  vi.resetAllMocks();
});

describe('openExternal', () => {
  it('asks the opener plugin to open the address and says so', async () => {
    mocks.openUrl.mockResolvedValue(undefined);
    await expect(openExternal(NCS_URL)).resolves.toBe(true);
    expect(mocks.openUrl).toHaveBeenCalledWith('https://ncs.io/free-music');
  });

  it('gives false when the plugin throws', async () => {
    mocks.openUrl.mockRejectedValue(new Error('not allowed'));
    await expect(openExternal(NCS_URL)).resolves.toBe(false);
  });
});
