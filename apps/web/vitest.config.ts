import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    globals: true,
    include: ['./lib/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.vscode-server/**'],
    root: __dirname,
  },
  resolve: {
    alias: {
      '@': __dirname,
    },
  },
});
