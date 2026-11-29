import type { Suite, RunRecord } from '@dashagent/suite';
import type { SuiteEntry } from '../suites/store';
import type { Live, RunKit } from '../runs/kit';
import type { RunOutcome } from '../runs/loop';

/** The run of a tracked action (kind `action`): its gate, its keys, the process and its result. Filled by task 2. */
export async function driveAction(kit: RunKit, record: RunRecord, state: Live, suite: Suite, item: SuiteEntry): Promise<RunOutcome> {
  void kit;
  void record;
  void state;
  void suite;
  void item;
  throw new Error('not implemented (M6d task 2)');
}
