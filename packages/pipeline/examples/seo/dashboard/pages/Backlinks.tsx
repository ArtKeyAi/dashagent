import { Page, RecordTable, TaskButton, WorkflowButton } from '@dashagent/dashboard';
import { Link, Status } from '../components/Status';
import { Waiting } from '../components/Waiting';

/**
 * Pages that could link to the blog. Pitch runs the `outreach` workflow on the row: its page fills the workflow's
 * `url` input, the outreach agent writes a pitch, and the send script waits for your approval in the app.
 */
export function Backlinks() {
  return (
    <Page
      title="Backlinks"
      description="Pages that link to the blog, or could. Pitch writes a short pitch and sends it once you approve it in the app."
      actions={
        <TaskButton
          title="Find backlink pages"
          prompt="Find two pages that could link to our latest post (fixtures/prospects.json lists candidates) and add them to backlinks with status found."
          agents={['prospector']}
          tier="fast"
        >
          Find pages
        </TaskButton>
      }
    >
      <Waiting />
      <RecordTable
        collection="backlinks"
        fields={['url', 'site', 'rating', 'status']}
        render={{ url: (row) => <Link href={row.fields.url} />, status: (row) => <Status row={row} /> }}
        rowActions={(row) =>
          row.fields.status === 'found' || row.fields.status === 'replied' ? (
            <WorkflowButton workflow="outreach" collection="backlinks" record={row} size="sm">
              Pitch
            </WorkflowButton>
          ) : null
        }
        empty="No backlink pages yet. Find pages adds a few candidates."
      />
    </Page>
  );
}
