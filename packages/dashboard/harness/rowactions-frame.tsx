// The frame side of the row actions harness (`rowactions.html`, an M6d follow-up): record tables with one, two and five
// row actions. A row shows two at most, then More, which opens its sheet with all five. The five-action table keeps the
// default inline details (More is then the only way to its sheet); `?details=sheet` switches it. It imports only what a
// real dashboard may, and wraps the five in a span, as Create wrote them.
import '../src/kit.css';
import { ActionButton, LinkIcon, NewspaperIcon, Page, Pages, RecordTable, RunPanel, Section, SettingsIcon, useSuite, WorkflowButton } from '@dashagent/dashboard';
import { mount } from '../src/runtime';

const query = new URLSearchParams(location.search);
const worst = query.get('data') === 'worst';
const details = query.get('details') === 'sheet' ? 'sheet' : 'inline';

// break-ui: labels as long as a field's verbs get, and rows that carry fewer actions than the rest.
const label = (demo: string, long: string) => (worst ? long : demo);

function RowActions() {
  return (
    <Page title="Row actions" description="One, two and five actions a row. A row shows two, then More.">
      <Section title="One action">
        <RecordTable
          collection="backlinks"
          fields={['url', 'site', 'status']}
          pageSize={5}
          details="sheet"
          rowActions={(row) =>
            worst && row.fields.status === 'lost' ? null : (
              <WorkflowButton workflow="outreach" collection="backlinks" record={row} size="sm">
                {label('Pitch', 'Pitch this page again')}
              </WorkflowButton>
            )
          }
        />
      </Section>
      <Section title="Two actions">
        <RecordTable
          collection="topics"
          pageSize={5}
          details="sheet"
          rowActions={(row) => (
            <>
              <ActionButton name="check-post" collection="topics" record={row} variant="ghost" size="sm">
                {label('Check', 'Check for broken links')}
              </ActionButton>
              {worst && row.fields.status === 'published' ? null : (
                <WorkflowButton workflow="write-post" collection="topics" record={row} size="sm">
                  {label('Write post', 'Write the post in your voice')}
                </WorkflowButton>
              )}
            </>
          )}
        />
      </Section>
      <Section title="Five actions">
        <RecordTable
          collection="posts"
          pageSize={5}
          details={details}
          rowActions={(row) => (
            <span className="flex flex-wrap gap-2">
              <ActionButton name="check-post" collection="posts" record={row} variant="ghost" size="sm">
                {label('Check', 'Check links and meta')}
              </ActionButton>
              <ActionButton name="refresh-serp" collection="posts" record={row} variant="ghost" size="sm">
                {label('Refresh results', 'Refresh search results')}
              </ActionButton>
              <WorkflowButton workflow="write-post" collection="posts" record={row} size="sm">
                {label('Rewrite', 'Rewrite in the house voice')}
              </WorkflowButton>
              <WorkflowButton workflow="outreach" collection="posts" record={row} inputs={{ url: row.fields.url }} size="sm">
                {label('Pitch', 'Pitch to backlink pages')}
              </WorkflowButton>
              <ActionButton name="publish" collection="posts" record={row} variant="ghost" size="sm">
                {label('Publish', 'Publish to the blog')}
              </ActionButton>
            </span>
          )}
        />
      </Section>
    </Page>
  );
}

function RowActionsApp() {
  const name = useSuite().data?.name ?? '';
  return (
    <>
      <Pages
        layout="sidebar"
        header={{ title: name }}
        pages={[
          { id: 'rows', title: 'Row actions', icon: <NewspaperIcon />, content: <RowActions /> },
          { id: 'backlinks', title: 'Backlinks', icon: <LinkIcon />, content: <Page title="Backlinks"><RecordTable collection="backlinks" details="sheet" /></Page> },
          { id: 'settings', title: 'Settings', icon: <SettingsIcon />, group: 'secondary', content: <Page title="Settings"><RecordTable collection="rankings" details="sheet" /></Page> },
        ]}
      />
      <RunPanel />
    </>
  );
}

mount(RowActionsApp);
