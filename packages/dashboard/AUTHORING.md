# Writing a pipeline dashboard

A dashboard is the pipeline's own app: pages that run its workflows, hand tasks to its subagents, run its scripts and
track what they produce in its record collections. You write it in React (TSX) in the pipeline's `dashboard/` folder. The app compiles it and shows it
in a sandboxed frame that talks to the app only through `@dashagent/dashboard`.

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
  time from `usePipeline()`. Workflow ids and collection names may be written in a page (they're the pipeline's own
  names, from `pipeline.yaml`): the kit's blocks show a notice, not a crash, when one is missing.

## The page pattern

```tsx
// App.tsx
import { Pages, StatusDot, useApprovals } from '@dashagent/dashboard';
import { Overview } from './pages/Overview';
import { Rankings } from './pages/Rankings';

export default function App() {
  const waiting = (useApprovals().data?.length ?? 0) > 0;
  return (
    <Pages
      pages={[
        { id: 'overview', title: 'Overview', content: <Overview />, badge: waiting ? <StatusDot tone="waiting" /> : undefined },
        { id: 'rankings', title: 'Rankings', content: <Rankings /> },
      ]}
    />
  );
}
```

```tsx
// pages/Rankings.tsx: pipeline.yaml has the collection `rankings` (key `keyword`; fields rank, day) and the workflow
// `track-rankings` (a script step that records each keyword's rank for a day).
import { LineChart, Page, Section, seriesFromHistory, useRecordHistory, WorkflowButton } from '@dashagent/dashboard';

export function Rankings() {
  const history = useRecordHistory('rankings');
  const points = seriesFromHistory(history.data ?? [], 'rank');
  const keywords = [...new Set(points.map((point) => point.id))];
  return (
    <Page title="Rankings" description="Where each keyword ranks, day by day. Lower is better." actions={<WorkflowButton workflow="track-rankings" variant="primary">Check rankings</WorkflowButton>}>
      {keywords.map((keyword) => (
        <Section key={keyword} title={keyword}>
          <LineChart data={points.filter((point) => point.id === keyword)} x="day" series={[{ key: 'value', label: 'Rank' }]} label={`Rank of ${keyword} by day`} empty="Check rankings to start tracking." />
        </Section>
      ))}
    </Page>
  );
}
```

- `Pages` switches pages in place (`layout="sidebar"` for a left list once there are more than five). `usePages().go(id)`
  shows another page, for "See all" links. Pages never change the frame's address.
- Each page is one `<Page title description actions>`: at most one primary action, in `actions`. Group content in
  `<Section title>`; `card` draws a bordered panel (cards never nest: no card inside a card).
- Keep the template's pages (Overview, Outputs, Data, History, Parameters) unless asked; add pages for this pipeline's
  job (see "Tailoring" below).

## Data hooks

