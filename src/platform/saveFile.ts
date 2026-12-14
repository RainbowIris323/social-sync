import { getAppInfo } from './appInfo';

/** Platforms where a save dialog and direct file writing are available. */
const DESKTOP_PLATFORMS = ['windows', 'macos', 'linux'];

/**
 * Asks the person where to save a file and writes it there. Desktop only: on Android and iOS
 * nothing is shown and nothing is written.
 *
 * @param suggestedName - The file name the save dialog starts with.
 * @param data - The file contents. Read fully into memory, which suits small files.
 * @returns The path written, or `null` when the dialog was cancelled or the platform is mobile.
 */
export async function saveFile(suggestedName: string, data: Blob): Promise<string | null> {
  const { platform } = await getAppInfo();
  if (!DESKTOP_PLATFORMS.includes(platform)) {
    return null;
  }
  const [{ save }, { writeFile }] = await Promise.all([
    import('@tauri-apps/plugin-dialog'),
    import('@tauri-apps/plugin-fs'),
  ]);
  const path = await save({
    defaultPath: suggestedName,
    filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
  });
  if (path === null) {
    return null;
  }
  await writeFile(path, new Uint8Array(await data.arrayBuffer()));
  return path;
}
