import { Page, type PipelineInfo } from '@dashagent/dashboard';
import type { Plan } from '../model';
import { Figures, QuickActions, Waiting } from '../parts';

/**
 * The first page of a pipeline that tracks collections: its figures (the collections' rows, what waits, what the
 * work costs), its workflows as quick actions, and what waits for you. A dashboard built from the template replaces
 * it with the field's own home ("Studio", "Today"): the figures that matter there, and its main verbs.
 */
export function HomePage({ pipeline, plan }: { pipeline: PipelineInfo; plan: Plan }) {
  return (
    <Page title="Home" description={pipeline.description ? <span className="line-clamp-2">{pipeline.description}</span> : undefined}>
      <Figures collections={plan.collections.map((item) => item.collection)} />
      <QuickActions workflows={pipeline.workflows} />
      <Waiting />
    </Page>
  );
}
