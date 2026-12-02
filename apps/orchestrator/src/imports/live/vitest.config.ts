import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * M6d task 7's live import check on a real agent (`import.live.ts`). Run by hand, never in CI:
 *   $env:HALFDESK_DATA_DIR='<scratch>\data'; $env:HALFDESK_SUITES_DIR='<scratch>\suites'
 *   pnpm --filter @halfdesk/orchestrator exec vitest run --config src/imports/live/vitest.config.ts
 */
export default defineConfig({
  root: dirname(fileURLToPath(import.meta.url)),
  test: { include: ['*.live.ts'], testTimeout: 1_200_000, fileParallelism: false, pool: 'forks' },
});
