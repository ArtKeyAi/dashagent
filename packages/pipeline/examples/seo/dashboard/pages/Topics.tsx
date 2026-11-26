import { Page, RecordTable, TaskButton, WorkflowButton } from '@dashagent/dashboard';
import { Status } from '../components/Status';
import { Waiting } from '../components/Waiting';

/** Topics to write about. Write runs `write-post` on the row: its slug and title fill the workflow's inputs. */
export function Topics() {
  return (
    <Page
      title="Topics"
      description="What people search for that the blog could answer. Write turns a topic into a post, with your approval before it’s published."
      actions={
        <TaskButton
          title="Find new topics"
          prompt="Find three new topics about cafés that aren't in the topics collection yet, and add them with status idea."
          agents={['topic-finder']}
          tier="fast"
        >
          Find topics
        </TaskButton>
      }
    >
      <Waiting />
      <RecordTable
        collection="topics"
        fields={['title', 'keyword', 'volume', 'status']}
        render={{ status: (row) => <Status row={row} /> }}
        rowActions={(row) =>
          row.fields.status === 'published' ? null : (
            <WorkflowButton workflow="write-post" collection="topics" record={row} size="sm">
              Write
            </WorkflowButton>
          )
        }
        empty="No topics yet. Find topics adds a few to start with."
      />
    </Page>
  );
}
