import { defineConfig } from 'vitest/config';

// Server part only (the quantity field in the item form comes with the client part).
export default defineConfig({
  test: { include: ['server/**/*.test.ts'] },
});
