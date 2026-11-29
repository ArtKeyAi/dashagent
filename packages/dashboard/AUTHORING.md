# Writing a suite dashboard

A dashboard is the suite's own app: a **real SaaS product for its field**, with the agents underneath. An SEO
suite's dashboard is an SEO tool (topics, posts, backlinks, rankings); a contract-review suite's is a
contract-review tool (contracts, a playbook, redlines). You write it in React (TSX) in the suite's `dashboard/`
folder. The app compiles it and shows it in a sandboxed frame that talks to the app only through `@dashagent/dashboard`.

## Real SaaS, invisible agents

Advice, not a rule: nothing checks it, and a dashboard may break it when the field needs to.

- **Name the field first.** From the suite's name, description, skills and collections, say in a few words what
  product this is ("an SEO tool", "a contract-review tool"), then build the dashboard that product would have.
- **A home first, then the field's own pages.** The first page is the field's home, named for it ("Studio",
  "Today", "Desk", "Home"): the 3 to 5 figures that matter in the field and its main verbs as quick actions (The
  home, below). Then the sidebar lists what people in the field work in: Topics, Posts, Backlinks, Rankings;
  Contracts, Playbook, Redlines. No generic Overview, Outputs, Runs or History: the home is the field's desk, not a
  list of runs.
- **Work flows from row to row.** When the rows one workflow fills can start another, each row carries that verb:
  Write blog on each keyword, Review on each contract (Connected workflows, below).
- **Actions are the field's verbs.** "Write post", "Find pages", "Pitch", "Review contract", "Send for signature";
  not "Run", "Start workflow" or a workflow's id.
- **Tables, documents, charts, previews and detail sheets carry the page.** A row opens in a `Sheet`; a document reads
  in place; a number that changes gets a chart.
- **Approvals read as domain decisions, with their cost,** on the page where the decision is: "Ready to publish" on
  Posts, "Pitches to send" on Backlinks, with the waiting dot on that page in the sidebar.
- **Agent plumbing** (runs, subagents, message threads, `NewTask`, `RunFacts`, `Stages`, `History`) only if it helps
  someone, and then somewhere secondary: an Activity page in the sidebar's `secondary` group, a row's status, or a
  sheet. Leave it out when nothing needs it: the app's chat shows every run as a card, and More → Edit suite holds
  the subagents, scripts and files.
- **The host bar above the frame is the app's** (Dashboard, the request box, Approvals, History, Chat, More). Don't
  rebuild it inside the frame. Everything under it is yours.
- **The same calm everywhere:** the app's greys and status colours, its type scale, no field-specific colour (Style,
  below).

## Files

```
dashboard/
  App.tsx            # default export: the root component (the page list)
  pages/*.tsx        # one file per page
  components/*.tsx   # pieces shared by pages
data/                # record collections (data/<collection>/*.jsonl, kept by the app), or plain data files
scripts/             # scripts the dashboard runs (runScript, or a workflow's script steps)
```

- `App.tsx` must `export default` a component. It renders `<Pages>`.
- **Imports:** only `react`, `@dashagent/dashboard` and relative files under `dashboard/`. Anything else fails the
  build. No npm packages, no Node APIs, no `@dashagent/types` (every data type is exported by `@dashagent/dashboard`).
- **Never hard-code step ids, step titles or input ids.** An update from the source can rename them. Read them at run
  time from `useSuite()`. Workflow ids and collection names may be written in a page (they're the suite's own
  names, from `suite.yaml`): the kit's blocks show a notice, not a crash, when one is missing.
- **The template** (what Create starts from, and what a Create that fails falls back to) is a plain shell laid out at
  run time by `dashboard/model.ts`: a Home with the suite's figures (rows per collection, what waits, what the work
  cost this month) and every workflow as a quick action; a page per collection with its workflows (a workflow is a
  row's action when the row's fields fill every required input, or it takes the row's key); a Documents page when
  steps declare outputs; and Settings at the foot. With no collections, one page titled after the suite with its
  figures, actions, documents and latest work. It's a starting point, not something to keep: replace its pages with
  the field's.

## The page pattern

```tsx
// App.tsx (SEO studio's): the home, the field's pages with icons, the product's name on top, the agents' side at the foot.
import { ActivityIcon, HomeIcon, LightbulbIcon, LinkIcon, NewspaperIcon, Pages, StatusDot, TrendingUpIcon, useApprovals, useSuite } from '@dashagent/dashboard';
import { Activity } from './pages/Activity';
import { Backlinks } from './pages/Backlinks';
import { Home } from './pages/Home';
import { Posts } from './pages/Posts';
import { Rankings } from './pages/Rankings';
import { Topics } from './pages/Topics';

export default function App() {
  const name = useSuite().data?.name ?? '';
  const approvals = useApprovals().data ?? [];
  // The waiting dot sits on the page where the decision is: a publish on Posts.
  const publish = approvals.some((item) => item.type === 'gate' && item.gate.spec.kind === 'publish');
  return (
    <Pages
      layout="sidebar"
      header={{ title: name }}
      pages={[
        { id: 'home', title: 'Home', icon: <HomeIcon />, content: <Home /> },
        { id: 'topics', title: 'Topics', icon: <LightbulbIcon />, content: <Topics /> },
        { id: 'posts', title: 'Posts', icon: <NewspaperIcon />, content: <Posts />, badge: publish ? <StatusDot tone="waiting" /> : undefined },
        { id: 'backlinks', title: 'Backlinks', icon: <LinkIcon />, content: <Backlinks /> },
        { id: 'rankings', title: 'Rankings', icon: <TrendingUpIcon />, content: <Rankings /> },
        { id: 'activity', title: 'Activity', icon: <ActivityIcon />, group: 'secondary', content: <Activity /> },
      ]}
    />
  );
}
```

- `Pages` switches pages in place. `layout="sidebar"` (the SaaS layout) is a list on the left that becomes a tab row on
  narrow frames; the default is a tab row. `header={{ title, subtitle? }}` names the product at the top. Each page
  takes `icon` (a kit icon as an element, `<LinkIcon />`), `badge` (state beside the title, such as the waiting dot),
  `hidden`, and `group: 'secondary'` to sit at the sidebar's foot under a divider (settings, the agents' activity).
  `usePages().go(id)` shows another page. Pages never change the frame's address.
- Each page is one `<Page title description actions>`: at most one primary action, in `actions`. Group content in
  `<Section title>`; `card` draws a bordered panel (cards never nest: no card inside a card).

## The home: figures and quick actions

Advice, not a rule: nothing checks it. The first page is where someone in the field starts their day.

- **3 to 5 figures that matter in the field,** in one `Metrics` row of `Metric`s (four read best), with real numbers
  from the collections and the runs: published posts, posts in progress, cost per post, waiting for you; contracts to
  review, high risk, cost per review. Not runs, steps or tokens for their own sake.
  - A count without reading every row: `useCollection('posts', { where: { status: 'published' }, limit: 1 }).total`.
  - A cost from `useRuns({ limit: 200 })`: `run.usage.costUsd` of one workflow's finished runs (`run.workflow`,
    `run.status === 'completed'`). It's null when the agent doesn't report it: show `–`, never `$0`.
  - What waits: `useApprovals().data`, with a `StatusDot tone="waiting"` beside a count above zero.
  - Each `Metric` gets a `hint` that says what the number covers ("Of 12 posts", "Across 6 posts written").
