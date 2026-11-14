import { defineConfig } from 'vitest/config';

// Every test file runs in its own process with its own temporary data root (test/setup.ts),
// so no test can read or write the real data/, context/, engine-data/, output/ or config/search.json.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    pool: 'forks',
    testTimeout: 20_000,
  },
});
