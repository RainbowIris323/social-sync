/** The page of free music on ncs.io, the only address the app opens. */
export const NCS_URL = 'https://ncs.io/free-music';

/**
 * Opens a web address in the system browser. The app makes no request itself; it only asks the
 * system to open the address. The app's permission lets it open ncs.io addresses and no others.
 *
 * @param url - The address, an `https://ncs.io/` one.
 * @returns `true` once the system was asked, `false` when it could not be (the opener is missing,
 *   or the address is not allowed).
 */
export async function openExternal(url: string): Promise<boolean> {
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
    return true;
  } catch {
    return false;
  }
}
