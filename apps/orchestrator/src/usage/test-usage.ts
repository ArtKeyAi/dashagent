import { AgentId, UsageWindow } from '@halfdesk/types';
import { z } from 'zod';

/**
 * The done-check's injected readings (M6b "Rules for every live test"): `HALFDESK_TEST_USAGE` is a JSON object
 * `{ "<agentId>": [UsageWindow…] }` that stands in for those agents' real readings, so the 80% suggestion and the 100%
 * fallback can be shown without pushing a plan to its limit. Read only in a test instance (`HALFDESK_TEST_INSTANCE=1`).
 */

const TestUsage = z.partialRecord(AgentId, z.array(UsageWindow));

export function testUsage(env: NodeJS.ProcessEnv): Partial<Record<AgentId, UsageWindow[]>> {
  const raw = env['HALFDESK_TEST_USAGE'];
  if (env['HALFDESK_TEST_INSTANCE'] !== '1' || !raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = undefined;
  }
  const result = TestUsage.safeParse(parsed);
  if (!result.success) {
    console.error('[orchestrator] Ignored HALFDESK_TEST_USAGE: it must be a JSON object of usage windows per agent.');
    return {};
  }
  console.log(`[orchestrator] Test instance: injected usage readings for ${Object.keys(result.data).join(', ') || 'no agent'}.`);
  return result.data;
}
