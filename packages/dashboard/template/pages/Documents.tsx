import { Documents, Page } from '@dashagent/dashboard';
import { folderTitle } from '../parts';

/** The documents the steps write, one table per folder they declare, newest first; a row opens its preview. */
export function DocumentsPage({ globs }: { globs: string[] }) {
  return (
    <Page title="Documents" description="What the steps write. Open one to read it here, or in its own app.">
      {globs.map((glob) => (
        <Documents key={glob} glob={glob} title={globs.length > 1 ? folderTitle(glob) : undefined} />
      ))}
    </Page>
  );
}
