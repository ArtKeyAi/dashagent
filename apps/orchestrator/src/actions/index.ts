import type { ActionOrigin, ActionResult, InputValues, RecordLink } from '@dashagent/types';
import type { ServiceContext } from '../context';

/**
 * M6d actions: one code path, `callAction`, serves the dashboard (`actions.run`), every agent session (the bridge
 * tools), the chat and schedules. A quick action runs inline and leaves no trace; a tracked one is a run of kind
 * `action`. Gates (through `passGate`), reserved keys and pinned hashes apply the same way everywhere. Filled by task 2.
 */

export interface ActionCall {
  suiteId: string;
  name: string;
  inputs: InputValues;
  record: RecordLink | null;
  origin: ActionOrigin;
  /** The run an agent's call belongs to, if any. */
  runId?: string;
}

export async function callAction(ctx: ServiceContext, call: ActionCall): Promise<ActionResult> {
  void ctx;
  void call;
  throw new Error('not implemented (M6d task 2)');
}
