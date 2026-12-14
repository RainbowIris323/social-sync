import { DESKTOP_PLATFORMS, getAppInfo } from './appInfo';

/**
 * Shows a file in its folder in the system's file manager. Desktop only: elsewhere nothing happens.
 *
 * @param path - The file's path. It must come from the save dialog's result, never from text the
 *   person typed or a path the interface built.
 */
export async function revealFile(path: string): Promise<void> {
  const { platform } = await getAppInfo();
  if (!DESKTOP_PLATFORMS.includes(platform)) {
    return;
  }
  const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
  await revealItemInDir(path);
}
