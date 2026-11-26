import { Page, RecordTable } from '@dashagent/dashboard';
import { Link, Status } from '../components/Status';

/** Posts, from draft to published. A post's history shows who wrote, edited and published it, in which run. */
export function Posts() {
  return (
    <Page title="Posts" description="Each post’s draft, edit and publish. Open a post to see who changed it and in which run.">
      <RecordTable
        collection="posts"
        fields={['title', 'status', 'url']}
        render={{ status: (row) => <Status row={row} />, url: (row) => <Link href={row.fields.url} /> }}
        empty="No posts yet. Write a post from a topic on the Topics page."
      />
    </Page>
  );
}
