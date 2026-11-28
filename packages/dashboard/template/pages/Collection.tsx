import { Page, RecordTable, WorkflowButton, type RecordRow } from '@dashagent/dashboard';
import { actionLabel, tableFields, type CollectionPlan } from '../model';
import { Actions } from '../parts';

/**
 * One record collection as a page of its own: its rows with search and a filter per choice field, a row's details in
 * a sheet, the workflows a row can start on each row (filled from the row), and the workflows about this data at the
 * top.
 */
export function CollectionPage({ plan }: { plan: CollectionPlan }) {
  const { collection, rowActions, actions } = plan;
  const choices = collection.fields.filter((field) => field.type === 'choice' && field.options.length > 0).slice(0, 2);
  const noun = collection.title.toLowerCase();

  return (
    <Page title={collection.title} actions={<Actions workflows={actions} />}>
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
