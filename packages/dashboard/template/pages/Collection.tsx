import { Page, RecordTable, WorkflowButton, type RecordRow, type WorkflowInfo } from '@dashagent/dashboard';
import { actionLabel, tableFields, type CollectionPlan } from '../model';
import { Actions, Waiting } from '../parts';

/**
 * One record collection as a page of its own: its rows with search and a filter per choice field, a row's details in
 * a sheet, the workflows that take the row's key on each row, and the workflows about this data at the top. The first
 * page also gets the workflows that belong to no collection (`more`) and what waits for you.
 */
export function CollectionPage({ plan, more = [], first = false }: { plan: CollectionPlan; more?: WorkflowInfo[]; first?: boolean }) {
  const { collection, rowActions, actions } = plan;
  const choices = collection.fields.filter((field) => field.type === 'choice' && field.options.length > 0).slice(0, 2);
  const noun = collection.title.toLowerCase();

  return (
    <Page title={collection.title} actions={<Actions workflows={[...actions, ...more]} />}>
      {first && <Waiting />}
      <RecordTable
        collection={collection.name}
        fields={tableFields(collection)}
        search
        filters={choices.map((field) => ({ field: field.id }))}
        details="sheet"
        rowActions={
          rowActions.length > 0
            ? (row: RecordRow) =>
                rowActions.map((workflow) => (
                  <WorkflowButton key={workflow.id} workflow={workflow.id} collection={collection.name} record={row} size="sm">
                    {actionLabel(workflow)}
                  </WorkflowButton>
                ))
            : undefined
        }
        empty={`No ${noun} yet. The pipeline's steps, scripts and agents add them as they work.`}
      />
    </Page>
  );
}
