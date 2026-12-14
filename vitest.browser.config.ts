import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Export tests run in the installed Microsoft Edge, which ships the H.264 and AAC encoders that
// Playwright's own Chromium build lacks. CI runs them in the Windows job of build.yml, whose
// runner image includes Edge.
export default defineConfig({
  // Pre-bundle up front: the add-on is imported on demand, and optimising it mid-run reloads the page.
  optimizeDeps: { include: ['mediabunny', '@mediabunny/aac-encoder'] },
  test: {
    include: ['src/**/*.browser.test.ts'],
    testTimeout: 60_000,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({ launchOptions: { channel: 'msedge' } }),
      instances: [{ browser: 'chromium' }],
    },
  },
});
