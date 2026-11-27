// `?app=kit`: every M6b kit piece on one dashboard, for screenshots and break-ui. It imports only what a real dashboard
// may (`react` and `@dashagent/dashboard`) and uses only the classes AUTHORING.md lists, so what shows here is what a
// generated dashboard gets. `?data=worst` swaps in long names and big counts; `?draft=1` shows the Suggested marks.
import {
  ActivityIcon,
  BookIcon,
  BriefcaseIcon,
  Button,
  CalendarIcon,
  ClipboardCheckIcon,
  DocumentIcon,
  Documents,
  EyeIcon,
  FileDiffIcon,
  FilterIcon,
  GlobeIcon,
  History,
  HomeIcon,
  LayersIcon,
  LightbulbIcon,
  LinkIcon,
  MailIcon,
  Metric,
  Metrics,
  NewspaperIcon,
  Page,
  Pages,
  Parameters,
  RecordTable,
  SearchIcon,
  SearchInput,
  Section,
  Segmented,
  SettingsIcon,
  Sheet,
  StatusDot,
  Suggested,
  TagIcon,
  TextDiff,
  Toolbar,
  TrendingUpIcon,
  UsersIcon,
  useApprovals,
  type RecordRow,
} from '@dashagent/dashboard';
import { useMemo, useState } from 'react';
import { clauseAfter, clauseBefore, longContract } from './documents';

const query = new URLSearchParams(location.search);
const worst = query.get('data') === 'worst';
/** `?layout=tabs` shows the same pages as a tab row. */
const layout = query.get('layout') === 'tabs' ? 'tabs' : 'sidebar';

function Status({ row }: { row: RecordRow }) {
  const status = row.fields.status;
  if (typeof status !== 'string') return <span className="text-fg-tertiary">–</span>;
  const tone = status === 'live' ? 'running' : status === 'lost' ? 'failed' : null;
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      {tone && <StatusDot tone={tone} />}
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}

const icons = {
  HomeIcon,
  LinkIcon,
  SearchIcon,
  DocumentIcon,
  FileDiffIcon,
  BookIcon,
  ClipboardCheckIcon,
  UsersIcon,
  SettingsIcon,
  ActivityIcon,
  GlobeIcon,
  TagIcon,
  TrendingUpIcon,
  CalendarIcon,
  MailIcon,
  NewspaperIcon,
  LightbulbIcon,
  EyeIcon,
  BriefcaseIcon,
  LayersIcon,
  FilterIcon,
};

function Overview() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [period, setPeriod] = useState('month');
  const shown = Object.entries(icons).filter(([name]) => name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Page
      title="Overview"
      description="Contracts in review, what waits for you and how long reviews take."
      actions={
        <Button variant="primary" onClick={() => setOpen(true)}>
          Review contract
        </Button>
      }
    >
      <Suggested note={worst ? 'Shows signed contracts per month, the average time to signature and what each review cost across every matter' : 'Shows signed contracts per month'}>
        <Metrics>
          <Metric label="In review" value={worst ? '9,876,543' : '12'} hint="3 wait for you" />
          <Metric label="Signed this month" value="31" hint="Up from 24" />
          <Metric label="Average review" value="2h 14m" hint="Per contract" />
          <Metric label="Clauses flagged" value="47" hint="Against the playbook" />
        </Metrics>
      </Suggested>
      <Section title="Toolbar and search" description="A page's search and filters, in one row; the count sits at the end.">
        <Toolbar end={<span className="text-caption text-fg-tertiary tabular-nums">{shown.length} icons</span>}>
          <SearchInput value={query} onChange={setQuery} placeholder="Search icons" />
          <Segmented
            aria-label="Period"
            value={period}
            onValueChange={setPeriod}
            options={[
              { value: 'week', label: 'Week' },
              { value: 'month', label: 'Month' },
              { value: 'year', label: 'Year' },
            ]}
          />
        </Toolbar>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {shown.map(([name, Icon]) => (
            <div key={name} className="flex min-w-0 items-center gap-2 rounded-sm border border-border px-3 py-2 text-caption text-fg-secondary">
              <Icon className="size-4 shrink-0 text-fg" />
              <span className="truncate">{name}</span>
            </div>
          ))}
        </div>
      </Section>
      <Suggested>
        <Section title="Waiting for you" description="A part a suggestion adds, without a note.">
          <p className="text-body text-fg-secondary">Nothing waits for you.</p>
        </Section>
      </Suggested>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        size="lg"
        title={worst ? 'Northwind Logistics master services agreement, schedule 4 (delivery and service levels), version 12 final final' : 'Northwind master services agreement'}
        description="Clause 7, delivery · redlined 4 minutes ago"
        actions={
          <>
            <Button variant="primary" onClick={() => setOpen(false)}>
              Accept redline
            </Button>
            <Button onClick={() => setOpen(false)}>Send back</Button>
          </>
        }
      >
        <div className="flex flex-col gap-6">
          <TextDiff before={clauseBefore} after={clauseAfter} label="Clause 7: Delivery" />
          <TextDiff before={clauseBefore} after={clauseAfter} mode="split" label="Side by side" />
        </div>
      </Sheet>
    </Page>
  );
}

