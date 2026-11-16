import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration suites share the real orders_test database and the shared
    // mailOutbox test seam — files must run sequentially, not in parallel.
    fileParallelism: false,
    // OrdersWeb is a SEPARATE repository with its own vitest setup — never
    // part of the API suite (its jsdom/environment deps are not installed here).
    exclude: [...configDefaults.exclude, 'OrdersWeb/**'],
  },
});
