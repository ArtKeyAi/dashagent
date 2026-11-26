import { checkFields } from '@dashagent/pipeline';
import type { OutcomeValues, RecordFields, RunInfo } from '@dashagent/types';
import type { CallOrigin, ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';
import type { PipelineInternals } from '../pipelines';
import { authorOf, createRecords, OUTCOME_RECORD, OUTCOME_WORKFLOW, outcomesSpec } from '../records';

/**
 * Outcomes you record on a run (M6 decision 10): the pipeline's `outcomes:` fields, from the app, the chat
 * (`runs_outcome`) or a dashboard (`recordOutcome`). Each value goes to the reserved `outcomes` collection first (the
 * run's row, in the day's edits log, by whoever recorded it), so it keeps its history and dashboards chart it, then
 * onto the run itself.
 */

export const NO_OUTCOMES = "This pipeline records no outcomes. Declare them under outcomes: in pipeline.yaml.";

export function createOutcomes(context: ServiceContext, pipelines: Pick<PipelineInternals, 'entry' | 'setOutcome' | 'detail'>): HandlerGroup<'runs.outcome'> {
  // Its own records instance: the pipelines' one refuses every write to `outcomes`, so only this one writes them.
  const records = createRecords({ context, entry: pipelines.entry });

  return {
    async 'runs.outcome'({ runId, values }: { runId: string; values: OutcomeValues }, origin?: CallOrigin): Promise<RunInfo> {
      const run = await context.call('runs.get', { runId });
      const fields = (await pipelines.detail(run.pipelineId)).declares.outcomes ?? [];
      if (fields.length === 0) throw new Error(NO_OUTCOMES);
      // Nothing to record (a form saved unchanged): the run as it is.
      if (Object.keys(values).length === 0) return run;
      // Only the declared fields, which come first: the row's own `_workflow` and `_record` aren't yours to set.
      const spec = outcomesSpec(fields);
      const checked = checkFields({ ...spec, fields: spec.fields.slice(0, fields.length) }, values, { creating: false });
      if (!checked.ok) throw new Error(checked.problems.join(' '));
      const row: RecordFields = { ...checked.fields };
      if (run.workflow) row[OUTCOME_WORKFLOW] = run.workflow;
      if (run.record) row[OUTCOME_RECORD] = `${run.record.collection}/${run.record.id}`;
      await records.writeOutcome(run.pipelineId, runId, row, authorOf(origin));
      return pipelines.setOutcome(runId, checked.fields);
    },
  };
}
