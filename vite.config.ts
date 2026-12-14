import react from '@vitejs/plugin-react';
import process from 'node:process';
import { defineConfig } from 'vite';

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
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
