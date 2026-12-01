import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    env: { POW_DIFFICULTY: '8', NODE_ENV: 'test', RATE_REPORTS_PER_HOUR: '100', MAX_FILE_MB: '5' },
  },
});
