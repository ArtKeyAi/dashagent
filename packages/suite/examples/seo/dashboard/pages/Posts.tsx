import { Documents, Page, RecordTable, Section, WorkflowButton } from '@dashagent/dashboard';
import { Link, Status } from '../components/Status';
import { Waiting } from '../components/Waiting';

/**
 * Posts from draft to published, with their views, and the post files themselves: open one to read it. A post's
 * details show who wrote, edited and published it, in which run. Publishing waits for you here.
 */
export function Posts() {
  return (
    <Page
      title="Posts"
      description="Every post from draft to published, with how many people read it."
      actions={
        <WorkflowButton workflow="write-post" variant="primary">
          Write post
        </WorkflowButton>
      }
    >
      <Waiting kinds={['publish']} title="Ready to publish" />
      <RecordTable
        collection="posts"
        fields={['title', 'status', 'views', 'url']}
        render={{ status: (row) => <Status row={row} />, url: (row) => <Link href={row.fields.url} /> }}
        search={{ fields: ['title', 'slug', 'url'], placeholder: 'Search posts' }}
        filters={[{ field: 'status' }]}
        details="sheet"
        empty="No posts yet. Write post turns a topic into a draft; Topics has the ideas."
      />
      <Section title="Files" description="The posts as the writer and editor left them, in posts/.">
        <Documents glob="posts/**" empty="Each post’s Markdown file lands here once the writer drafts it." />
      </Section>
    </Page>
  );
}