Every data hook returns `{ data, error, loading, refresh }`. `data` is `undefined` until loaded and stays while it
refetches; the app pushes changes, so data stays current without polling. `error` is a **string** (the reason) or
`null`, never an `Error`: show it as `{error}`, not `error.message`. Handle all three states: a `Skeleton` (or the
block's own) while loading, a `Notice tone="failed"` on error, and a useful empty state.

| Hook | Data |
|---|---|
| `usePipeline()` | `name`, `description`, `steps` (`id`, `title`, `gate`, `outputs`), `inputs`, `parameters`, `keys` (names only), `scripts`, `needsSetup`, `state`, and always (empty when none): `workflows` (`id`, `title`, `description`, `kind`: `steps` or `free`, `inputs`, `steps`, `agents`), `agents` (`name`, `description`: the subagents a task may use) and `collections` (`name`, `title`, `key`, `fields`, `count`) |
| `useCollection(name, { where?, limit?, cursor? })` | `data` is the rows, **an array of `RecordRow`** (`row.id`, `row.fields.status`, `row.updatedAt`, `row.by`), newest change first; `total` and `next` (the next page's cursor) sit beside it. `limit` is 100 by default, at most 1,000. Live |
| `useRecordHistory(name, { id?, field? })` | `RecordHistoryEntry[]`, oldest first: `at`, `id`, `op` (`create`, `update`, `delete`), `changes` (`field`, `from`, `to`), `by` (`kind`, `runId`, `stepId`). Live |
| `useRuns({ limit? })` | `RunInfo[]`, newest first, live. Includes agent tasks and scripts: `run.kind` is `pipeline`, `task` or `script` |
| `useRun(runId)` | One run, live, plus `activity` (each running step's current tool line) and `lead` (a coordinator's own line) |
| `useApprovals()` | `Approval[]`: pending gates and steps' permission and question requests across runs |
| `useEstimate()` | `StepEstimate[]`: the next run's expected cost per step, and declared prices |
| `useFiles(glob?)` | `DashboardFile[]` (`path`, `size`, `modifiedAt`) in the pipeline folder, e.g. `useFiles('out/**')` |
| `useFile(path)` | `data` **is the text itself, a string** (UTF-8, up to 5 MB), and `truncated` sits beside it: `const { data: text, truncated } = useFile('out/report.md')`, then `text?.trim()`. (`readFile` is the one that returns `{ text, truncated, size }`.) |
| `useJsonFile<T>(path)` | The file parsed as JSON (plain data files; prefer collections) |
| `useParameters()` | `{ fields, values }` |
| `useChanges()` | `PipelineChange[]`: the app's edits (Create, dashboard changes, parameter saves) |
| `useChat()` | `{ busy, items }`: the pipeline chat |
| `useJob()` | The running edit job (a parameter save), or `null` |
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
| `readFile({ path })` | `{ text, truncated, size }` |
| `writeFile({ path, text })`, `writeJsonFile({ path, data })` | Writes inside the pipeline folder (folders are created) |
| `deleteFile({ path })`, `openFile({ path })`, `revealFile({ path })` | Open uses the system's app; reveal shows it in its folder |
| `netFetch({ url, method?, headers?, body?, keyHeaders?, timeoutMs? })` | An HTTP request made by the app (below) |
| `saveParameters({ values })` | Saves parameter values; an agent then updates the instructions (watch `useJob()`) |
| `undoChange()` | Undoes the app's latest change to the pipeline |
| `ask({ text })` | Sends a message to the pipeline's chat agent; the reply shows in `useChat()` |

`fileUrl(path)` gives a URL for `<img>`, `<video>` and `<audio>` previews of a file in the folder.

```tsx
const [error, setError] = useState<string | null>(null);
<Button onClick={() => runTask({ title: 'Find topics', prompt: 'Find 5 topics and add them to the topics collection with status idea.', agents: ['topic-finder'] }).catch((e) => setError(e.message))}>
  Find topics
</Button>
{error && <Notice tone="failed">{error}</Notice>}
```

## The kit

**Blocks** (data included; drop them in):
- `RunButton`: Run (R) for the `default` workflow. Opens the inputs form with the estimate and declared prices. Runs may
  overlap, so a run that's going doesn't block another.
- `WorkflowButton workflow collection? record? inputs?`: runs one workflow. With a row (`collection` and `record`), the
  row's fields fill the inputs whose ids match and the run is linked to the row. It starts at once when every required
  input has a value, else asks for the rest. `size="sm"` in table rows.
- `Stages runId?`: a run's steps, live, with each step's tool line; before the first run, the pipeline's steps.
- `Approvals`: gate cards (price, expected usage, Approve and Reject) and permission and question cards. Renders nothing
  when nothing waits. A money, publish, send or delete gate's card has one button, Approve in the app, which opens the
  app's approval sheet (`showApproval`).
- `Outputs runId? limit?`: a run's files with previews (image, video, audio, Markdown, text), Open, Show in folder, Copy.
- `History onSelect? selectedId?`: every run, task and script with status, time, cost and feedback; Undo last run.
- `Feedback runId`, `Parameters`, `ChangeHistory`, `AgentBox` (ask the agent, see its latest answer).
- `TaskButton title prompt agents? maxTurns? tier?`, `ScriptButton path args?`: start a task or script and show its
  status beside the button.
- `RecordTable collection fields? render? rowActions? where? pageSize? empty?`: a collection as a table (a column per
  field, newest change first, in pages of 25). `render` replaces a field's cell (`{ status: (row) => … }`), `rowActions`
  adds buttons at the end of each row. Clicking a row opens its fields and history under the table. Don't put it in a
  `card` section (its details panel is a card). `RecordHistory collection id` is that history on its own.
- `NewTask agents? maxTurns?`: an instruction, the pipeline's subagents as checkboxes (`agents` ticked to start with), a
  turn limit and Start task (Ctrl+Enter); the task's messages show under it once it starts.
- `MessageThread runId`: a task's or free workflow's messages (from → to, when, folded when long). Live.
- `RunFacts runId`: what a run was and did: its workflow or task, who started it, the subagents and turns, its cost
  (a task's includes the orchestrator's) and the gated actions that ran. Put it beside `Stages` in a History page.

**Layout:** `Page`, `Section`, `Stack direction? gap?`, `Grid columns={1|2|3|4|'main-aside'|'aside-main'}`,
`Metrics` with `Metric label value hint? trend?`, `Table`, `Markdown basePath?`, `ErrorBoundary`.

**Primitives** (the app's own): `Button` (`variant="primary"` once per page, else secondary or `ghost`),
`LoadingButton loading`, `Input`, `Textarea`, `Field`, `Label`, `Select…`, `Switch`, `Segmented`, `Tabs…`,
`Tooltip…`, `Popover…`, `Dialog…`, `AlertDialog…` (confirm anything destructive), `DropdownMenu…`, `Badge`, `Kbd`,
`Notice tone?`, `EmptyState icon title action?`, `Skeleton`, `Spinner`, `Meter`, `StatusDot tone`, `StatusMark`.
Icons: `PlayIcon`, `StopIcon`, `CheckIcon`, `XIcon`, `FileIcon`, `FolderIcon`, `OpenIcon`, `CopyIcon`, `UndoIcon`,
`MessageIcon`, `TerminalIcon`, `ClockIcon`, `ChartIcon`, `TableIcon`, `InboxIcon`, `PenIcon`, `SlidersIcon` and more.
Formatters: `formatUsd`, `formatCount`, `formatNumber`, `formatDuration`, `formatAgo`, `formatBytes`, `plural`,
`runTitle`, `runMark`, `formatValue(value, field?)` (a record field's value as a cell shows it). Records:
`seriesFromHistory(history, field)` (below), `inputsFromRecord(inputs, row.fields)`.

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
`onRowClick` and `selectedKey` make a list-and-details page.

### Charts for tracking

- `LineChart data x series|y`: change over time, up to 4 series. `x` is a field of ISO dates, epoch ms, numbers or labels.
- `BarChart data x series|y`: amounts per day or category, up to 3 series, stacked. Values start at zero.
- `Sparkline values label`: a small trend inside a `Metric`.
- Every chart needs `label` (what it shows, for screen readers) and should get `empty` (how it fills).
- Series are greys and dashes, never hues. Give a series a `tone` (`running`, `waiting`, `failed`, `idle`) only when it
  means that state (failed runs in red). More series than that: make several charts.
- Hover or arrow keys show values; don't print a number on every point.

## Record collections

Data the pipeline tracks (backlinks with a status, topics, posts, rankings) is a **collection**, declared in
`pipeline.yaml`. Steps, scripts, subagents (their `records_*` tools), the chat and the dashboard all change the same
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

A pipeline is a library (subagents in `agents/`, scripts, collections) with saved recipes over it, the **workflows** in
`pipeline.yaml`. The top-level `steps` (or `AGENTS.md`) are the workflow `default`.

- A **steps** workflow runs its steps in order; a step is `{ agent }` or `{ script, args }` (`{{inputs.url}}` in an
  argument is the run's input). A **free** workflow has `instructions` and the `agents` it may use, and an orchestrator
  agent runs it.
- Run one with `WorkflowButton` (or `startRun({ workflow, inputs })`). From a data row, pass the row: its fields fill the
  inputs with the same ids, and the row's history shows the run.
- An **ad-hoc task** (`NewTask`, `TaskButton agents`, `runTask({ agents })`) is an instruction plus the subagents it may
  use, from any workflow. The orchestrator hands them work by message (`MessageThread` shows the messages) and stops at
  the turn limit. Without subagents, the agent works alone.
- Every workflow run and task is a run: History shows who started it (the dashboard, the chat, the app), its subagents,
  messages, cost and approvals.

## Gates and approvals

- Gates follow subagents and scripts wherever they run: a publish gate on the `publish` script holds in every workflow,
  task or `runScript` that reaches it.
- **A dashboard can't approve a money, publish, send or delete gate.** `decide` refuses it ("Approve this in the app's
  approval sheet."), and so does a chat turn started by `ask`. Use `showApproval({ runId, stepId })` (or the kit's
  `Approvals`/`GateCard`, which does): the app opens its own sheet and the user's click decides. `approval` gates can
  still be decided with `decide`.
- Reserved keys and MCP servers (`keys:` and `mcp:` on a gated script or subagent) reach only their owner after its gate.
  A dashboard, a task it starts and any other script never get them.

## Scripts and agent tasks

- **Scripts** (`runScript`, `ScriptButton`) run a file under `scripts/` or `bin/` by its extension (`.py` python, `.js`
  and `.mjs` node, `.ps1` PowerShell, `.sh` bash, `.cmd` and `.bat` cmd). The working folder is the pipeline folder,
  the pipeline's keys are environment variables by name, arguments are passed as they are (no shell), and **the last
  line printed is the run's summary**. Have scripts write their results to a collection through
  `DASHAGENT_RECORDS_OUT` (above), so the dashboard's tables and charts update and every change is kept. A script never
  gets a reserved key (one a gated script or subagent reserves) unless it is that gated owner, and outside Auto the app
  shows a card before a script runs (the run waits for it).
- **Agent tasks** (`runTask`, `TaskButton`) give a one-off job to the pipeline's agent. Say exactly what to do and which
  rows or files to write ("add 5 topics to the topics collection with status idea", "write posts/<slug>.md"). Use `tier: 'fast'` for
  small jobs. Tasks and scripts are runs: they show in History with their cost, and can be undone.
- Prefer a script for anything mechanical (checking links, fetching an API, counting) and a task for judgement
  (finding topics, writing, deciding).

## Network

- Plain `fetch()` works only for APIs open to any origin (CORS `*`). The frame's origin is `null`, so most APIs refuse it.
- `netFetch` makes the request from the app instead: no CORS. To use a key the pipeline declares (`usePipeline().data.keys`),
  name it in `keyHeaders`; the key's value never reaches the dashboard:
  ```ts
  const res = await netFetch({ url: 'https://api.example.com/v1/backlinks', keyHeaders: [{ header: 'Authorization', key: 'SEO_API_KEY', format: 'Bearer {key}' }] });
  const body = JSON.parse(res.body);
  ```
- A key header only goes to hosts the key's pipeline declares under `domains:` in `pipeline.yaml`; any other host is
  refused. Private and loopback addresses (`localhost`, `192.168.…`) are refused too, unless declared there.
- A domain added to `domains:` since the user last confirmed the pipeline's safety settings (by a dashboard, an agent or
  an editor) can be fetched, but gets no key headers until the user confirms it in the app ("isn't confirmed yet").
- A reserved key (one a gated script or subagent reserves) is never sent: "<KEY> is reserved for …; it never reaches a
  dashboard".
- Never put key values in code or data files.

## Style (from DESIGN.md)

- **Near-monochrome.** Black, white and greys carry everything. Colour appears only for a state: `running` green
  (working, or finished well), `waiting` amber (needs the user), `failed` red, `idle` grey. Put it on a `StatusDot` or
  icon, never on a whole card, heading or button (one red thing, not a red region).
- **Never:** purple, violet or indigo; gradients of any kind; glows; glassy blur; emoji or Unicode symbols as icons;
  coloured bars down one side of a box; small uppercase labels above headings; numbered sections.
- **Type:** `text-title` (page title), `text-title-sm` (sections), `text-body` (14px default), `text-label`,
  `text-caption` (metadata), `text-mono` (code, paths, logs only). Hierarchy by size and weight, not colour. Numbers
  that line up get `tabular-nums`. Sentence case everywhere; buttons name their action ("Check backlinks", not "OK").
- **Shape:** 1px borders (`border border-border`), small radii (`rounded-sm` controls, `rounded-md` panels), no shadows
  except floating layers. Spacing on a 4px grid: related things 4–8px apart, groups 16–24px, sections 32px.
- **Motion:** state changes only, 120–240ms ease-out, transform and opacity. The kit already animates; add little.
- **Empty states** say what belongs there and offer the action that fills it.
- **Styling:** the kit, the classes in the kit's set below, and inline `style` with the token variables
  (`var(--fg-secondary)`, `var(--border)`, `var(--status-failed)`…). The CSS is compiled ahead of time, so any other
  class has no effect, and the build warns about it. Never build class names from strings (`gap-${n}`).
  - layout: `flex inline-flex grid block hidden flex-row flex-col flex-wrap flex-1 shrink-0 items-* justify-*
    grid-cols-{1-6,12} col-span-*` (with `sm: md: lg: xl:`), `gap-* p-* px-* py-* m-* mt-* mb-* space-y-*`
    (0, 0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16), `mx-auto ml-auto`
  - size: `w-full h-full w-fit min-w-0 max-w-{xs…5xl,full} size-{3…16} aspect-square aspect-video`, `w-`/`h-` in
    {4…64} steps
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
- Keyboard: R runs (from `RunButton`); Escape and Ctrl+1–3 belong to the app. If a page needs Ctrl+Enter itself (a
  form), call `event.preventDefault()` in its handler.

## Tailoring: pages for this pipeline

The template fits every pipeline; what makes a dashboard this pipeline's own is **at least one page built for its own
workflows, collections or outputs**. Read what it has from `usePipeline()` (`workflows`, `collections`, `steps`
outputs) and give the most important ones a page:

- **A collection** the pipeline tracks: a page with its `RecordTable`, the `render` cells that carry state (a `StatusDot`
  for `live` or `lost`), row actions that run the workflow made for a row, and a figure or chart where it helps.
- **A workflow** people start often: a button where its data is (a row action, a page action), not only on Overview.
- **Outputs** a step writes (posts, reports, images): a list-and-details page with `Outputs` or previews.
- **Subagents**: a `NewTask` with the subagents a common job needs ticked.

A worked example: a collection page with a row action that runs a workflow on the row.

```tsx
// pages/Backlinks.tsx: pipeline.yaml has the collection `backlinks` (key `url`; status found/pitched/replied/live/lost;
// rating) and the workflow `outreach` with the input `url`.
import { Page, RecordTable, StatusDot, TaskButton, WorkflowButton, type RecordRow } from '@dashagent/dashboard';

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

export function Backlinks() {
  return (
    <Page
      title="Backlinks"
      description="Pages that link to the blog, or could. Pitch writes a short pitch and sends it once you approve it in the app."
      actions={<TaskButton title="Find backlink pages" prompt="Find two pages that could link to our latest post and add them to backlinks with status found." agents={['prospector']}>Find pages</TaskButton>}
    >
      <RecordTable
        collection="backlinks"
        fields={['url', 'rating', 'status']}
        render={{ status: (row) => <Status row={row} /> }}
        rowActions={(row) =>
          row.fields.status === 'found' ? (
            // The row's `url` fills the workflow's `url` input, and the run is linked to the row.
            <WorkflowButton workflow="outreach" collection="backlinks" record={row} size="sm">
              Pitch
            </WorkflowButton>
          ) : null
        }
        empty="No backlink pages yet. Find pages adds a few candidates."
      />
    </Page>
  );
}
```

Add it to `App.tsx`'s `Pages` (`{ id: 'backlinks', title: 'Backlinks', content: <Backlinks /> }`). The `outreach`
workflow's send step waits at its gate; the dashboard's Approvals card opens the app's sheet for it.

## Before you finish

- At least one page is this pipeline's own (its collections, workflows or outputs), not only the template's.
- Every page handles loading, error and empty, with real wording.
- Nothing names a step id, a step title or an input id; nothing assumes a fixed number of steps.
- Long names, many runs and huge numbers still fit: `min-w-0` on flex children, `truncate` or `line-clamp-*` with a
  `title`, `wrap-anywhere` for paths and URLs, formatted numbers.
- One primary button per page; destructive actions confirm in an `AlertDialog`.
- Nothing calls `decide` for a money, publish, send or delete gate: `showApproval` (or `Approvals`) does it.
- Only `react`, `@dashagent/dashboard` and relative imports.
