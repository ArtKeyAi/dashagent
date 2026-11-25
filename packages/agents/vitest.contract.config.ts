import { defineConfig } from 'vitest/config';

/**
 * Live contract checks against the agent CLIs installed on this machine. Run by hand
 * (`pnpm --filter @dashagent/agents contract <agent>`), never in CI: they spend real prompts.
 */
export default defineConfig({
  test: {
    include: ['contract/**/*.contract.ts'],
    testTimeout: 180_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
