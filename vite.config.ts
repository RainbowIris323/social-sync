import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { defineConfig, type Plugin } from 'vite';

const host = process.env.TAURI_DEV_HOST;

/**
 * Licence texts that ship in the built app under `licenses/`, as pairs of the path there and the
 * source path relative to this file. See THIRD_PARTY_NOTICES.md.
 */
const LICENSE_FILES: readonly (readonly [string, string])[] = [
  ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md'],
  ['LICENSE', 'LICENSE'],
  ['mediabunny/LICENSE', 'node_modules/mediabunny/LICENSE'],
  ['aac-encoder/LICENSE', 'node_modules/@mediabunny/aac-encoder/LICENSE'],
  [
    'aac-encoder/ffmpeg/COPYING.LGPLv2.1',
    'node_modules/@mediabunny/aac-encoder/licenses/ffmpeg/COPYING.LGPLv2.1',
  ],
  [
    'aac-encoder/ffmpeg/LICENSE.md',
    'node_modules/@mediabunny/aac-encoder/licenses/ffmpeg/LICENSE.md',
  ],
];

/**
 * Copies the licence texts into the production build, so every built app carries the notices
 * that Mediabunny's AAC add-on and the FFmpeg encoder inside it require.
 *
 * @returns The plugin.
 */
function bundleLicenses(): Plugin {
  return {
    name: 'social-sync:bundle-licenses',
    apply: 'build',
    generateBundle() {
      for (const [target, source] of LICENSE_FILES) {
        this.emitFile({
          type: 'asset',
          fileName: `licenses/${target}`,
          source: readFileSync(new URL(`./${source}`, import.meta.url)),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), bundleLicenses()],
  // Pre-bundle the export add-on so the dev server does not reload the page on the first export.
  optimizeDeps: { include: ['mediabunny', '@mediabunny/aac-encoder'] },
  // Keep Vite from hiding Rust compiler errors.
  clearScreen: false,
  // Tauri expects a fixed port.
  server: {
    port: 1420,
    strictPort: true,
    host: host ?? false,
    ...(host ? { ws: { protocol: 'ws', host, port: 1421 } } : {}),
    watch: { ignored: ['**/src-tauri/**'] },
  },
});
