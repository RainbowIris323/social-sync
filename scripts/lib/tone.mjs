// The tone comparison of `scripts/proof-m2.mjs`, apart so that it can be tried on its own numbers.

/**
 * Tells whether the music export's reading at the tone is far enough above the no-music
 * export's. A music reading that is not a finite number (`-Infinity` when ffmpeg reads `-inf`,
 * that is silence) never passes, whatever the no-music reading is; a no-music reading of
 * `-Infinity` with a finite music reading passes.
 *
 * @param noMusic - The no-music export's mean volume near the tone, in dB.
 * @param withMusic - The music export's mean volume near the tone, in dB.
 * @param minRiseDb - How far above the no-music reading the music reading must be, in dB.
 * @returns Whether the music export passes.
 */
export function toneRises(noMusic, withMusic, minRiseDb) {
  return Number.isFinite(withMusic) && withMusic >= noMusic + minRiseDb;
}
