import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@conventionalize/core/pure': path.resolve(__dirname, './packages/core/src/pure.ts'),
      '@conventionalize/core': path.resolve(__dirname, './packages/core/src/index.ts'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
