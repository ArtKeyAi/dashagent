// The frame side of the layout harness (`layout.html`, M6d task 8): a dashboard with many pages in the kit's sidebar
// (a rail of icons under 1100px, or with `?icons=0` a tab row with a More menu), record tables with row actions, and a
// plain table of worst-case values with a pinned column of row buttons. It imports only what a real dashboard may.
// `?page=<id>` opens on a page.
import '../src/kit.css';
import {
  ActionButton,
  ActivityIcon,
  EyeIcon,
  HomeIcon,
  LightbulbIcon,
  LinkIcon,
  NewspaperIcon,
  Page,
  Pages,
  RecordTable,
  RunPanel,
  Section,
  SettingsIcon,
  StatusDot,
  Table,
  TrendingUpIcon,
  UsersIcon,
  WorkflowButton,
  formatMoney,
  useSuite,
} from '@dashagent/dashboard';
import { mount } from '../src/runtime';

const query = new URLSearchParams(location.search);
const worst = query.get('data') === 'worst';
const icons = query.get('icons') !== '0';

interface Contact {
  id: string;
  name: string;
  email: string;
  company: string;
  site: string;
  deals: number;
  value: number | null;
  note: string;
}

const demoContacts: Contact[] = [
  { id: 'c1', name: 'Dana Whitfield', email: 'dana@acme.test', company: 'Acme Robotics', site: 'acme.test', deals: 2, value: 48000, note: 'Wants a one-warehouse pilot first.' },
  { id: 'c2', name: 'Tomás Ferreira', email: 'tomas@globex.test', company: 'Globex', site: 'globex.test/partners', deals: 1, value: 120000, note: 'Budget call next week.' },
  { id: 'c3', name: 'Mei Lin', email: 'mei@initech.test', company: 'Initech', site: 'initech.test', deals: 0, value: null, note: '' },
];

// break-ui: long names, unbreakable emails and URLs, one-letter names, missing fields, huge counts, non-Latin text.
const worstContacts: Contact[] = [
  {
    id: 'w1',
    name: 'Maximiliana Alexandra Konstantinopoulou-Vanderbilt de la Fontaine',
    email: 'maximiliana.alexandra.konstantinopoulou-vanderbilt@a-very-long-company-domain-name.example.com',
    company: 'Internationale Gesellschaft für Lagerautomatisierung und Fördertechnik mbH & Co. KG',
    site: 'https://www.a-very-long-company-domain-name.example.com/en-us/partners/programme/details?ref=newsletter-2026-q4',
    deals: 1_284_903,
    value: 98_765_432_101.5,
    note: 'Asked for the revised proposal, the security questionnaire, the data processing agreement and a reference customer in the same region before the end of the quarter.',
  },
  { id: 'w2', name: 'Q', email: 'q@x.io', company: 'X', site: 'x.io', deals: 0, value: 0, note: 'Ok.' },
  { id: 'w3', name: '山田 太郎', email: 'taro.yamada@例え.テスト', company: '株式会社ロボット倉庫オートメーション', site: 'https://例え.テスト/会社概要', deals: 12, value: 3_500_000, note: '来週の予算会議で決定します。' },
  { id: 'w4', name: 'محمد عبد الرحمن', email: 'mohammed@example.ae', company: 'شركة الخليج للأتمتة', site: 'example.ae', deals: 3, value: -12_500, note: 'يريد عرضا جديدا' },
  { id: 'w5', name: '', email: '', company: '', site: '', deals: 0, value: null, note: '' },
];

const contacts = worst ? worstContacts : demoContacts;

function Contacts() {
  return (
    <Section title="Contacts" count={contacts.length}>
      <Table<Contact>
        rows={contacts}
        rowKey={(row) => row.id}
        caption="Contacts"
        onRowClick={() => {}}
        columns={[
          { key: 'name', title: 'Name' },
          { key: 'email', title: 'Email' },
          { key: 'company', title: 'Company' },
          { key: 'site', title: 'Site' },
          { key: 'deals', title: 'Deals', numeric: true },
          { key: 'value', title: 'Pipeline', numeric: true, render: (row) => formatMoney(row.value, 'USD') },
          { key: 'note', title: 'Last note' },
          {
            key: 'actions',
            title: '',
            sortable: false,
            sticky: true,
            render: () => (
              <div className="-my-1 flex items-center justify-end gap-2" onClick={(event) => event.stopPropagation()}>
                <ActionButton name="check-post" inputs={{ slug: 'x' }} variant="ghost" size="sm">
                  Research
                </ActionButton>
                <WorkflowButton workflow="outreach" inputs={{ url: 'https://example.com' }} size="sm">
                  Draft email
                </WorkflowButton>
              </div>
            ),
          },
        ]}
      />
    </Section>
  );
}

function Topics() {
  return (
    <Page title="Topics" description="What people search for that the blog could answer.">
      <RecordTable
        collection="topics"
        search
        filters={[{ field: 'status' }]}
        details="sheet"
        rowActions={(row) => (
          <>
            <ActionButton name="check-post" collection="topics" record={row} variant="ghost" size="sm">
              Check
            </ActionButton>
            <WorkflowButton workflow="write-post" collection="topics" record={row} size="sm">
              Write post
            </WorkflowButton>
          </>
        )}
      />
    </Page>
  );
}

function Backlinks() {
  return (
    <Page title="Backlinks" description="Pages that link to the blog, and the ones worth pitching.">
      <RecordTable
        collection="backlinks"
        details="sheet"
        rowActions={(row) => (
          <WorkflowButton workflow="outreach" collection="backlinks" record={row} size="sm">
            Pitch
          </WorkflowButton>
        )}
      />
      <Contacts />
    </Page>
  );
}

const simple = (title: string, collection: string) => (
  <Page title={title}>
    <RecordTable collection={collection} details="sheet" />
  </Page>
);

function LayoutApp() {
  const name = useSuite().data?.name ?? '';
  return (
    <>
      <Pages
        layout="sidebar"
        header={{ title: name }}
        initial={query.get('page') ?? 'backlinks'}
        pages={[
          { id: 'home', title: 'Home', icon: <HomeIcon />, content: simple('Home', 'posts') },
          // Without icons the narrow frame gets the tab row instead of the rail.
          { id: 'topics', title: 'Topics', icon: icons ? <LightbulbIcon /> : undefined, content: <Topics /> },
          { id: 'posts', title: worst ? 'Posts, drafts and everything in between' : 'Posts', icon: <NewspaperIcon />, content: simple('Posts', 'posts'), badge: <StatusDot tone="waiting" /> },
          { id: 'backlinks', title: 'Backlinks', icon: <LinkIcon />, content: <Backlinks /> },
          { id: 'rankings', title: 'Rankings', icon: <TrendingUpIcon />, content: simple('Rankings', 'rankings') },
          { id: 'performance', title: 'Performance', icon: <EyeIcon />, content: simple('Performance', 'posts') },
          { id: 'people', title: 'People', icon: <UsersIcon />, content: <Page title="People"><Contacts /></Page> },
          { id: 'activity', title: 'Activity', icon: <ActivityIcon />, group: 'secondary', content: simple('Activity', 'posts') },
          { id: 'settings', title: 'Settings', icon: <SettingsIcon />, group: 'secondary', content: simple('Settings', 'rankings') },
        ]}
      />
      <RunPanel />
    </>
  );
}

mount(LayoutApp);
