import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * The M5b messaging spike, against the agent CLIs installed here. Run by hand, never in CI:
 *   $env:SPIKE_MODE='roundtrip'; pnpm --filter @dashagent/orchestrator exec vitest run --config src/runs/spike/vitest.config.ts
 * SPIKE_MODE is roundtrip (Claude Code: an orchestrator and two fresh subagents over `message_agent`) or tools
 * (SPIKE_AGENT=opencode | antigravity: one session asked which tools it has). SPIKE_PROMPT=1 spends prompts; without
 * it, only the no-prompt preflight runs. Scratch folder: ~/dashagent-m5b-test/spike.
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
