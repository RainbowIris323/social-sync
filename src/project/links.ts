/** The longest link, in characters, that the link field takes and the app reads. */
export const MAX_LINK_CHARS = 2048;

/**
 * Reads what was typed or pasted into the link field. Surrounding spaces are dropped; only an
 * `https` link of at most {@link MAX_LINK_CHARS} characters is accepted. The Rust core checks the
 * link again before it fetches anything.
 *
 * @param text - The field's text.
 * @returns The link, tidied as a browser would (`href`), or the sentence that says why it was
 *   refused.
 */
export function parseMediaLink(
  text: string,
): { ok: true; url: string } | { ok: false; message: string } {
  const trimmed = text.trim();
  if (trimmed === '') {
    return { ok: false, message: 'Paste a link first.' };
  }
  const unreadable = { ok: false, message: 'This is not a link the app can read.' } as const;
  if (trimmed.length > MAX_LINK_CHARS) {
    return unreadable;
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return unreadable;
  }
  if (url.protocol !== 'https:') {
    return { ok: false, message: 'Only links that start with https:// can be fetched.' };
  }
  return { ok: true, url: url.href };
}

/**
 * Names the site a link points to, for an overlay's credit.
 *
 * @param url - A link that {@link parseMediaLink} accepted.
 * @returns Its host name without a port or a leading `www.`, for example `example.com`.
 */
export function linkHost(url: string): string {
  return new URL(url).hostname.replace(/^www\./, '');
}
