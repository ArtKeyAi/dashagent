import { Page, RecordTable, WorkflowButton } from '@dashagent/dashboard';
import { Link, Status } from '../components/Status';
import { Waiting } from '../components/Waiting';

/**
 * Pages that could link to the blog. Pitch runs the `outreach` workflow on the row: its page fills the workflow's
 * `url` input, the outreach agent writes a pitch, and the send waits for your approval here.
 */
export function Backlinks() {
  return (
    <Page
      title="Backlinks"
      description="Pages that link to the blog, or could. Pitch writes a short pitch and sends it once you approve it."
      actions={
        <WorkflowButton workflow="find-pages" variant="primary">
          Find pages
        </WorkflowButton>
      }
    >
      <Waiting kinds={['send']} title="Pitches to send" />
      <RecordTable
        collection="backlinks"
        fields={['url', 'site', 'rating', 'status']}
        render={{ url: (row) => <Link href={row.fields.url} />, status: (row) => <Status row={row} /> }}
        search={{ fields: ['url', 'site'], placeholder: 'Search pages or sites' }}
        filters={[{ field: 'status' }]}
        details="sheet"
        rowActions={(row) =>
          row.fields.status === 'found' || row.fields.status === 'replied' ? (
            <WorkflowButton workflow="outreach" collection="backlinks" record={row} size="sm">
              Pitch
            </WorkflowButton>
          ) : null
        }
        empty="No backlink pages yet. Find pages adds a few candidates from the prospects list."
      />
    </Page>
  );
}
