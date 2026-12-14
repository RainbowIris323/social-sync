/**
 * The test server's other loopback host names: the same server reached under another name is
 * another origin, as the app's asset protocol is to its page.
 *
 * @returns The host names to try, other than the page's own.
 */
function otherHosts(): string[] {
  return ['127.0.0.1', '[::1]', 'localhost'].filter((host) => host !== location.hostname);
}

/**
 * Loads a fixture image from another origin, without `crossOrigin`, so that drawing it taints a
 * canvas exactly as the preview's asset-protocol media does. The taint is checked before the image
 * is returned.
 *
 * @param name - The fixture's file name in `tests/fixtures`.
 * @returns The decoded image.
 * @throws Error when no other origin serves it, or when it does not taint a canvas.
 */
export async function loadCrossOriginImage(name: string): Promise<HTMLImageElement> {
  const tried: string[] = [];
  for (const host of otherHosts()) {
    const url = `${location.protocol}//${host}:${location.port}/tests/fixtures/${name}`;
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      tried.push(url);
      continue;
    }
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const ctx = probe.getContext('2d');
    if (!ctx) {
      throw new Error('No 2D context to check the taint with');
    }
    ctx.drawImage(image, 0, 0, 1, 1);
    try {
      ctx.getImageData(0, 0, 1, 1);
    } catch {
      return image;
    }
    throw new Error(`${url} loaded but did not taint a canvas`);
  }
  throw new Error(`No other origin served ${name}; tried ${tried.join(', ')}`);
}