- **Then the quick actions:** the field's main workflows as `WorkflowButton`s named with its verbs, in a row
  (`<div className="flex flex-wrap items-start gap-2">`), at most one `variant="primary"`. A job no workflow does (find
  topics) can be a `TaskButton`.
- **Then, if it helps, what's next:** a short list with its row action, such as the topic ideas to write
  (`RecordTable where={{ status: 'idea' }} pageSize={5}`).
- Leave out run tables, step lists and "Recent runs": they're the agents' side (an Activity page, if anything).

## Connected workflows

Inside one suite, one workflow's results start the next with a click: Find keywords fills a keywords collection,
and each keyword has Write blog.

- **When the rows one workflow fills can fill another workflow's required inputs,** each row gets that action:
  `WorkflowButton workflow collection record`. The row's fields fill the inputs with the same ids, the run is linked to
  the row (its history shows it), and the button asks only for what the row doesn't give.
- **A field named differently** fills an input through `inputs`, which wins over the row's own:
  `inputs={{ keyword: row.fields.term }}`. An empty field fills nothing, so the button asks for it.
- **When a step produces a list another workflow could take** (related keywords from research, clauses to negotiate,
  leads from a search), give the list a collection, so each item is a row with its action:
  1. declare the collection in `suite.yaml`, with a `status` that says where each row stands;
  2. tell the step's agent to write it, in its `agents/<name>.md`: "Add each keyword you find to the `keywords`
     collection with `records_upsert`: `term`, `volume`, `status` new" (a script writes it through
     `DASHAGENT_RECORDS_OUT`), and the next workflow's agent to set the row's status when it's done;
  3. wire the row's action, and hide it once the row is done.

```yaml
collections:
  keywords:
    title: Keywords
    key: term
    fields:
      term: { type: text, title: Keyword, required: true }
      volume: { type: number, title: Searches a month }
      status: { type: choice, title: Status, options: [new, written], default: new }
workflows:
  find-keywords:
    title: Find keywords
    description: Researches keywords for a topic and adds each one to the keywords collection.
    inputs:
      topic: { type: text, title: Topic, required: true }
    steps:
      - agent: researcher
  write-blog:
    title: Write blog
    description: Writes a blog post for one keyword and sets its row's status to written.
    inputs:
      keyword: { type: text, title: Keyword, required: true }
    steps:
      - agent: writer
```

```tsx
<RecordTable
  collection="keywords"
  fields={['term', 'volume', 'status']}
  rowActions={(row) =>
    row.fields.status === 'written' ? null : (
      // The collection calls it `term`; the workflow's input is `keyword`.
      <WorkflowButton workflow="write-blog" collection="keywords" record={row} inputs={{ keyword: row.fields.term }} size="sm">
        Write blog
      </WorkflowButton>
    )
  }
  empty="No keywords yet. Find keywords adds the ones worth writing about."
/>
```

## Data hooks

