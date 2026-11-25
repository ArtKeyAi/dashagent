import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * The bridge's live check against the agent CLIs installed here. Run by hand, one agent at a time, never in CI:
 *   $env:BRIDGE_AGENT='claude'; pnpm --filter @dashagent/orchestrator exec vitest run --config src/bridge/spike/vitest.config.ts
 * BRIDGE_AGENT is claude | codex | opencode | antigravity. BRIDGE_PROMPT=1 spends one prompt; without it, only the
 * no-prompt preflight runs. Scratch folder: BRIDGE_DIR (default ~/dashagent-m3-test/bridge).
 */
export default defineConfig({
  root: dirname(fileURLToPath(import.meta.url)),
  test: {
    include: ['*.live.ts'],
    testTimeout: 600_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    pool: 'forks',
  },
});
