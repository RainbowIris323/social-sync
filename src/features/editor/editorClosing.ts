/** The work the last editor started as it closed, until it settles; `null` when there is none. */
let closing: Promise<void> | null = null;

/**
 * Records work that the editor starts as it closes, such as the last save and the new poster, so
 * that the projects home can list the projects again once it is done. A failure counts as done:
 * the work records its own errors.
 *
 * @param work - The work.
 */
export function holdWhileEditorCloses(work: Promise<unknown>): void {
  const settled = work.then(
    () => undefined,
    () => undefined,
  );
  const all = closing ? Promise.all([closing, settled]).then(() => undefined) : settled;
  closing = all;
  void all.then(() => {
    if (closing === all) {
      closing = null;
    }
  });
}

/**
 * The work a closing editor has still to finish.
 *
 * @returns A promise that settles when it is done, or `null` when nothing is under way.
 */
export function editorClosing(): Promise<void> | null {
  return closing;
}