Every data hook returns `{ data, error, loading, refresh }`. `data` is `undefined` until loaded and stays while it
refetches; the app pushes changes, so data stays current without polling. `error` is a **string** (the reason) or
`null`, never an `Error`: show it as `{error}`, not `error.message`. Handle all three states: a `Skeleton` (or the
block's own) while loading, a `Notice tone="failed"` on error, and a useful empty state.

| Hook | Data |
|---|---|
| `useSuite()` | `name`, `description`, `steps` (`id`, `title`, `gate`, `outputs`, and `enabled: false` on a step turned off, which runs skip), `inputs`, `parameters`, `keys` (names only), `scripts`, `needsSetup`, `state`, and always (empty when none): `workflows` (`id`, `title`, `description`, `kind`: `steps` or `free`, `inputs`, `steps`, `agents`, `outputs`), `agents` (`name`, `description`: the subagents a task may use) and `collections` (`name`, `title`, `key`, `fields`, `count`; the reserved `outcomes` is among them when the suite records outcomes) |
| `useCollection(name, { where?, limit?, cursor? })` | `data` is the rows, **an array of `RecordRow`** (`row.id`, `row.fields.status`, `row.updatedAt`, `row.by`), newest change first; `total` and `next` (the next page's cursor) sit beside it. `limit` is 100 by default, at most 1,000. Live |
| `useRecordHistory(name, { id?, field? })` | `RecordHistoryEntry[]`, oldest first: `at`, `id`, `op` (`create`, `update`, `delete`), `changes` (`field`, `from`, `to`), `by` (`kind`, `runId`, `stepId`). Live |
| `useRuns({ limit? })` | `RunInfo[]`, newest first, live. Includes agent tasks and scripts: `run.kind` is `suite`, `task` or `script` |
| `useRun(runId)` | One run, live, plus `activity` (each running step's current tool line) and `lead` (a coordinator's own line) |
| `useApprovals()` | `Approval[]`: pending gates (`type: 'gate'`, with `gate.spec.kind` and `gate.spec.label`) and steps' permission and question requests across runs |
| `useEstimate()` | `StepEstimate[]`: the next run's expected cost per step, and declared prices |
| `useFiles(glob?)` | `DashboardFile[]` (`path`, `size`, `modifiedAt`) in the suite folder, e.g. `useFiles('contracts/**')` |
| `useFile(path)` | `data` **is the text itself, a string** (UTF-8, up to 5 MB), and `truncated` sits beside it: `const { data: text, truncated } = useFile('out/report.md')`, then `text?.trim()`. (`readFile` is the one that returns `{ text, truncated, size }`.) |
| `useJsonFile<T>(path)` | The file parsed as JSON (plain data files; prefer collections) |
| `useParameters()` | `{ fields, values }` |
| `useChanges()` | `SuiteChange[]`: the app's edits (Create, dashboard changes, parameter saves, the editor, learned rules…), each with `canUndo` |
| `useSchedules()` | `Schedule[]`: `title`, `target` (`workflow`, `inputs`, `record`), `cron`, `on`, `nextFireAt`, `createdBy` (`you`, `dashboard`, `agent`), `proposal` (`pending` while it waits for you, `declined`, or null), `problem`, `events` (what happened, newest last). Live |
| `useOutcomes(runId)` | `{ fields, values }`: the suite's `outcomes:` fields and what's recorded on that run (empty `fields` when it declares none). Live |
| `useRules()` | `string[]`: the rules the suite learned from your words, one line each. Read only |
| `useChat()` | `{ busy, items }`: the suite chat |
| `useJob()` | The running edit job (a parameter save), or `null` |
| `useDraft()` | The suggested update this frame runs as a draft (`suggestionId`, `title`), or `null` (Suggested updates, below) |
| `useNow(active)` | The time, ticking each second while `active`, for elapsed times |

A run's `steps` are not fixed: a coordinator run adds steps as it goes (its own activity streams as `lead`), and a
task or script run has one step (`task` or `script`). Loop over `run.steps`; never index a step by position.

## Actions

Plain async functions; call them from event handlers. Each takes **one options object**. They reject with a readable
reason when the app refuses (show it with `Notice tone="failed"`). Runs they return appear in `useRuns` at once.

| Action | Does |
|---|---|
| `startRun({ inputs, workflow?, record? })` | Runs a workflow (`default` when left out). `inputs` are checked against that workflow's inputs; `record: { collection, id }` links the run to a row |
| `stopRun({ runId })`, `resumeRun({ runId })` | |
| `undoLastRun()` | Puts back the files the last run changed (not what it sent or published) |
| `runTask({ title, prompt, tier?, agents?, inputs?, maxTurns?, record? })` | An ad-hoc task. With `agents` (subagent names), an orchestrator agent runs it and hands them work by message, up to `maxTurns` subagent turns (20 by default, at most 100); without, the agent works alone. A run of kind `task` |
| `runScript({ path, args? })` | Runs a file under `scripts/` or `bin/`. A run of kind `script` |
| `decide({ runId, stepId, decision, comment? })` | Approves or rejects an `approval` gate (`decision: 'approve' \| 'reject'`). Refused for money, publish, send and delete gates |
| `showApproval({ runId, stepId })` | Opens the app's own approval sheet on a gate; the user's click there decides it. For money, publish, send and delete gates |
| `upsertRecord({ collection, id?, fields })` | Creates or changes one row (`fields` merge; `null` clears one). A keyed collection takes the id from its key field. Kept in the row's history, by the dashboard |
| `deleteRecord({ collection, id })` | Deletes one row (its history keeps the delete) |
| `answer({ runId, requestId, answer })` | Answers a step's permission or question request |
| `feedback({ runId, verdict, comment? })` | `verdict: 'approve' \| 'reject' \| 'comment'`, kept with the run |
| `recordOutcome({ runId, values })` | Records how a run turned out: `values` sets `outcomes:` fields (`null` clears one). Kept on the run and in the `outcomes` collection, with history |
| `proposeSchedule({ target: { workflow, inputs?, record? }, cron, title? })` | Proposes a schedule (below). It stays off until you turn it on in the app |
| `pauseSchedule({ scheduleId })` | Switches a schedule off. Only you switch it on again, in the app |
| `removeSchedule({ scheduleId })` | Removes a schedule this dashboard proposed (others are refused: pause them) |
| `readFile({ path })` | `{ text, truncated, size }` |
| `writeFile({ path, text })`, `writeJsonFile({ path, data })` | Writes inside the suite folder (folders are created) |
| `deleteFile({ path })`, `openFile({ path })`, `revealFile({ path })` | Open uses the system's app; reveal shows it in its folder |
| `netFetch({ url, method?, headers?, body?, keyHeaders?, timeoutMs? })` | An HTTP request made by the app (below) |
| `saveParameters({ values })` | Saves parameter values; an agent then updates the instructions (watch `useJob()`) |
| `undoChange({ changeId? })` | Undoes one change (`useChanges`), or the latest one not undone |
| `ask({ text })` | Sends a message to the suite's chat agent; the reply shows in `useChat()` |

`fileUrl(path)` gives a URL for `<img>`, `<video>` and `<audio>` previews of a file in the folder.

```tsx
const [error, setError] = useState<string | null>(null);
<Button onClick={() => runTask({ title: 'Find topics', prompt: 'Find 5 topics and add them to the topics collection with status idea.', agents: ['topic-finder'] }).catch((e) => setError(e.message))}>
  Find topics
</Button>
{error && <Notice tone="failed">{error}</Notice>}
```

## The kit

**Blocks for the field's pages** (data included; drop them in):
- `RecordTable collection fields? render? rowActions? where? pageSize? empty? search? filters? details?`: a collection as
  a table (a column per field, newest change first, in pages of 25). `render` replaces a field's cell
  (`{ status: (row) => … }`); `rowActions` adds buttons at the end of each row (and in its sheet). `search` adds a
  search field over the newest 1,000 rows (`true` for every text and choice field, or `{ fields, placeholder }`);
  `filters={[{ field: 'status' }]}` adds a control per choice or toggle field, with All. `details="sheet"` opens a
  clicked row's fields and history in a sheet over the page (the default, `inline`, opens them under the table; don't
  put an inline one in a `card` section). `RecordHistory collection id` is that history on its own.
- `Documents glob title? empty? render?`: the files under a glob (`contracts/**`) as a documents table, newest first,
  with search once there are more than 10. A row opens the file in a sheet: Markdown and text read in place, images,
  video and audio preview, anything else offers Open and Show in folder. `render(file)` replaces the sheet's preview
  (return `null` to keep it), for a redline or a post with its figures.
- `TextDiff before after mode? label?`: before and after text, word by word, for redlines and edited copy. `inline`
  strikes removals and underlines additions in one text; `split` shows Before and After side by side. Unchanged
  stretches fold. Grey, never red and green; it draws its own border.
- `WorkflowButton workflow collection? record? inputs?`: runs one workflow, labelled with your verb. With a row
  (`collection` and `record`), the row's fields fill the inputs whose ids match and the run is linked to the row;
  `inputs` fixes values and maps a field named differently (`inputs={{ keyword: row.fields.term }}`). It starts at once
  when every required input has a value, else asks for the rest. `size="sm"` in table rows.
- `TaskButton title prompt agents? maxTurns? tier?`, `ScriptButton path args?`: start a task or script and show its
  status beside the button.
- `GateCard run gate stepTitle`: one waiting gate as a decision card (what it does, its declared price and expected
  usage). A money, publish, send or delete gate's one button, Approve in the app, opens the app's approval sheet.
  `Approvals` lists every gate, permission and question that waits (nothing when nothing does).
- `Schedules workflow? propose?`, `ProposeScheduleButton workflow? cron? title? inputs? size?`: the schedules, and the
  Propose form.
- `Parameters`, `Outputs runId? limit?` (a run's files with previews), `Feedback runId` (ends with the run's
  `Outcome` form when the suite declares `outcomes:`), `ChangeHistory`, `AgentBox`.
- `RunProblem run`: a failed run, said plainly where its work shows (a work sheet, a row's details): which step didn't
  finish, its error in its own words, a hint when a tool, key or file isn't set up, and Try again. Renders nothing for
  a run that didn't fail. Never show a failed run as "stopped" or leave its row looking busy.

**Agent plumbing** (for an Activity page or a sheet, if at all): `RunButton` (Run, R, for the `default` workflow),
`Stages runId?` (a run's steps, live), `History onSelect? selectedId?` (every run, task and script), `RunFacts runId`
(what a run was and did, its cost and gated actions), `NewTask agents? maxTurns?` (an instruction, the subagents as
checkboxes, Start task), `MessageThread runId` (a task's messages).

**Layout:** `Page`, `Section`, `Stack direction? gap?`, `Grid columns={1|2|3|4|'main-aside'|'aside-main'}`,
`Metrics` with `Metric label value hint? trend?` (up to five on a row), `Table`, `Markdown basePath?`, `ErrorBoundary`.
- `Sheet open onOpenChange title description? actions? size?`: a details panel that slides over the page from the
  right, for a row, a document or a keyword's chart. `md` is 480px, `lg` 720px. Escape, its X or a click beside it
  closes it. Keep what it shows in its own state, so it doesn't empty while it slides out (the Rankings example).
- `Toolbar end?` with `SearchInput value onChange placeholder?`: the row above a list you filter yourself (Escape
  clears the search). `RecordTable` and `Documents` bring their own.

**Primitives** (the app's own): `Button` (`variant="primary"` once per page, else secondary or `ghost`),
`LoadingButton loading`, `Input`, `Textarea`, `Field`, `Label`, `Select…`, `Switch`, `Segmented`, `Tabs…`,
`Tooltip…`, `Popover…`, `Dialog…`, `AlertDialog…` (confirm anything destructive), `DropdownMenu…`, `Badge`, `Kbd`,
`Notice tone?`, `EmptyState icon title action?`, `Skeleton`, `Spinner`, `Meter`, `StatusDot tone`, `StatusMark`.

**Icons**, for pages and buttons: `HomeIcon`, `DocumentIcon`, `FileDiffIcon`, `BookIcon`, `ClipboardCheckIcon`,
`LinkIcon`, `NewspaperIcon`, `LightbulbIcon`, `TrendingUpIcon`, `EyeIcon`, `UsersIcon`, `MailIcon`, `CalendarIcon`,
`TagIcon`, `GlobeIcon`, `BriefcaseIcon`, `LayersIcon`, `ActivityIcon`, `SettingsIcon`, `SearchIcon`, `FilterIcon`,
`ChartIcon`, `TableIcon`, `InboxIcon`, `PenIcon`, `SlidersIcon`, `PlayIcon`, `StopIcon`, `CheckIcon`, `XIcon`,
`FileIcon`, `FolderIcon`, `OpenIcon`, `CopyIcon`, `UndoIcon`, `MessageIcon`, `TerminalIcon`, `ClockIcon` and more.

**Formatters:** `formatUsd`, `formatCount`, `formatNumber`, `formatDuration`, `formatAgo`, `formatBytes`, `plural`,
`runTitle`, `runMark` (use it rather than `run.status`: a scheduled run held for the agent's plan limit stays
`running` but reads "Held until 14:05" in grey; `isHeld(run)`, `heldUntil(run.held)`), `formatValue(value, field?)` (a
record field's value as a cell shows it). Records: `seriesFromHistory(history, field)` (below),
`inputsFromRecord(inputs, row.fields)`.

### Tables

```tsx
<Table<Source>
  rows={sources.data}
  loading={sources.loading}
  rowKey={(row) => row.id}
  initialSort={{ key: 'authority', direction: 'desc' }}
  empty="No linking sites yet. Check backlinks to find them."
  columns={[
    { key: 'domain', title: 'Site' },
    { key: 'authority', title: 'Authority', numeric: true, width: '110px' },
    { key: 'status', title: 'Status', render: (row) => <><StatusDot tone={row.status === 'lost' ? 'failed' : 'running'} /> {row.status}</> },
  ]}
/>
```
Columns sort by clicking their header (`sortable: false` to stop it); `value` sets what a rendered column sorts by.
`onRowClick` and `selectedKey` make a list that opens a `Sheet`.

### Charts for tracking

- `LineChart data x series|y`: change over time, up to 4 series. `x` is a field of ISO dates, epoch ms, numbers or labels.
- `BarChart data x series|y`: amounts per day or category, up to 3 series, stacked. Values start at zero.
- `Sparkline values label`: a small trend inside a `Metric`.
- Every chart needs `label` (what it shows, for screen readers) and should get `empty` (how it fills).
- Series are greys and dashes, never hues. Give a series a `tone` (`running`, `waiting`, `failed`, `idle`) only when it
  means that state (failed runs in red). More series than that: make several charts.
- Hover or arrow keys show values; don't print a number on every point.

## Worked example: an SEO tool

SEO studio (`packages/suite/examples/seo`) has the collections `topics`, `posts`, `backlinks` and `rankings`, and
the workflows `write-post` (inputs `slug`, `title`), `outreach` (`url`), `find-pages`, `track-rankings` (`day`),
`check-views` and `grow`. Its dashboard opens on Home, then Topics, Posts, Backlinks, Rankings and Performance, with
Activity (a new task, the runs) at the sidebar's foot.

The home: four figures from the collections and the runs, the studio's verbs, and the topic ideas to write next.

```tsx
// pages/Home.tsx
import { formatCount, formatUsd, Metric, Metrics, Page, plural, RecordTable, Section, StatusDot, TaskButton, useApprovals, useCollection, useRuns, WorkflowButton } from '@dashagent/dashboard';

const count = (total: number | undefined) => (total === undefined ? '–' : formatCount(total));

export function Home() {
  const posts = useCollection('posts', { limit: 1 }).total;
  const published = useCollection('posts', { where: { status: 'published' }, limit: 1 }).total;
  const waiting = useApprovals().data?.length ?? 0;
  // Cost per post: what the finished Write post runs cost, on average.
  const costs = (useRuns({ limit: 200 }).data ?? [])
    .filter((run) => run.workflow === 'write-post' && run.status === 'completed')
    .flatMap((run) => (run.usage.costUsd === null ? [] : [run.usage.costUsd]));
  return (
    <Page title="Home" description="Where the blog stands, and what to write next.">
      <Metrics>
        <Metric label="Published posts" value={count(published)} hint={posts ? `Of ${plural(posts, 'post', 'posts')}` : 'No posts yet'} />
        <Metric label="In progress" value={count(posts === undefined || published === undefined ? undefined : posts - published)} hint="Not published yet" />
        <Metric
          label="Cost per post"
          value={costs.length > 0 ? formatUsd(costs.reduce((sum, cost) => sum + cost, 0) / costs.length) : '–'}
          hint={costs.length > 0 ? `Across ${plural(costs.length, 'post', 'posts')} written` : 'Once a post is written'}
        />
        <Metric
          label="Waiting for you"
          value={<span className="inline-flex items-center gap-2">{formatCount(waiting)}{waiting > 0 && <StatusDot tone="waiting" />}</span>}
          hint={waiting > 0 ? 'Posts to publish, pitches to send' : 'Nothing to decide'}
        />
      </Metrics>
      <Section title="Quick actions">
        <div className="flex flex-wrap items-start gap-2">
          <TaskButton title="Find new topics" prompt="Find three new topics about cafés that aren't in the topics collection yet, and add them with status idea." agents={['topic-finder']} tier="fast" variant="primary">
            Find topics
          </TaskButton>
          <WorkflowButton workflow="find-pages">Find pages</WorkflowButton>
          <WorkflowButton workflow="track-rankings">Check rankings</WorkflowButton>
          <WorkflowButton workflow="check-views">Check views</WorkflowButton>
          <WorkflowButton workflow="grow">Grow traffic</WorkflowButton>
        </div>
      </Section>
      <Section title="Next to write" description="Topic ideas, newest first.">
        <RecordTable
          collection="topics"
          where={{ status: 'idea' }}
          fields={['title', 'keyword', 'volume']}
          pageSize={5}
          details="sheet"
          rowActions={(row) => (
            <WorkflowButton workflow="write-post" collection="topics" record={row} size="sm">
              Write post
            </WorkflowButton>
          )}
          empty="No topic ideas yet. Find topics adds a few to start with."
        />
      </Section>
    </Page>
  );
}
```

A list page, with the connected step: the field's rows, searched and filtered, a details sheet, and a verb on each row.
The topic finder fills `topics`, and each topic's Write post starts `write-post` with the topic's `slug` and `title`,
which are that workflow's inputs.

```tsx
// pages/Topics.tsx
import { Page, RecordTable, TaskButton, WorkflowButton } from '@dashagent/dashboard';
import { Status } from '../components/Status';

export function Topics() {
  return (
    <Page
      title="Topics"
      description="What people search for that the blog could answer. Write a post for one, and it’s published once you approve it."
      actions={
        <TaskButton title="Find new topics" prompt="Find three new topics about cafés that aren't in the topics collection yet, and add them with status idea." agents={['topic-finder']} tier="fast" variant="primary">
          Find topics
        </TaskButton>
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
            // The row's slug and title fill the workflow's inputs, and the run is linked to the row.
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
```

`Status` (in `components/`) shows a status field in sentence case, with a `StatusDot` only where the value is a
state: `published` and `live` finished well (`running`), `lost` failed. Every other value stays grey text.

An approval as a domain decision, on the page where it belongs, and the files themselves:

```tsx
// components/Waiting.tsx: the gates of some kinds, as decision cards ("Ready to publish" on Posts).
import { GateCard, Section, useApprovals, type GateKind } from '@dashagent/dashboard';

export function Waiting({ kinds, title }: { kinds: GateKind[]; title: string }) {
  const gates = (useApprovals().data ?? []).flatMap((approval) => (approval.type === 'gate' && kinds.includes(approval.gate.spec.kind) ? [approval] : []));
  if (gates.length === 0) return null;
  return (
    <Section title={title} count={gates.length}>
      <div className="flex flex-col gap-3">
        {gates.map((approval) => <GateCard key={approval.key} run={approval.run} gate={approval.gate} stepTitle={approval.stepTitle} />)}
      </div>
    </Section>
  );
}

// pages/Posts.tsx
<Page title="Posts" description="Every post from draft to published, with how many people read it." actions={<WorkflowButton workflow="write-post" variant="primary">Write post</WorkflowButton>}>
  <Waiting kinds={['publish']} title="Ready to publish" />
  <RecordTable collection="posts" fields={['title', 'status', 'views', 'url']} search={{ fields: ['title', 'slug', 'url'] }} filters={[{ field: 'status' }]} details="sheet" empty="No posts yet. Write post turns a topic into a draft." />
  <Section title="Files" description="The posts as the writer and editor left them, in posts/.">
    <Documents glob="posts/**" empty="Each post’s Markdown file lands here once the writer drafts it." />
  </Section>
</Page>
```

A list that opens a chart in a sheet (Rankings): each keyword's rank now and since the first check, from the
collection and its history; a keyword opens with its rank over the days. The sheet keeps its keyword in state of its
own, so it doesn't empty while it slides out.

```tsx
const history = useRecordHistory('rankings');
const current = useCollection('rankings', { limit: 1000 });
const [open, setOpen] = useState(false);
const [shownId, setShownId] = useState<string | null>(null);
const points = seriesFromHistory(history.data ?? [], 'rank');
const shown = current.data?.find((row) => row.id === shownId);

<Table<RecordRow>
  rows={current.data}
  loading={!current.data}
  rowKey={(row) => row.id}
  selectedKey={open ? shownId : null}
  onRowClick={(row) => {
    setShownId(row.id);
    setOpen(true);
  }}
  columns={[
    { key: 'keyword', title: 'Keyword', render: (row) => String(row.fields.keyword ?? row.id) },
    { key: 'rank', title: 'Rank', numeric: true, value: (row) => Number(row.fields.rank ?? 0), render: (row) => String(row.fields.rank ?? '–') },
  ]}
/>
<Sheet open={open && shown !== undefined} onOpenChange={setOpen} title={String(shown?.fields.keyword ?? '')}>
  {shown && <LineChart data={points.filter((point) => point.id === shown.id)} x="day" series={[{ key: 'value', label: 'Rank' }]} label={`Rank of ${String(shown.fields.keyword)} by day`} />}
</Sheet>
```

The rest of the studio follows the same pattern: Backlinks is Topics' shape with Find pages (the `find-pages`
workflow) on top and Pitch (`outreach`) on each found row, with "Pitches to send" for the send gate; Performance has
the figures (views, published posts, live backlinks, average rank), a views chart per post and a schedule for
`check-views`; Activity, in the secondary group, holds `NewTask`, `Approvals` and `History`, whose run opens in a
`Sheet` with `RunFacts`, `Feedback` and `MessageThread`.

## Worked example: a contract-review tool

A skills-only plugin (here, a legal one: skills such as `review-contract` and `triage-nda`, and one agent, `legal`)
tracks nothing until Create gives it the data its field needs. Create adds a collection to `suite.yaml`, with a
workflow that fills it and one that each of its rows starts:

```yaml
collections:
  contracts:
    title: Contracts
    key: file
    fields:
      file: { type: text, title: File, required: true }        # contracts/<name>.md, the contract as received
      counterparty: { type: text, title: Counterparty }
      kind: { type: choice, title: Type, options: [nda, msa, order form, other], default: other }
      status: { type: choice, title: Status, options: [received, in review, redlined, signed, declined], default: received }
      risk: { type: choice, title: Risk, options: [low, medium, high] }
workflows:
  triage:
    title: Triage contracts
    description: Adds each new file in contracts/ to the contracts collection, with its counterparty, type and status received.
    instructions: Have legal add each new file in contracts/ to the contracts collection, with its counterparty, type and status received.
    agents: [legal]
  review-contract:
    title: Review contract
    description: Reviews a contract against the playbook, writes redlines/<name>.md and sets the contract's status and risk.
    inputs:
      file: { type: text, title: Contract, description: "The contract's file, under contracts/.", required: true }
    instructions: Have legal review the contract against the playbook, write redlines/<name>.md and set the contract's status and risk.
    agents: [legal]
```

Then a desk (its home), Contracts, Playbook and Redlines are its pages. Triage fills `contracts`, and each received
contract has Review: the row's `file` fills `review-contract`'s input, the connected step.

```tsx
// pages/Home.tsx: the desk: what came in, what's risky, what a review costs and what waits; then the verbs.
import { formatCount, formatUsd, Metric, Metrics, Page, plural, Section, StatusDot, useApprovals, useCollection, useRuns, WorkflowButton } from '@dashagent/dashboard';

const count = (total: number | undefined) => (total === undefined ? '–' : formatCount(total));

export function Home() {
  const received = useCollection('contracts', { where: { status: 'received' }, limit: 1 }).total;
  const inReview = useCollection('contracts', { where: { status: 'in review' }, limit: 1 }).total;
  const highRisk = useCollection('contracts', { where: { risk: 'high' }, limit: 1 }).total;
  const waiting = useApprovals().data?.length ?? 0;
  const costs = (useRuns({ limit: 200 }).data ?? [])
    .filter((run) => run.workflow === 'review-contract' && run.status === 'completed')
    .flatMap((run) => (run.usage.costUsd === null ? [] : [run.usage.costUsd]));
  return (
    <Page title="Desk" description="What came in, what's risky, and what waits for you.">
      <Metrics>
        <Metric label="To review" value={count(received)} hint={inReview ? `${formatCount(inReview)} in review now` : 'Received, not reviewed yet'} />
        <Metric label="High risk" value={count(highRisk)} hint="Against the playbook" />
        <Metric
          label="Cost per review"
          value={costs.length > 0 ? formatUsd(costs.reduce((sum, cost) => sum + cost, 0) / costs.length) : '–'}
          hint={costs.length > 0 ? `Across ${plural(costs.length, 'review', 'reviews')}` : 'Once a contract is reviewed'}
        />
        <Metric
          label="Waiting for you"
          value={<span className="inline-flex items-center gap-2">{formatCount(waiting)}{waiting > 0 && <StatusDot tone="waiting" />}</span>}
          hint={waiting > 0 ? 'Approvals and questions' : 'Nothing to decide'}
        />
      </Metrics>
      <Section title="Quick actions">
        <div className="flex flex-wrap items-start gap-2">
          <WorkflowButton workflow="triage" variant="primary">
            Triage contracts
          </WorkflowButton>
          <WorkflowButton workflow="review-contract">Review contract</WorkflowButton>
        </div>
      </Section>
    </Page>
  );
}

// pages/Contracts.tsx
import { Documents, Page, RecordTable, Section, WorkflowButton } from '@dashagent/dashboard';

export function Contracts() {
  return (
    <Page title="Contracts" description="Every contract from received to signed, with its risk against the playbook.">
      <RecordTable
        collection="contracts"
        fields={['counterparty', 'kind', 'status', 'risk']}
        search={{ fields: ['counterparty', 'file'], placeholder: 'Search contracts or counterparties' }}
        filters={[{ field: 'status' }, { field: 'risk' }]}
        details="sheet"
        rowActions={(row) =>
          row.fields.status === 'received' ? (
            <WorkflowButton workflow="review-contract" collection="contracts" record={row} size="sm">
              Review
            </WorkflowButton>
          ) : null
        }
        empty="No contracts yet. Add one to contracts/ and it shows here once it's tracked."
      />
      <Section title="Files">
        <Documents glob="contracts/**" empty="Contracts you add to the contracts folder show here." />
      </Section>
    </Page>
  );
}

// pages/Playbook.tsx: the positions the review checks against, read in place.
import { EmptyState, Markdown, Notice, openFile, Page, Skeleton, Button, BookIcon, useFile } from '@dashagent/dashboard';

export function Playbook() {
  const playbook = useFile('playbook.md');
  return (
    <Page title="Playbook" description="Your standard positions. Every review checks contracts against them." actions={<Button onClick={() => void openFile({ path: 'playbook.md' })}>Open to edit</Button>}>
      {playbook.error ? (
        <EmptyState icon={BookIcon} title="No playbook yet">Write your positions in playbook.md, and reviews follow them.</EmptyState>
      ) : playbook.data === undefined ? (
        <Skeleton className="h-64 w-full" />
      ) : playbook.data.trim() ? (
        <div className="max-w-[640px]"><Markdown>{playbook.data}</Markdown></div>
      ) : (
        <Notice>playbook.md is empty. Write your positions there.</Notice>
      )}
    </Page>
  );
}

// pages/Redlines.tsx: each redline opens as a word diff against the contract it marks up.
import { Documents, Markdown, Notice, Page, Skeleton, TextDiff, useFile, type DashboardFile } from '@dashagent/dashboard';

function Redline({ file }: { file: DashboardFile }) {
  const after = useFile(file.path);
  const before = useFile(file.path.replace(/^redlines\//, 'contracts/'));
  if (after.error) return <Notice tone="failed">Couldn't read {file.path}: {after.error}</Notice>;
  if (after.data === undefined || (before.data === undefined && !before.error)) return <Skeleton className="h-48 w-full" />;
  // Without the original contract there's nothing to compare: the redline reads as it is.
  if (before.data === undefined) return <Markdown>{after.data}</Markdown>;
  return <TextDiff before={before.data} after={after.data} label="Contract → redline" />;
}

export function Redlines() {
  return (
    <Page title="Redlines" description="What the review would change in each contract, against the playbook.">
      <Documents glob="redlines/**" render={(file) => <Redline file={file} />} empty="Review contract writes a redline here for each contract it reviews." />
    </Page>
  );
}
```

`render` replaces the whole preview, so `Redline` handles its own states: an error, loading, and no original contract
(`before.error`: the redline reads as Markdown). A signature request (`signature-request`, which sends) is a `send` gate: show it on Contracts as "Ready
to send for signature" with the SEO `Waiting` component, never with `decide`.

## Record collections

Data the suite tracks (backlinks with a status, topics, posts, rankings, contracts) is a **collection**, declared
in `suite.yaml`. Steps, scripts, subagents (their `records_*` tools), the chat and the dashboard all change the same
rows, and every change is kept: who made it, in which run, from what to what.

```yaml
collections:
  backlinks:
    title: Backlinks
    key: url                      # the field whose value names a row; without it the app makes ids
    fields:
      url: { type: text, required: true }
      status: { type: choice, options: [found, pitched, replied, live, lost], default: found }
      rating: { type: number }
```

- Field types are the input types: `text`, `longText`, `number`, `toggle`, `choice`. Writes are checked against them.
- **Create may declare collections** when the field needs tracked data the suite doesn't have yet (contracts with
  a status), as in the contract-review example, and a workflow or a task that fills them. `suite.yaml` must still
  load: the check reports a problem with its file and line.
- **Read** with `useCollection('backlinks')` (`data` is the rows: `row.fields.url`), one row's or one field's changes
  with `useRecordHistory('backlinks', { id })`. **Write** with `upsertRecord` and `deleteRecord`. Show them with
  `RecordTable`.
- **A chart over time** comes from the history: `seriesFromHistory(history, 'rank')` gives one point per change of each
  row, carrying the row's fields as they stood after it (`id`, `at`, `value` = the field's number, and every field):
  ```tsx
  const history = useRecordHistory('rankings');
  const points = seriesFromHistory(history.data ?? [], 'rank');
  <LineChart data={points.filter((point) => point.id === keyword)} x="day" series={[{ key: 'value', label: 'Rank' }]} label={`Rank of ${keyword}`} />
  ```
  Fetch the history once and group by `point.id`: a hook per row in a loop breaks React's rules.
- A row's count of a status without reading every row: `useCollection('backlinks', { where: { status: 'live' }, limit: 1 }).total`.
- An old `data/<collection>.json` (a JSON array of objects with a string `id`) is the collection's first snapshot.
- **Plain data files** still work for data that isn't declared as a collection: `useJsonFile` and `writeJsonFile`
  (`data/<name>.json`, an array with `id` and `updatedAt`), read whole and written whole. Prefer a collection.

### Scripts' records files

A script (a workflow's script step, `runScript`, or one an agent runs) reads and changes records through two files
named by environment variables:

- `DASHAGENT_RECORDS_IN` is a JSON file with the current rows of each collection:
  `{ "keywords": [ { "id": "seo-tools", "term": "seo tools", "rank": 4 } ] }`
- `DASHAGENT_RECORDS_OUT` is a JSONL file the script appends its changes to, one JSON object per line:
  ```
  {"collection": "keywords", "op": "upsert", "id": "seo-tools", "fields": {"rank": 3}}
  {"collection": "keywords", "op": "delete", "id": "old-term"}
  ```
  An upsert merges `fields` into the row, creating it when it's new; `null` clears a field. Its `id` is optional: a
  keyed collection takes it from the key field, and otherwise the app makes one. A delete needs its `id`. Lines that
  can't be used are skipped and reported with their line number.

## Workflows, tasks and subagents

A suite is a library (subagents in `agents/`, scripts, collections) with saved recipes over it, the **workflows** in
`suite.yaml`. The top-level `steps` (or `AGENTS.md`) are the workflow `default`, titled after the suite.

- A **steps** workflow runs its steps in order; a step is `{ agent }` or `{ script, args }` (`{{inputs.url}}` in an
  argument is the run's input). A **free** workflow has `instructions` and the `agents` it may use, and an orchestrator
  agent runs it.
- Run one with `WorkflowButton` (or `startRun({ workflow, inputs })`), named with the field's verb. From a data row,
  pass the row: its fields fill the inputs with the same ids, and the row's history shows the run (Connected
  workflows, above).
- An **ad-hoc task** (`NewTask`, `TaskButton agents`, `runTask({ agents })`) is an instruction plus the subagents it may
  use, from any workflow. The orchestrator hands them work by message (`MessageThread` shows the messages) and stops at
  the turn limit. Without subagents, the agent works alone.
- Every workflow run and task is a run: the app's chat shows each as a card, and `History` lists who started it, its
  subagents, messages, cost and approvals.

## Schedules

A workflow can run on a timetable, from the tray, with the window closed. **Only the user switches a schedule on.** A
dashboard proposes one; the app asks the user at once (a popup, or a notification when the window is hidden), and it
runs only after they accept. A dashboard can never switch one on, change one or skip its approvals.

- `proposeSchedule({ title: 'Check views every day', target: { workflow: 'check-views' }, cron: '0 9 * * *' })`, or
  the kit's `ProposeScheduleButton`. `cron` has five fields: minute, hour, day of month, month, day of week
  (`0 9 * * 1-5` is weekdays at 09:00). The inputs are checked like a run's. Times are the user's time zone.
- A proposed schedule's runs count as started by the dashboard: their gates wait for the user, and they get no
  reserved key. So schedule what needs no gate (a script that reads stats) or let its gate wait in the app.
- `pauseSchedule` switches any of the suite's schedules off; `removeSchedule` removes only the ones the dashboard
  proposed.
- Read them with `useSchedules()` (or show `Schedules`). Propose once: check for one on the same workflow first, so a
  second click doesn't stack proposals.

## Outcomes: measured and recorded

How the suite's work turned out is tracked two ways, and a dashboard shows both over time.

- **Measured** (a post's views, a video's plays, a keyword's rank): a **field on the item's collection row**, kept
  fresh by a collecting workflow (a script, or an agent) that runs on a schedule. Each run writes the current number;
  the row's history keeps every one, so `useRecordHistory` charts it. Nothing else is needed in `suite.yaml`:
  ```yaml
  collections:
    posts: { key: slug, fields: { slug: { type: text, required: true }, views: { type: number, title: Views } } }
  scripts:
    check-views: { run: scripts/check-views.mjs, title: Check views }   # reads the stats, writes views through DASHAGENT_RECORDS_OUT
  workflows:
    check-views: { title: Check views, steps: [ { script: check-views } ] }
  ```
  Then offer a "Check every day" `ProposeScheduleButton` beside Check views.
- **Recorded** (a reply, a signed contract, anything only the user knows): `outcomes:` fields on a run, with the input
  field types. The user records them in the kit's `Feedback` (its Outcome form), in the app or the chat; a dashboard
  with `recordOutcome`.
  ```yaml
  outcomes:
    replied: { type: toggle, title: Got a reply }
  ```
  They're kept in the reserved collection `outcomes`: one row per run (the row id is the run id) with the fields, plus
  `_workflow` (the run's workflow) and `_record` (its data row, as `collection/id`). Read them across runs with
  `useCollection('outcomes')` and `useRecordHistory('outcomes')`; write them only with `recordOutcome` (a direct
  `upsertRecord` on `outcomes` is refused). It's data, not a page of its own: chart it where the field reads it
  ("Replies by pitch" on Backlinks).

```tsx
// Replies per workflow, from the recorded outcomes: a bar chart on the page where the pitches are.
const outcomes = useCollection('outcomes', { limit: 1000 });
const workflows = useSuite().data?.workflows ?? [];
const replies = workflows
  .map((workflow) => {
    const rows = (outcomes.data ?? []).filter((row) => row.fields._workflow === workflow.id);
    return { workflow: workflow.title, yes: rows.filter((row) => row.fields.replied === true).length, no: rows.filter((row) => row.fields.replied === false).length };
  })
  .filter((item) => item.yes + item.no > 0);
<BarChart data={replies} x="workflow" series={[{ key: 'yes', label: 'Got a reply' }, { key: 'no', label: 'No reply' }]} label="Replies by workflow" empty="Record a reply on a pitch to see it here." />
```

## Gates and approvals

- Gates follow subagents and scripts wherever they run: a publish gate on the `publish` script holds in every workflow,
  task or `runScript` that reaches it.
- **A dashboard can't approve a money, publish, send or delete gate.** `decide` refuses it ("Approve this in the app's
  approval sheet."), and so does a chat turn started by `ask`. Use `showApproval({ runId, stepId })` (or the kit's
  `GateCard` and `Approvals`, which do): the app opens its own sheet and the user's click decides. `approval` gates
  can still be decided with `decide`.
- Show a gate as the field's decision, on its page: the gate's `label` and price say what it does and costs ("Publish
  the post · $0.10 per post"), and the page's sidebar entry carries the waiting dot while it waits.
- Reserved keys and MCP servers (`keys:` and `mcp:` on a gated script or subagent) reach only their owner after its gate.
  A dashboard, a task it starts and any other script never get them.

## Scripts and agent tasks

- **Scripts** (`runScript`, `ScriptButton`) run a file under `scripts/` or `bin/` by its extension (`.py` python, `.js`
  and `.mjs` node, `.ps1` PowerShell, `.sh` bash, `.cmd` and `.bat` cmd). The working folder is the suite folder,
  the suite's keys are environment variables by name, arguments are passed as they are (no shell), and **the last
  line printed is the run's summary**. Have scripts write their results to a collection through
  `DASHAGENT_RECORDS_OUT` (above), so the dashboard's tables and charts update and every change is kept. A script never
  gets a reserved key (one a gated script or subagent reserves) unless it is that gated owner, and outside Auto the app
  shows a card before a script runs (the run waits for it).
- **Agent tasks** (`runTask`, `TaskButton`) give a one-off job to the suite's agent. Say exactly what to do and which
  rows or files to write ("add 5 topics to the topics collection with status idea", "write posts/<slug>.md"). Use `tier: 'fast'` for
  small jobs. Tasks and scripts are runs: the chat shows them with their cost, and they can be undone.
- Prefer a script for anything mechanical (checking links, fetching an API, counting) and a task for judgement
  (finding topics, writing, reviewing).

## Network

- Plain `fetch()` works only for APIs open to any origin (CORS `*`). The frame's origin is `null`, so most APIs refuse it.
- `netFetch` makes the request from the app instead: no CORS. To use a key the suite declares (`useSuite().data.keys`),
  name it in `keyHeaders`; the key's value never reaches the dashboard:
  ```ts
  const res = await netFetch({ url: 'https://api.example.com/v1/backlinks', keyHeaders: [{ header: 'Authorization', key: 'SEO_API_KEY', format: 'Bearer {key}' }] });
  const body = JSON.parse(res.body);
  ```
- A key header only goes to hosts the key's suite declares under `domains:` in `suite.yaml`; any other host is
  refused. Private and loopback addresses (`localhost`, `192.168.…`) are refused too, unless declared there.
- A domain added to `domains:` since the user last confirmed the suite's safety settings (by a dashboard, an agent or
  an editor) can be fetched, but gets no key headers until the user confirms it in the app ("isn't confirmed yet").
- A reserved key (one a gated script or subagent reserves) is never sent: "<KEY> is reserved for …; it never reaches a
  dashboard".
- Never put key values in code or data files.

## Suggested updates

When the app suggests a change to a dashboard, an agent drafts it and the frame runs the draft while the user decides
(Accept, Discard or Adjust in chat, in a bar the app draws under the frame). While you draft one, wrap each new or
changed block in `<Suggested>`, on lines of its own:

```tsx
<Suggested note="Views per post">
  <Section title="Views over time">…</Section>
</Suggested>
```

While the frame runs the draft, `Suggested` marks the part (a dashed outline, a "Suggested" label and the waiting
dot); otherwise it renders its children as they are, and Accept strips the wrappers. Don't wrap a whole page, and
don't put a hook call in the wrapper's lines. `useDraft()` says whether this frame is a draft; a dashboard can't list,
accept or discard suggestions.

## Style (from DESIGN.md)

- **Near-monochrome.** Black, white and greys carry everything. Colour appears only for a state: `running` green
  (working, or finished well), `waiting` amber (needs the user), `failed` red, `idle` grey. Put it on a `StatusDot` or
  icon, never on a whole card, heading or button (one red thing, not a red region). No colour of the field's own.
- **Never:** purple, violet or indigo; gradients of any kind; glows; glassy blur; emoji or Unicode symbols as icons;
  coloured bars down one side of a box; small uppercase labels above headings; numbered sections.
- **Type:** `text-title` (page title), `text-title-sm` (sections), `text-body` (14px default), `text-label`,
  `text-caption` (metadata), `text-mono` (code, paths, logs only). Hierarchy by size and weight, not colour. Numbers
  that line up get `tabular-nums`. Sentence case everywhere; buttons name their action ("Check backlinks", not "OK").
- **Shape:** 1px borders (`border border-border`), small radii (`rounded-sm` controls, `rounded-md` panels), no shadows
  except floating layers (a `Sheet` has its own). Spacing on a 4px grid: related things 4–8px apart, groups 16–24px,
  sections 32px.
- **Motion:** state changes only, 120–240ms ease-out, transform and opacity. The kit already animates (sheets, pages,
  rows); add little.
- **Empty states** say what belongs there and offer the action that fills it.
- **Styling:** the kit, the classes in the kit's set below, and inline `style` with the token variables
  (`var(--fg-secondary)`, `var(--border)`, `var(--status-failed)`…). The CSS is compiled ahead of time, so any other
  class has no effect, and the build warns about it. Never build class names from strings (`gap-${n}`).
  - layout: `flex inline-flex grid block hidden flex-row flex-col flex-wrap flex-1 shrink-0 items-* justify-*
    grid-cols-{1-6,12} col-span-*` (with `sm: md: lg: xl:`), `gap-* p-* px-* py-* m-* mt-* mb-* space-y-*`
    (0, 0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16), `mx-auto ml-auto`
  - size: `w-full h-full w-fit min-w-0 max-w-{xs…5xl,full} max-w-[640px] size-{3…16} aspect-square aspect-video`,
    `w-`/`h-` in {4…64} steps
  - text: `text-{display,title,title-sm,body,label,caption,mono} font-{normal,medium,semibold,mono} text-{left,center,right}
    truncate line-clamp-{1,2,3,4,6} whitespace-nowrap whitespace-pre-wrap wrap-anywhere text-balance tabular-nums underline`
  - colour: `text-{fg,fg-secondary,fg-tertiary,fg-disabled}`, `bg-{bg,bg-subtle,bg-muted,bg-emphasis}`,
    `border border-{t,b,l,r,x,y} border-{border,border-strong} divide-y divide-border`, status:
    `text-status-* bg-status-*` and `bg-status-*-subtle` (a state's row tint only)
  - other: `rounded-{xs,sm,md,lg}`, `relative absolute sticky top-0 inset-0 z-10`, `overflow-{auto,hidden,x-auto,y-auto}`,
    `object-{cover,contain}`, `select-text sr-only cursor-pointer`, `opacity-{0,50,100}`, `transition-{colors,opacity,transform}
    duration-{120,180,240} ease-out`

## The frame's limits

The frame has no origin of its own and a strict content policy:
- No `localStorage`, `sessionStorage`, cookies or IndexedDB (they throw). Keep state in React, and anything that must
  last in a file under `data/` with `writeFile` or `writeJsonFile`.
- No workers, WebAssembly, `eval` or `new Function`. Heavy work belongs in a script or an agent task, not in the page.
- Only your compiled `dashboard/` code runs: no `<script>` tags, no code from the network, no embedded frames.
- PDFs and other documents show as file rows with Open (they open in the system's viewer); they can't be embedded.
- Don't change `location` or navigate; links to `https://` open in the user's browser (`<a href target="_blank">`).
- No camera, microphone, notifications or other permission prompts.
- Keyboard: R runs (from `RunButton`); Escape and Ctrl+1–3 belong to the app (Escape closes a `Sheet` first). If a page
  needs Ctrl+Enter itself (a form), call `event.preventDefault()` in its handler.

## Tailoring: the field's own product

The template fits every suite and is nobody's product. What makes a dashboard this suite's own is **pages for
its field**, built from its collections, workflows, outputs and skills:

- **A home** first: the field's 3 to 5 figures and its main verbs as quick actions (The home, above).
- **A collection** the field tracks: its own page, named for it, with a `RecordTable` (search, the filters that
  matter, a details sheet), `render` cells that carry state (a `StatusDot` for `live` or `lost`), the verb made for a
  row on each row, and a chart where a number moves.
- **Documents** the steps write (posts, contracts, reports, redlines): a page or section with `Documents`, and `render`
  for the field's own preview (a `TextDiff` for a redline).
- **A workflow** people start often: a button with the field's verb where its data is (a row action, a page action).
- **A workflow a row can start** (the row's fields fill its required inputs, or `inputs` maps them): that verb on each
  row, so one workflow's results start the next (Connected workflows, above).
- **A list a step produces** that another workflow could take: a collection for it, the step's agent told to fill it,
  and the row's action.
- **Data the field needs but the suite lacks:** a collection in `suite.yaml` and a way to fill it.
- **The agents' side**, if anything needs it: an Activity page in the `secondary` group with `NewTask` and `History`.

## Before you finish

- The pages are the field's own (its collections, documents and verbs), not the template's shell or generic workflow
  tabs.
- The first page is the field's home: a few real figures, and its main verbs with at most one primary.
- Where one workflow's rows can start another, each row has that verb.
- Every page handles loading, error and empty, with real wording.
- Nothing names a step id, a step title or an input id; nothing assumes a fixed number of steps, and lists of steps
  skip the ones turned off (`step.enabled === false`).
- Long names, many rows and huge numbers still fit: `min-w-0` on flex children, `truncate` or `line-clamp-*` with a
  `title`, `wrap-anywhere` for paths and URLs, formatted numbers.
- One primary button per page; destructive actions confirm in an `AlertDialog`.
- Nothing calls `decide` for a money, publish, send or delete gate: `GateCard`, `Approvals` or `showApproval` does it.
- `suite.yaml` still loads if you changed it, and its gates, keys and domains are as strict as before.
- Only `react`, `@dashagent/dashboard` and relative imports.
