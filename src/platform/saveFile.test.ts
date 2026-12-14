import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  save: vi.fn(),
  writeFile: vi.fn(),
  dialogImported: vi.fn(),
  fsImported: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));

/**
 * Loads a fresh copy of `saveFile` for an app reporting the given platform. The plugin mocks are
 * registered anew each time, and their factories run only when a plugin is imported, so the
 * `*Imported` spies show whether this copy imported them.
 *
 * @param platform - The platform `app_info` reports.
 * @returns The `saveFile` function.
 */
async function loadSaveFile(platform: string) {
  vi.resetModules();
  vi.doMock('@tauri-apps/plugin-dialog', () => {
    mocks.dialogImported();
    return { save: mocks.save };
  });
  vi.doMock('@tauri-apps/plugin-fs', () => {
    mocks.fsImported();
    return { writeFile: mocks.writeFile };
  });
  mocks.invoke.mockResolvedValue({ version: '0.1.0', platform });
  return (await import('./saveFile')).saveFile;
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('saveFile', () => {
  it('returns null on a mobile platform without importing the plugins', async () => {
    const saveFile = await loadSaveFile('ios');
    expect(await saveFile('clip.mp4', new Blob(['data']))).toBeNull();
    expect(mocks.dialogImported).not.toHaveBeenCalled();
    expect(mocks.fsImported).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });

  it('returns null and writes nothing when the dialog is cancelled', async () => {
    const saveFile = await loadSaveFile('windows');
    mocks.save.mockResolvedValue(null);
    expect(await saveFile('clip.mp4', new Blob(['data']))).toBeNull();
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: 'clip.mp4' }));
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });

  it('streams the bytes to the chosen path and returns it, never reading the Blob whole', async () => {
    const saveFile = await loadSaveFile('windows');
    mocks.save.mockResolvedValue('C:/Videos/clip.mp4');
    const blob = new Blob([new Uint8Array([1, 2, 3])]);
    const arrayBuffer = vi.spyOn(blob, 'arrayBuffer');
    expect(await saveFile('clip.mp4', blob)).toBe('C:/Videos/clip.mp4');
    expect(mocks.dialogImported).toHaveBeenCalled();
    expect(mocks.fsImported).toHaveBeenCalled();
    expect(mocks.writeFile).toHaveBeenCalledWith('C:/Videos/clip.mp4', expect.any(ReadableStream));
    expect(arrayBuffer).not.toHaveBeenCalled();
  });
});
