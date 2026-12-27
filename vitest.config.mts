import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/core/**/*.test.ts', '.claude/skills/**/*.test.ts'],
    environment: 'node',
  },
});
