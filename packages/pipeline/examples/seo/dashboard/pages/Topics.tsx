import { Page, RecordTable, TaskButton, WorkflowButton } from '@dashagent/dashboard';
import { Status } from '../components/Status';

/**
 * What people search for that the blog could answer. Write post runs `write-post` on the row: its slug and title fill
 * the workflow's inputs, and the post's publish waits for you on Posts.
 */
export function Topics() {
  return (
    <Page
      title="Topics"
      description="What people search for that the blog could answer. Write a post for one, and it’s published once you approve it."
      actions={
        <>
          <TaskButton
            title="Find new topics"
            prompt="Find three new topics about cafés that aren't in the topics collection yet, and add them with status idea."
            agents={['topic-finder']}
            tier="fast"
            variant="primary"
          >
            Find topics
          </TaskButton>
          <WorkflowButton workflow="grow">Grow traffic</WorkflowButton>
        </>
      }
    >
      <RecordTable
        collection="topics"
        fields={['title', 'keyword', 'volume', 'status']}
        render={{ status: (row) => <Status row={row} /> }}
        search={{ fields: ['title', 'keyword', 'slug'], placeholder: 'Search topics or keywords' }}
        filters={[{ field: 'status' }]}
        details="sheet"
        rowActions={(row) =>
          row.fields.status === 'published' ? null : (
            <WorkflowButton workflow="write-post" collection="topics" record={row} size="sm">
              Write post
            </WorkflowButton>
          )
        }
        empty="No topics yet. Find topics adds a few to start with."
      />
    </Page>
  );
}
