import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { assetSim } from './tests/support/assetSim.ts';

// Export tests run in the installed Microsoft Edge, which ships the H.264 and AAC encoders that
// Playwright's own Chromium build lacks. CI runs them in the Windows job of build.yml, whose
// runner image includes Edge.
export default defineConfig({
  // Serves tests/fixtures at /asset-sim/ the way Tauri's asset protocol serves media.
  plugins: [assetSim()],
  // Pre-bundle up front: the add-on is imported on demand, and optimising it mid-run reloads the page.
  optimizeDeps: { include: ['mediabunny', '@mediabunny/aac-encoder'] },
  test: {
    include: ['src/**/*.browser.test.ts'],
    testTimeout: 60_000,
    browser: {
      enabled: true,
      headless: true,
      // The storage check plays a <video> without a tap, as the app's web views allow.
      provider: playwright({
        launchOptions: { channel: 'msedge', args: ['--autoplay-policy=no-user-gesture-required'] },
      }),
      instances: [{ browser: 'chromium' }],
    },
  },
});
