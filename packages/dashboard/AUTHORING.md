# Writing a pipeline dashboard

A dashboard is the pipeline's own app: pages that run the pipeline, hand work to its agent, run its scripts and track
what they produce. You write it in React (TSX) in the pipeline's `dashboard/` folder. The app compiles it and shows it
in a sandboxed frame that talks to the app only through `@dashagent/dashboard`.

## Files

```
dashboard/
  App.tsx            # default export: the root component (the page list)
  pages/*.tsx        # one file per page
  components/*.tsx   # pieces shared by pages
data/                # the dashboard's own data: data/<collection>.json
scripts/             # scripts the dashboard runs (runScript)
```

- `App.tsx` must `export default` a component. It renders `<Pages>`.
- **Imports:** only `react`, `@dashagent/dashboard` and relative files under `dashboard/`. Anything else fails the
  build. No npm packages, no Node APIs, no `@dashagent/types` (every data type is exported by `@dashagent/dashboard`).
- **Never hard-code step ids, step titles or input ids.** An update from the source can rename them. Read them at run
  time from `usePipeline()`.

## The page pattern

```tsx
// App.tsx
import { Pages, StatusDot, useApprovals } from '@dashagent/dashboard';
import { Overview } from './pages/Overview';
import { Backlinks } from './pages/Backlinks';

export default function App() {
  const waiting = (useApprovals().data?.length ?? 0) > 0;
  return (
    <Pages
      pages={[
        { id: 'overview', title: 'Overview', content: <Overview />, badge: waiting ? <StatusDot tone="waiting" /> : undefined },
        { id: 'backlinks', title: 'Backlinks', content: <Backlinks /> },
      ]}
    />
  );
}
```

```tsx
// pages/Backlinks.tsx
import { LineChart, Page, ScriptButton, Section, useJsonFile } from '@dashagent/dashboard';

export function Backlinks() {
  const days = useJsonFile<Array<{ id: string; updatedAt: string; date: string; backlinks: number }>>('data/backlinks.json');
  return (
    <Page title="Backlinks" description="Links to the blog, checked by a script." actions={<ScriptButton path="scripts/check-backlinks.py">Check backlinks</ScriptButton>}>
      <Section title="Backlinks over time">
        <LineChart data={days.data} x="date" series={[{ key: 'backlinks', label: 'Backlinks' }]} label="Backlinks per day" empty="Run Check backlinks to start tracking." />
      </Section>
    </Page>
  );
}
```

- `Pages` switches pages in place (`layout="sidebar"` for a left list once there are more than five). `usePages().go(id)`
  shows another page, for "See all" links. Pages never change the frame's address.
- Each page is one `<Page title description actions>`: at most one primary action, in `actions`. Group content in
  `<Section title>`; `card` draws a bordered panel (cards never nest: no card inside a card).
- Keep the template's pages (Overview, Outputs, History, Parameters) unless asked; add pages for this pipeline's job.

## Data hooks

