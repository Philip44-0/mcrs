import { defineConfig } from 'vitest/config';

// The client part (client/*.spec.ts) is tested by the Angular test runner of apps/client.
export default defineConfig({
  test: { include: ['server/**/*.test.ts'] },
});