function Backlinks() {
  return (
    <Page title="Backlinks" description="Pages that link to the blog, or could. Search, filter by status, and open a row for its history.">
      <RecordTable
        collection="backlinks"
        fields={['url', 'site', 'status', 'rating']}
        render={{ status: (row) => <Status row={row} /> }}
        search
        filters={[{ field: 'status' }]}
        details="sheet"
        rowActions={(row) => (row.fields.status === 'found' ? <Button size="sm">Pitch</Button> : null)}
        empty="No backlink pages yet. Find pages adds a few candidates."
      />
      <Section title="Topics" description="Inline details, a search over two fields and a segmented filter (three options; five or more become a select, as above).">
        <RecordTable collection="topics" search={{ fields: ['title', 'keyword'], placeholder: 'Search titles and keywords' }} filters={[{ field: 'status', label: 'Stage' }]} />
      </Section>
    </Page>
  );
}

function Contracts() {
  const { before, after } = useMemo(() => longContract(8), []);
  return (
    <Page title="Contracts" description="Every contract in the matter folder. Open one to read it; the NDA opens on its redline.">
      <Documents
        glob="contracts/**"
        title="Contracts"
        render={(file) => (file.path.endsWith('nda.txt') ? <TextDiff before={before} after={after} label="Redline against the playbook" /> : null)}
      />
      <Documents glob="out/**" title="Reports" empty="Reports the review writes show here." />
      <Documents glob="nothing/**" title="Signed copies" empty="Signed copies land here once a contract is signed." />
    </Page>
  );
}

function Redlines() {
  const [sample, setSample] = useState<'clause' | 'long' | 'rewrite' | 'same'>(worst ? 'long' : 'clause');
  const [mode, setMode] = useState<'inline' | 'split'>('inline');
  const long = useMemo(() => longContract(180), []);
  const texts =
    sample === 'clause'
      ? { before: clauseBefore, after: clauseAfter }
      : sample === 'long'
        ? long
        : sample === 'rewrite'
          ? { before: clauseBefore, after: 'Entirely new wording that shares nothing with the old clause, written from scratch by counsel.' }
          : { before: clauseBefore, after: clauseBefore };
  return (
    <Page title="Redlines" description="Word-level changes as grey tints: additions underlined, removals struck through.">
      <Toolbar>
        <Segmented
          aria-label="Sample"
          value={sample}
          onValueChange={setSample}
          options={[
            { value: 'clause', label: 'A clause' },
            { value: 'long', label: 'A 5,000-word contract' },
            { value: 'rewrite', label: 'A rewrite' },
            { value: 'same', label: 'No changes' },
          ]}
        />
        <Segmented
          aria-label="Layout"
          value={mode}
          onValueChange={setMode}
          options={[
            { value: 'inline', label: 'Inline' },
            { value: 'split', label: 'Side by side' },
          ]}
        />
      </Toolbar>
      <TextDiff before={texts.before} after={texts.after} mode={mode} label={sample === 'long' ? 'Master services agreement, all clauses' : 'Clause 7: Delivery'} />
    </Page>
  );
}

export function KitApp() {
  const waiting = (useApprovals().data?.length ?? 0) > 0;
  return (
    <Pages
      layout={layout}
      header={
        worst
          ? { title: 'A contract review product with a name long enough to be cut', subtitle: 'northwind-logistics-and-acme-coffee-roasters.example.com' }
          : { title: 'Counsel desk', subtitle: 'Acme Coffee Roasters' }
      }
      pages={[
        { id: 'overview', title: 'Overview', icon: <HomeIcon />, content: <Overview />, badge: waiting ? <StatusDot tone="waiting" /> : undefined },
        { id: 'backlinks', title: worst ? 'Backlinks and referring domains from every market' : 'Backlinks', icon: <LinkIcon />, content: <Backlinks /> },
        { id: 'contracts', title: 'Contracts', icon: <DocumentIcon />, content: <Contracts /> },
        { id: 'redlines', title: 'Redlines', icon: <FileDiffIcon />, content: <Redlines /> },
        { id: 'playbook', title: 'Playbook', icon: <BookIcon />, content: <Page title="Playbook">{<Documents glob="contracts/playbook/**" />}</Page> },
        { id: 'activity', title: 'Activity', icon: <ActivityIcon />, group: 'secondary', content: <Page title="Activity">{<History />}</Page> },
        { id: 'settings', title: 'Settings', icon: <SettingsIcon />, group: 'secondary', content: <Page title="Settings">{<Parameters />}</Page> },
      ]}
    />
  );
}
