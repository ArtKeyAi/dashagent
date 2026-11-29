import type { Suite } from '@dashagent/suite';
import type { BridgeTool } from '../bridge';
import type { ServiceContext } from '../context';

/** Each declared action as an agent's exact tool, `action_<name>`, with its inputs' JSON schema. Filled by task 2. */
export function actionTools(suite: Suite, ctx: ServiceContext): BridgeTool[] {
  void suite;
  void ctx;
  throw new Error('not implemented (M6d task 2)');
}
