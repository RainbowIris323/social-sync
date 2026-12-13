import { invoke } from '@tauri-apps/api/core';
import { describe, expect, it, vi } from 'vitest';
import { getAppInfo } from './appInfo';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(() => Promise.resolve({ version: '0.1.0', platform: 'windows' })),
}));

describe('getAppInfo', () => {
  it('asks the core for app info', async () => {
    expect(await getAppInfo()).toEqual({ version: '0.1.0', platform: 'windows' });
    expect(invoke).toHaveBeenCalledWith('app_info');
  });
});
