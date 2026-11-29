import type { ActionInfo, ActionResult, InputValues, RecordLink } from '@dashagent/types';
import type { SdkParams } from '../protocol';
import { current } from './dashboard';
import { useDashboard, useResource, type Resource } from './hooks';

/**
 * M6d actions from a dashboard: declared actions only, run as your click, so an ungated one never asks, in any mode. A
 * quick one answers inline and leaves no trace; a tracked one is a run, with undo in History, and a gated one waits
 * for your approval in the app.
 */

/**
 * Runs a declared action: `runAction('check-post', { slug })`. `record` names the data row it acts on: its fields fill
 * the inputs of the same name and `{{record.<field>}}` in its arguments. Resolves with a quick action's result, or a
 * tracked one's run (`{ kind: 'run', run }`). The `runAction({ name, inputs, record })` form works too.
 */
export async function runAction(name: string, inputs?: InputValues, options?: { record?: RecordLink }): Promise<ActionResult>;
export async function runAction(options: SdkParams<'actions.run'>): Promise<ActionResult>;
export async function runAction(first: string | SdkParams<'actions.run'>, inputs: InputValues = {}, options: { record?: RecordLink } = {}): Promise<ActionResult> {
  const params: SdkParams<'actions.run'> = typeof first === 'string' ? { name: first, inputs, ...(options.record ? { record: options.record } : {}) } : first;
  const result = await current().call('actions.run', params);
  if (result.kind === 'run') current().putRun(result.run);
  return result;
}

/** The suite's declared actions, with their inputs, whether each is quick, and its gate. */
export function useActions(): Resource<ActionInfo[]> {
  const { call } = useDashboard();
  return useResource('actions', () => call('actions.list', {}), ['suite']);
}
