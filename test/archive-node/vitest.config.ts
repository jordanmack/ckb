import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    testTimeout: 30000,
    hookTimeout: 30000,
    include: ['src/tests/**/*.test.ts'],
    reporters: ['verbose'],
    // Run tests completely sequentially to avoid:
    // 1. Race conditions with RPC calls
    // 2. SQLite database lock errors from Rich Indexer
    sequence: {
      shuffle: false,
    },
    fileParallelism: false,
    maxConcurrency: 1,
    pool: 'forks',
    poolOptions: {
      forks: {
        singleFork: true,
        isolate: false,
      },
    },
  },
});
