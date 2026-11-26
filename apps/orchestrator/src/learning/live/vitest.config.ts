import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * The M6 learning loop's live check, against the Claude Code installed here. Run by hand, never in CI:
 *   $env:LEARNING_LIVE='rule'; pnpm --filter @dashagent/orchestrator exec vitest run --config src/learning/live/vitest.config.ts
 * LEARNING_LIVE is `preflight` (no prompt), `rule` (one fast prompt) or `tidy` (one strong prompt). The folders come
 * from DASHAGENT_DATA_DIR and DASHAGENT_PIPELINES_DIR, which must be set.
 */
export default defineConfig({
  root: dirname(fileURLToPath(import.meta.url)),
  test: {
    include: ['*.live.ts'],
    testTimeout: 900_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    pool: 'forks',
  },
});
