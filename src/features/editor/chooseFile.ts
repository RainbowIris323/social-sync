/** What the page's file chooser offers for each kind of import. */
const ACCEPT: Readonly<Record<'video' | 'image' | 'visual', string>> = {
  video: 'video/*',
  image: 'image/png,image/jpeg,image/webp',
  visual: 'video/*,image/png,image/jpeg,image/webp',
};

/**
 * Opens the system file chooser through a hidden `<input type="file">`. Call it inside the tap
 * handler: iOS opens a chooser only from a user gesture.
 *
 * @param accept - Which files to offer.
 * @returns The chosen file, or `null` when the person cancelled.
 */
export function chooseFile(accept: 'video' | 'image' | 'visual'): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = ACCEPT[accept];
    input.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;opacity:0';
    let settled = false;
    const finish = (file: File | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => {
      finish(input.files?.[0] ?? null);
    });
    input.addEventListener('cancel', () => {
      finish(null);
    });
    document.body.append(input);
    input.click();
  });
}
