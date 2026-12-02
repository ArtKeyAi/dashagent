import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * M6d task 8's live Create on a real agent (`create.live.ts`). Run by hand, never in CI:
 *   $env:CREATE_AGENT='codex'; $env:CREATE_MODEL='gpt-6-luna@high'; pnpm --filter @halfdesk/orchestrator exec vitest run --config src/dashboards/edits/live/vitest.config.ts
 * HALFDESK_DATA_DIR and HALFDESK_SUITES_DIR must point at scratch folders.
 */
export default defineConfig({
  root: dirname(fileURLToPath(import.meta.url)),
  test: {
    include: ['*.live.ts'],
    testTimeout: 3_600_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    pool: 'forks',
  },
});
