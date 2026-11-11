import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration suites share the real orders_test database and the shared
    // mailOutbox test seam — files must run sequentially, not in parallel.
    fileParallelism: false,
  },
});
