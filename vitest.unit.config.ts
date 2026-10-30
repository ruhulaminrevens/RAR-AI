import { defineConfig } from 'vitest/config';

// Pure logic tests in Node (shared validators, policy, parsers). No network.
export default defineConfig({
  test: {
    name: 'unit',
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
    environment: 'node',
  },
});
