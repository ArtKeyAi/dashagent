import { Page, type SuiteInfo } from '@dashagent/dashboard';
import type { Plan } from '../model';
import { Figures, QuickActions, Waiting } from '../parts';

/**
 * The first page of a suite that tracks collections: its figures (the collections' rows, what waits, what the
 * work costs), its workflows as quick actions, and what waits for you. A dashboard built from the template replaces
 * it with the field's own home ("Studio", "Today"): the figures that matter there, and its main verbs.
 */
export function HomePage({ suite, plan }: { suite: SuiteInfo; plan: Plan }) {
  return (
    <Page title="Home" description={suite.description ? <span className="line-clamp-2">{suite.description}</span> : undefined}>
      <Figures collections={plan.collections.map((item) => item.collection)} />
      <QuickActions workflows={suite.workflows} />
      <Waiting />
    </Page>
  );
}
