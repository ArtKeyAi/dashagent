import type { Suite } from '@dashagent/suite';
import type { BridgeTool } from '../bridge';
import type { ServiceContext } from '../context';

/** Each declared action as an agent's exact tool, `action_<name>`, with its inputs' JSON schema. Filled by task 2. */
export function actionTools(suite: Suite, ctx: ServiceContext): BridgeTool[] {
  // Wired into every subagent session (runs/step.ts) and the orchestrator's tools (runs/orchestrator.ts). Until task 2
  // fills it, sessions get no action tools.
  void suite;
  void ctx;
  return [];
}
