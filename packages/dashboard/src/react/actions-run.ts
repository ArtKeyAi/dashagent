import type { ActionInfo, ActionResult } from '@dashagent/types';
import type { SdkParams } from '../protocol';
import { current } from './dashboard';
import { useDashboard, useResource, type Resource } from './hooks';

/**
 * M6d actions from a dashboard: declared actions only, run as your click (never asks unless the action is gated). A
 * quick one answers inline; a tracked one is a run. Task 2 fills the orchestrator side and refines these.
 */

export async function runAction(options: SdkParams<'actions.run'>): Promise<ActionResult> {
  const result = await current().call('actions.run', options);
  if (result.kind === 'run') current().putRun(result.run);
  return result;
}

/** The suite's declared actions, with their inputs and gates. */
export function useActions(): Resource<ActionInfo[]> {
  const { call } = useDashboard();
  return useResource('actions', () => call('actions.list', {}), ['suite']);
}
