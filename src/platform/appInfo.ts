import { invoke } from '@tauri-apps/api/core';

/** Static facts about the running app, as reported by the Rust core. */
export interface AppInfo {
  /** The app version. */
  version: string;
  /** The operating system the app is running on, for example `windows`. */
  platform: string;
}

/**
 * The {@link AppInfo.platform} values of desktop systems, which have a save dialog and direct file
 * writing. Android and iOS do not.
 */
export const DESKTOP_PLATFORMS: readonly string[] = ['windows', 'macos', 'linux'];

/**
 * Asks the Rust core for the app version and platform.
 *
 * @returns The app info reported by the `app_info` command.
 */
export async function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>('app_info');
}
