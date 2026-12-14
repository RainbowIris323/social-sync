import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    // Browser tests need real WebCodecs; `npm run test:export` runs them.
    exclude: [...configDefaults.exclude, 'src/**/*.browser.test.ts'],
  },
});