Every data hook returns `{ data, error, loading, refresh }`. `data` is `undefined` until loaded and stays while it
refetches; the app pushes changes, so data stays current without polling. `error` is a **string** (the reason) or
`null`, never an `Error`: show it as `{error}`, not `error.message`. Handle all three states: a `Skeleton` (or the
block's own) while loading, a `Notice tone="failed"` on error, and a useful empty state.

| Hook | Data |
|---|---|
| `usePipeline()` | `DashboardPipeline`: `name`, `description`, `steps` (`id`, `title`, `gate`, `outputs`), `inputs`, `parameters`, `keys` (names only), `scripts`, `needsSetup`, `state` |
| `useRuns({ limit? })` | `RunInfo[]`, newest first, live. Includes agent tasks and scripts: `run.kind` is `pipeline`, `task` or `script` |
| `useRun(runId)` | One run, live, plus `activity` (each running step's current tool line) and `lead` (a coordinator's own line) |
| `useApprovals()` | `Approval[]`: pending gates and steps' permission and question requests across runs |
| `useEstimate()` | `StepEstimate[]`: the next run's expected cost per step, and declared prices |
| `useFiles(glob?)` | `DashboardFile[]` (`path`, `size`, `modifiedAt`) in the pipeline folder, e.g. `useFiles('out/**')` |
| `useFile(path)` | `data` **is the text itself, a string** (UTF-8, up to 5 MB), and `truncated` sits beside it: `const { data: text, truncated } = useFile('out/report.md')`, then `text?.trim()`. (`readFile` is the one that returns `{ text, truncated, size }`.) |
| `useJsonFile<T>(path)` | The file parsed as JSON |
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
| `startRun({ inputs })` | Runs the pipeline. `inputs` are checked against the pipeline's inputs |
| `stopRun({ runId })`, `resumeRun({ runId })` | |
| `undoLastRun()` | Puts back the files the last run changed (not what it sent or published) |
| `runTask({ title, prompt, tier? })` | Hands a one-off task to the pipeline's agent, with its rules, skills, keys and MCP servers. A run of kind `task` |
| `runScript({ path, args? })` | Runs a file under `scripts/` or `bin/`. A run of kind `script` |
| `decide({ runId, stepId, decision, comment? })` | Approves or rejects a gate (`decision: 'approve' \| 'reject'`) |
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
<Button onClick={() => runTask({ title: 'Find topics', prompt: 'Find 5 topics and add them to data/topics.json.' }).catch((e) => setError(e.message))}>
  Find topics
</Button>
{error && <Notice tone="failed">{error}</Notice>}
```

## The kit

**Blocks** (data included; drop them in):
- `RunButton`: Run (R). Opens the inputs form with the estimate and declared prices; blocked while a run goes.
- `Stages runId?`: a run's steps, live, with each step's tool line; before the first run, the pipeline's steps.
- `Approvals`: gate cards (price, expected usage, Approve and Reject) and permission and question cards. Renders nothing
  when nothing waits.
- `Outputs runId? limit?`: a run's files with previews (image, video, audio, Markdown, text), Open, Show in folder, Copy.
- `History onSelect? selectedId?`: every run, task and script with status, time, cost and feedback; Undo last run.
- `Feedback runId`, `Parameters`, `ChangeHistory`, `AgentBox` (ask the agent, see its latest answer).
- `TaskButton title prompt`, `ScriptButton path args?`: start a task or script and show its status beside the button.

**Layout:** `Page`, `Section`, `Stack direction? gap?`, `Grid columns={1|2|3|4|'main-aside'|'aside-main'}`,
`Metrics` with `Metric label value hint? trend?`, `Table`, `Markdown basePath?`, `ErrorBoundary`.

**Primitives** (the app's own): `Button` (`variant="primary"` once per page, else secondary or `ghost`),
`LoadingButton loading`, `Input`, `Textarea`, `Field`, `Label`, `Select…`, `Switch`, `Segmented`, `Tabs…`,
`Tooltip…`, `Popover…`, `Dialog…`, `AlertDialog…` (confirm anything destructive), `DropdownMenu…`, `Badge`, `Kbd`,
`Notice tone?`, `EmptyState icon title action?`, `Skeleton`, `Spinner`, `Meter`, `StatusDot tone`, `StatusMark`.
Icons: `PlayIcon`, `StopIcon`, `CheckIcon`, `XIcon`, `FileIcon`, `FolderIcon`, `OpenIcon`, `CopyIcon`, `UndoIcon`,
`MessageIcon`, `TerminalIcon`, `ClockIcon`, `ChartIcon`, `TableIcon`, `InboxIcon`, `PenIcon`, `SlidersIcon` and more.
Formatters: `formatUsd`, `formatCount`, `formatNumber`, `formatDuration`, `formatAgo`, `formatBytes`, `plural`,
`runTitle`, `runMark`.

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

## Data files: `data/<collection>.json`

A dashboard's own records live in `data/<collection>.json`: **a JSON array of records, each with a string `id` and an
`updatedAt` (ISO time)**, plus its own fields. Agents, scripts and the dashboard all read and write the same file.

```json
[{ "id": "cafe-guide.co", "updatedAt": "2026-11-24T09:12:00Z", "domain": "cafe-guide.co", "authority": 54, "status": "live" }]
```

- Read with `useJsonFile<Record[]>('data/backlinks.json')`; it refreshes when anything writes the file.
- Write with `writeJsonFile({ path, data })`: read the latest, change it, write the whole array back.
- Show a collection with a `Table` (rows) and a `LineChart` (a time series where each record is a day).
- Tell agents and scripts the file and its fields in their prompt or code, so all writers agree on the shape.

## Scripts and agent tasks

- **Scripts** (`runScript`, `ScriptButton`) run a file under `scripts/` or `bin/` by its extension (`.py` python, `.js`
  and `.mjs` node, `.ps1` PowerShell, `.sh` bash, `.cmd` and `.bat` cmd). The working folder is the pipeline folder,
  the pipeline's keys are environment variables by name, arguments are passed as they are (no shell), and **the last
  line printed is the run's summary**. Have scripts write their results to `data/*.json` for the dashboard to show.
- **Agent tasks** (`runTask`, `TaskButton`) give a one-off job to the pipeline's agent. Say exactly what to do and which
  files to write ("add 5 topics to data/topics.json, each with id, updatedAt, title, volume"). Use `tier: 'fast'` for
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

## Before you finish

- Every page handles loading, error and empty, with real wording.
- Nothing names a step id, a step title or an input id; nothing assumes a fixed number of steps.
- Long names, many runs and huge numbers still fit: `min-w-0` on flex children, `truncate` or `line-clamp-*` with a
  `title`, `wrap-anywhere` for paths and URLs, formatted numbers.
- One primary button per page; destructive actions confirm in an `AlertDialog`.
- Only `react`, `@dashagent/dashboard` and relative imports.
