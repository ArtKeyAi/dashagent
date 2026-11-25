import type {
  ActivityItem,
  AgentEvent,
  AgentId,
  AppApi,
  CostEstimate,
  Feedback,
  InputField,
  OutputFile,
  Params,
  PipelineDetail,
  PipelineProblem,
  PipelineSummary,
  RequestAnswer,
  Result,
  RunInfo,
  RunStep,
  StepEstimate,
  StepInfo,
  Usage,
} from '@dashagent/types';
import type { DemoContext, Handler } from './backend';

/**
 * Development only: pipelines, runs and agents at work, in memory. A run walks its steps with agent events, waits at
 * gates (with the declared price and an estimate), asks for permission in Manual mode, and ends with outputs.
 * "Demo" seeds one pipeline of each kind; "Worst case" seeds the extremes; "Empty" starts with none.
 */

type Method =
  | 'pipelines.list'
  | 'pipelines.get'
  | 'pipelines.add'
  | 'pipelines.remove'
  | 'pipelines.update'
  | 'pipelines.optimize'
  | 'runs.start'
  | 'runs.stop'
  | 'runs.resume'
  | 'runs.list'
  | 'runs.get'
  | 'runs.answer'
  | 'runs.decide'
  | 'runs.feedback'
  | 'runs.undo'
  | 'runs.estimate'
  | 'activity.list'
  | 'files.open'
  | 'files.reveal'
  | 'files.pickFolder';
type Handlers = { [M in Method]: (params: Params<AppApi, M>) => Promise<Result<AppApi, M>> };

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const home = 'C:\\Users\\you\\Dashagent';

interface Entry {
  detail: PipelineDetail;
  /** Newest first. */
  runs: RunInfo[];
  /** What each step says when it finishes, by step id. */
  summaries: Record<string, string>;
  /** The steps a coordinator runs, in order, for pipelines without `pipeline.yaml`. */
  plan: StepInfo[];
  /** Steps edited since their last run: their estimate is from an older version. */
  changed: string[];
  /** Files a run changes besides the declared outputs. */
  extraChanges: string[];
  /** Worst case: the step that fails, with its error. */
  failAt: { stepId: string; error: string } | null;
  scale: number;
  /** Four characters that start this pipeline's run ids, unique per backend. */
  code: string;
  /** A broken folder the user fixes: it loads, with these steps and inputs, when checked again. */
  fix: Pick<PipelineDetail, 'steps' | 'inputs' | 'agents'> | null;
  /** When the pipeline was first loaded, or 0. */
  gets: number;
}

class Stopped extends Error {}

type Waiter = { resolve: (value: unknown) => void; reject: (error: Error) => void };
interface Live {
  stopped: boolean;
  waiters: Map<string, Waiter>;
}

export function pipelinesDemo(context: DemoContext): Record<string, Handler> {
  const { emit, sleep, fixture } = context;
  const now = Date.now();
  const entries: Entry[] = fixture === 'demo' ? demoEntries(now) : fixture === 'worst' ? worstEntries(now) : [];
  let activity: ActivityItem[] = fixture === 'demo' ? demoActivity(now) : fixture === 'worst' ? worstActivity(now) : [];
  const lives = new Map<string, Live>();
  /** Per run: the steps whose permission was answered, and whether it was allowed. */
  const asked = new Map<string, Map<string, boolean>>();
  let added = 0;
  let lastSummaries = JSON.stringify(entries.map(summaryOf));
  let firstList = true;

  // ---- Lookups and events ----

  const entryOf = (pipelineId: string): Entry => {
    const entry = entries.find((e) => e.detail.id === pipelineId);
    if (!entry) throw new Error('That pipeline was removed from Dashagent.');
    return entry;
  };
  const runOf = (runId: string): { entry: Entry; run: RunInfo } => {
    for (const entry of entries) {
      const run = entry.runs.find((r) => r.id === runId);
      if (run) return { entry, run };
    }
    throw new Error(`There's no run with the id ${runId}. It may belong to a pipeline that was removed.`);
  };

  const summaries = () => entries.map(summaryOf);
  const emitPipelines = (force = false) => {
    const next = JSON.stringify(summaries());
    if (!force && next === lastSummaries) return;
    lastSummaries = next;
    emit({ name: 'pipelines.changed', payload: summaries() });
  };
  const emitRun = (run: RunInfo) => {
    emit({ name: 'runs.event', payload: { runId: run.id, pipelineId: run.pipelineId, event: { type: 'run', run: structuredClone(run) } } });
    emitPipelines();
  };
  const emitAgent = (run: RunInfo, stepId: string, event: AgentEvent) => {
    emit({ name: 'runs.event', payload: { runId: run.id, pipelineId: run.pipelineId, event: { type: 'agent', stepId, event } } });
  };
  const setActivity = (next: ActivityItem[]) => {
    activity = next;
    emit({ name: 'activity.changed', payload: activity });
  };
  const working = (entry: Entry, run: RunInfo, stepId: string) =>
    setActivity([
      ...activity.filter((item) => item.id !== `${run.id}-${stepId}`),
      {
        id: `${run.id}-${stepId}`,
        kind: 'step',
        agentId: run.agentId,
        pipelineId: entry.detail.id,
        label: `${entry.detail.name} · ${stepId}`,
        since: Date.now(),
      },
    ]);
  const idle = (run: RunInfo) => {
    if (activity.some((item) => item.id.startsWith(`${run.id}-`))) {
      setActivity(activity.filter((item) => !item.id.startsWith(`${run.id}-`)));
    }
  };

  // ---- The scripted runner ----

  const specsOf = (entry: Entry, run: RunInfo) => planOf(entry, run.runner);

  async function drive(entry: Entry, run: RunInfo) {
    const live: Live = { stopped: false, waiters: new Map() };
    lives.set(run.id, live);
    const pause = async (ms: number) => {
      await sleep(ms);
      if (live.stopped) throw new Stopped();
    };
    const wait = (key: string) =>
      new Promise<unknown>((resolve, reject) => live.waiters.set(key, { resolve, reject }));
    const runAsked = asked.get(run.id) ?? new Map<string, boolean>();
    asked.set(run.id, runAsked);

    try {
      await pause(400);
      for (const [index, spec] of specsOf(entry, run).entries()) {
        let step = run.steps.find((s) => s.id === spec.id);
        if (step?.status === 'done') continue;
        if (!step) {
          // Coordinator mode: a step appears when the coordinator runs it.
          step = newStep(spec);
          run.steps.push(step);
          emitRun(run);
          await pause(500);
        }

        if (spec.gate && (spec.gate.kind === 'approval' || entry.detail.settings.alwaysAsk)) {
          let gate = run.gates.find((g) => g.stepId === spec.id);
          if (!gate) {
            gate = { stepId: spec.id, spec: spec.gate, state: 'pending', comment: null, decidedAt: null, byDashboard: false, estimate: estimateFor(entry, index) };
            run.gates.push(gate);
          }
          if (gate.state === 'pending') {
            step.status = 'waiting';
            step.waitingFor = null;
            run.status = 'waiting';
            emitRun(run);
            await wait(`gate:${spec.id}`);
            if (live.stopped) throw new Stopped();
          }
          if (gate.state === 'rejected') return;
        }

        if (spec.locks.length > 0) {
          step.status = 'waiting';
          step.waitingFor = `the ${spec.locks[0]} lock (used by Weekly video)`;
          run.status = 'running';
          emitRun(run);
          await pause(1600);
        }

        step.status = 'running';
        step.waitingFor = null;
        step.error = null;
        step.startedAt = Date.now();
        run.status = 'running';
        working(entry, run, spec.id);
        emitRun(run);
        const output = spec.outputs[0] ?? `notes/${spec.id}.md`;
        emitAgent(run, spec.id, { type: 'started', sessionId: null, model: spec.tier === 'fast' ? 'haiku' : 'sonnet' });
        emitAgent(run, spec.id, { type: 'tool', id: `${spec.id}-read`, name: 'Read', kind: 'read', title: 'Read AGENTS.md and the inputs', status: 'running' });
        await pause(900);
        emitAgent(run, spec.id, { type: 'tool', id: `${spec.id}-read`, name: 'Read', kind: 'read', title: 'Read AGENTS.md and the inputs', status: 'done' });
        emitAgent(run, spec.id, { type: 'tool', id: `${spec.id}-write`, name: 'Write', kind: 'edit', title: `Write ${output}`, status: 'running' });
        await pause(700);

        if (entry.failAt?.stepId === spec.id) {
          step.status = 'failed';
          step.endedAt = Date.now();
          step.error = entry.failAt.error;
          step.usage = usageFor(index, run.number, entry.scale);
          run.status = 'failed';
          run.error = `Step “${spec.title}” failed.`;
          run.endedAt = Date.now();
          run.canResume = true;
          run.usage = total(run.steps);
          idle(run);
          emitRun(run);
          return;
        }

        let allowed = runAsked.get(spec.id) ?? true;
        if (run.mode === 'manual' && !runAsked.has(spec.id)) {
          const requestId = `${run.id}-${spec.id}-write`;
          run.requests.push({
            type: 'permission',
            requestId,
            stepId: spec.id,
            toolName: 'Write',
            kind: 'edit',
            title: `Write ${output}`,
            detail: `Create ${output} with this step's result.`,
            paths: [joinPath(entry.detail.folder, output)],
          });
          step.status = 'waiting';
          run.status = 'waiting';
          emitRun(run);
          const answer = (await wait(`request:${requestId}`)) as RequestAnswer;
          allowed = answer.type === 'permission' && answer.decision === 'allow';
          runAsked.set(spec.id, allowed);
          run.requests = run.requests.filter((r) => r.requestId !== requestId);
          step.status = 'running';
          run.status = 'running';
          emitRun(run);
        }

        emitAgent(run, spec.id, { type: 'tool', id: `${spec.id}-write`, name: 'Write', kind: 'edit', title: `Write ${output}`, status: allowed ? 'done' : 'declined' });
        await pause(600);
        step.status = 'done';
        step.endedAt = Date.now();
        step.summary = allowed ? (entry.summaries[spec.id] ?? `Wrote ${output}.`) : `Didn't write ${output}, because you denied it.`;
        step.usage = { ...usageFor(index, run.number, entry.scale), durationMs: step.endedAt - (step.startedAt ?? step.endedAt) };
        run.usage = total(run.steps);
        idle(run);
        emitRun(run);
      }

      run.status = 'completed';
      run.endedAt = Date.now();
      run.outputs = outputsOf(entry, run, entry.runs.length === 1);
      run.usage = total(run.steps);
      for (const other of entry.runs) other.canUndo = false;
      run.canUndo = true;
      entry.detail.lastRunAt = run.startedAt;
      idle(run);
      emitRun(run);
      emitPipelines(true);
    } catch (error) {
      if (!(error instanceof Stopped)) throw error;
    } finally {
      if (lives.get(run.id) === live) lives.delete(run.id);
    }
  }

  /** Ends whatever the live script is doing; the caller has already updated the run. */
  const halt = (run: RunInfo) => {
    const live = lives.get(run.id);
    if (!live) return;
    live.stopped = true;
    for (const waiter of live.waiters.values()) waiter.reject(new Stopped());
    live.waiters.clear();
  };

  // ---- Handlers ----

  const handlers = {
    'pipelines.list': async () => {
      await sleep(firstList ? 600 : 150);
      firstList = false;
      return summaries();
    },
    'pipelines.get': async ({ pipelineId }) => {
      await sleep(150);
      const entry = entryOf(pipelineId);
      // The first load (twice in development's strict mode) shows the problems; a later "Check again" finds them fixed.
      const now = Date.now();
      entry.gets = entry.gets || now;
      if (entry.fix && now - entry.gets > 1000) {
        Object.assign(entry.detail, entry.fix, { problems: [], hasManifest: true });
        entry.detail.settings.runner = 'steps';
        entry.fix = null;
        emitPipelines(true);
      }
      return detailOf(entry);
    },
    'pipelines.add': async ({ path }) => {
      await sleep(900);
      if (fixture === 'worst') {
        throw new Error(
          `${path} doesn't hold a pipeline: it has no pipeline.yaml, no AGENTS.md and no agents folder. Pick the folder that contains them, not a folder above it, or wait for the importer to bring in other workflows.`,
        );
      }
      const folderName = path.split(/[\\/]/).filter(Boolean).at(-1) ?? 'sample';
      const taken = new Set(entries.map((e) => e.detail.folder));
      let folder = `${home}\\${folderName}`;
      for (let n = 2; taken.has(folder); n++) folder = `${home}\\${folderName}-${n}`;
      added += 1;
      const entry = sampleEntry(`smpl${String(added).padStart(4, '0')}`, folder);
      entry.code = `a${String(added).padStart(3, '0')}`;
      entries.unshift(entry);
      emitPipelines(true);
      return detailOf(entry);
    },
    'pipelines.remove': async ({ pipelineId }) => {
      await sleep(300);
      const entry = entryOf(pipelineId);
      for (const run of entry.runs) halt(run);
      entries.splice(entries.indexOf(entry), 1);
      setActivity(activity.filter((item) => item.pipelineId !== pipelineId));
      emitPipelines(true);
      return {};
    },
    'pipelines.update': async ({ pipelineId, ...change }) => {
      await sleep(250);
      const entry = entryOf(pipelineId);
      const settings = entry.detail.settings;
      if (change.mode !== undefined) settings.mode = change.mode;
      if (change.runner !== undefined) settings.runner = change.runner;
      if (change.alwaysAsk !== undefined) settings.alwaysAsk = change.alwaysAsk;
      if (change.agentId !== undefined) settings.agentId = change.agentId;
      emitPipelines(true);
      return detailOf(entry);
    },
    'pipelines.optimize': async ({ pipelineId }) => {
      await sleep(400);
      const entry = entryOf(pipelineId);
      if (fixture === 'worst') {
        throw new Error("The pipeline's chat is busy with another turn. Try again when it finishes, or stop it first.");
      }
      // The chat agent writes pipeline.yaml; a little later the folder reloads with steps.
      void sleep(3500).then(() => {
        if (!entries.includes(entry)) return;
        entry.detail.hasManifest = true;
        entry.detail.steps = entry.plan;
        entry.detail.settings.runner = 'steps';
        emitPipelines(true);
      });
      return {};
    },

    'runs.start': async ({ pipelineId, inputs }) => {
      await sleep(350);
      const entry = entryOf(pipelineId);
      if (entry.detail.problems.length > 0) throw new Error("This pipeline doesn't load, so it can't run. Fix the problems listed, then try again.");
      const active = entry.runs.find((r) => r.status === 'running' || r.status === 'waiting');
      if (active) throw new Error(`Run ${active.number} is still going. Stop it, or wait for it to finish, before starting another.`);
      const number = (entry.runs[0]?.number ?? 0) + 1;
      const run = blankRun(entry, number, Date.now(), inputs ?? {});
      entry.runs.unshift(run);
      entry.detail.lastRunAt = run.startedAt;
      emitRun(run);
      void drive(entry, run);
      return structuredClone(run);
    },
    'runs.stop': async ({ runId }) => {
      await sleep(300);
      const { run } = runOf(runId);
      if (run.status !== 'running' && run.status !== 'waiting') throw new Error(`Run ${run.number} isn't running.`);
      halt(run);
      for (const request of run.requests) emitAgent(run, request.stepId, { type: 'requestCancelled', requestId: request.requestId });
      for (const step of run.steps) {
        if (step.status === 'running' || (step.status === 'waiting' && !run.gates.some((g) => g.stepId === step.id && g.state === 'pending'))) {
          step.status = 'stopped';
          step.endedAt = Date.now();
          step.waitingFor = null;
        }
      }
      run.requests = [];
      run.status = 'stopped';
      run.endedAt = Date.now();
      run.canResume = true;
      run.usage = total(run.steps);
      idle(run);
      emitRun(run);
      return structuredClone(run);
    },
    'runs.resume': async ({ runId }) => {
      await sleep(300);
      const { entry, run } = runOf(runId);
      if (!run.canResume) throw new Error(`Run ${run.number} can't be resumed.`);
      for (const step of run.steps) {
        if (step.status !== 'done' && step.status !== 'waiting') {
          step.status = 'pending';
          step.error = null;
          step.startedAt = null;
          step.endedAt = null;
        }
      }
      run.status = 'running';
      run.endedAt = null;
      run.error = null;
      run.canResume = false;
      emitRun(run);
      void drive(entry, run);
      return structuredClone(run);
    },
    'runs.list': async ({ pipelineId }) => {
      await sleep(200);
      return structuredClone(entryOf(pipelineId).runs);
    },
    'runs.get': async ({ runId }) => {
      await sleep(120);
      return structuredClone(runOf(runId).run);
    },
    'runs.answer': async ({ runId, requestId, answer }) => {
      await sleep(200);
      const { entry, run } = runOf(runId);
      const request = run.requests.find((r) => r.requestId === requestId);
      if (!request) throw new Error('That request was already answered or withdrawn.');
      const waiter = lives.get(run.id)?.waiters.get(`request:${requestId}`);
      if (waiter) {
        lives.get(run.id)!.waiters.delete(`request:${requestId}`);
        waiter.resolve(answer);
        return {};
      }
      // A request from before a restart (seeded): the step carries on from here.
      const allowed = answer.type === 'permission' ? answer.decision === 'allow' : true;
      asked.set(run.id, new Map([...(asked.get(run.id) ?? []), [request.stepId, allowed]]));
      run.requests = run.requests.filter((r) => r.requestId !== requestId);
      run.status = 'running';
      void drive(entry, run);
      emitRun(run);
      return {};
    },
    'runs.decide': async ({ runId, stepId, decision, comment }) => {
      await sleep(300);
      const { entry, run } = runOf(runId);
      const gate = run.gates.find((g) => g.stepId === stepId && g.state === 'pending');
      if (!gate) throw new Error('That gate was already answered.');
      gate.state = decision === 'approve' ? 'approved' : 'rejected';
      gate.comment = comment?.trim() || null;
      gate.decidedAt = Date.now();
      const live = lives.get(run.id);
      const waiter = live?.waiters.get(`gate:${stepId}`);
      if (decision === 'reject') {
        halt(run);
        const step = run.steps.find((s) => s.id === stepId);
        if (step) {
          step.status = 'stopped';
          step.waitingFor = null;
        }
        run.status = 'stopped';
        run.endedAt = Date.now();
        run.canResume = false;
        run.error = `You rejected “${gate.spec.label ?? stepId}”${gate.comment ? `: ${gate.comment}` : '.'}`;
        idle(run);
      } else if (waiter) {
        live!.waiters.delete(`gate:${stepId}`);
        waiter.resolve('approve');
      } else {
        // Waiting from before a restart (seeded): the run carries on from the gated step.
        run.status = 'running';
        void drive(entry, run);
      }
      emitRun(run);
      return structuredClone(run);
    },
    'runs.feedback': async ({ runId, verdict, comment }) => {
      await sleep(250);
      const { run } = runOf(runId);
      const feedback: Feedback = { verdict, comment: comment?.trim() || null, at: Date.now() };
      run.feedback.push(feedback);
      emitRun(run);
      return structuredClone(run);
    },
    'runs.undo': async ({ pipelineId }) => {
      await sleep(900);
      const entry = entryOf(pipelineId);
      const run = entry.runs[0];
      if (!run?.canUndo) throw new Error('There is no run to undo. Only the last run can be undone, once it has finished.');
      run.status = 'undone';
      run.canUndo = false;
      run.outputs = run.outputs.map((file) => (file.change === 'added' ? { ...file, exists: false } : file));
      emitRun(run);
      return structuredClone(run);
    },
    'runs.estimate': async ({ pipelineId }) => {
      await sleep(250);
      const entry = entryOf(pipelineId);
      return entry.detail.steps.map((step, index): StepEstimate => ({
        stepId: step.id,
        estimate: estimateFor(entry, index),
        price: step.gate?.cost ?? null,
      }));
    },

    'activity.list': async () => {
      await sleep(200);
      return activity;
    },

    'files.open': async () => {
      await sleep(150);
      if (fixture === 'worst') throw new Error('No app is set to open .md files. Choose one in Settings > Apps > Default apps, then try again.');
      return {};
    },
    'files.reveal': async () => {
      await sleep(150);
      return {};
    },
    'files.pickFolder': async () => {
      await sleep(400);
      return { path: 'C:\\Users\\you\\Downloads\\sample-pipeline' };
    },
  } satisfies Handlers;

  // ---- Estimates (the orchestrator's job; here only believable figures) ----

  function estimateFor(entry: Entry, index: number): CostEstimate {
    const spec = entry.detail.steps[index] ?? entry.plan[index];
    if (!spec) return { basis: 'none', runs: 0, costUsd: null, tokens: null, durationMs: null };
    const done = entry.runs.filter((run) => run.status !== 'undone' && run.steps.some((s) => s.id === spec.id && s.status === 'done'));
    const base = usageFor(index, 0, entry.scale);
    const figures = { costUsd: base.costUsd, tokens: (base.inputTokens ?? 0) + (base.outputTokens ?? 0), durationMs: base.durationMs };
    if (done.length > 0 && entry.changed.includes(spec.id)) return { basis: 'olderVersion', runs: 1, ...figures };
    if (done.length > 0) return { basis: 'sameVersion', runs: Math.min(3, done.length), ...figures };
    const elsewhere = entries.some((other) => other !== entry && other.runs.some((run) => run.steps.some((s) => s.status === 'done')));
    return elsewhere ? { basis: 'similarSteps', runs: 0, ...figures } : { basis: 'none', runs: 0, costUsd: null, tokens: null, durationMs: null };
  }

  return handlers;
}

// ---- Building blocks ----

function detailOf(entry: Entry): PipelineDetail {
  return { ...structuredClone(entry.detail), ...summaryOf(entry) };
}

function summaryOf(entry: Entry): PipelineSummary {
  const { detail } = entry;
  const latest = entry.runs[0];
  const state =
    latest?.status === 'running' ? 'running' : latest?.status === 'waiting' ? 'waiting' : latest?.status === 'failed' ? 'failed' : 'idle';
  return {
    id: detail.id,
    name: detail.name,
    description: detail.description,
    folder: detail.folder,
    settings: structuredClone(detail.settings),
    state,
    lastRunAt: latest?.startedAt ?? null,
    problems: structuredClone(detail.problems),
  };
}

function field(id: string, type: InputField['type'], title: string, extra: Partial<InputField> = {}): InputField {
  return { id, type, title, description: null, required: false, default: null, options: [], ...extra };
}

function step(id: string, title: string, extra: Partial<StepInfo> = {}): StepInfo {
  return { id, agent: id, title, tier: 'standard', gate: null, outputs: [], locks: [], ...extra };
}

function pipeline(
  id: string,
  name: string,
  folder: string,
  extra: Partial<Omit<PipelineDetail, 'settings'>> & { settings?: Partial<PipelineDetail['settings']> } = {},
): PipelineDetail {
  const { settings, ...rest } = extra;
  const steps = rest.steps ?? [];
  return {
    id,
    name,
    description: null,
    folder: `${home}\\${folder}`,
    settings: { mode: 'acceptEdits', runner: steps.length > 0 ? 'steps' : 'coordinator', alwaysAsk: true, agentId: null, ...settings },
    state: 'idle',
    lastRunAt: null,
    problems: [],
    declares: {
      author: null,
      license: null,
      minTier: null,
      keys: [],
      domains: [],
      requirements: { tools: [], gpu: 'none', notes: null },
      paidActions: [],
      setup: [],
      skills: [],
      mcpServers: [],
      hooks: [],
      hasBin: false,
      parameters: [],
      hasDashboard: false,
    },
    source: null,
    needsSetup: false,
    hasManifest: steps.length > 0,
    declaredRunner: null,
    coordinator: null,
    inputs: [],
    steps,
    agents: steps.map((s) => ({ name: s.agent, description: s.title })),
    ...rest,
  };
}

function entry(detail: PipelineDetail, extra: Partial<Omit<Entry, 'detail'>> = {}): Entry {
  return {
    detail,
    runs: [],
    summaries: {},
    plan: [],
    changed: [],
    extraChanges: [],
    failAt: null,
    scale: 1,
    code: detail.id.slice(0, 4),
    fix: null,
    gets: 0,
    ...extra,
  };
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/** Believable usage for a step: later steps do more. `scale` blows it up for the worst case. */
function usageFor(index: number, number: number, scale: number): Usage {
  const wobble = 1 + (((number * 7 + index * 3) % 5) - 2) * 0.06;
  return {
    inputTokens: Math.round((3200 + index * 2100) * wobble * scale),
    outputTokens: Math.round((420 + index * 260) * wobble * scale),
    costUsd: round((0.0041 + index * 0.0043) * wobble * scale, 4),
    durationMs: Math.round((11_000 + index * 13_500) * wobble * Math.min(scale, 400)),
  };
}

function total(steps: RunStep[]): Usage {
  const used = steps.map((s) => s.usage).filter((u): u is Usage => u !== null);
  const add = (pick: (u: Usage) => number | null) =>
    used.some((u) => pick(u) !== null) ? used.reduce((sum, u) => sum + (pick(u) ?? 0), 0) : null;
  return {
    inputTokens: add((u) => u.inputTokens),
    outputTokens: add((u) => u.outputTokens),
    costUsd: add((u) => u.costUsd),
    durationMs: used.reduce((sum, u) => sum + u.durationMs, 0),
  };
}

function newStep(spec: StepInfo): RunStep {
  return {
    id: spec.id,
    agent: spec.agent,
    title: spec.title,
    status: 'pending',
    summary: null,
    error: null,
    usage: null,
    startedAt: null,
    endedAt: null,
    waitingFor: null,
  };
}

function runId(entry: Entry, number: number): string {
  return `${entry.code}${String(number).padStart(4, '0')}`;
}

function blankRun(entry: Entry, number: number, startedAt: number, inputs: RunInfo['inputs']): RunInfo {
  const { detail } = entry;
  return {
    id: runId(entry, number),
    pipelineId: detail.id,
    kind: 'pipeline',
    number,
    status: 'running',
    runner: detail.settings.runner,
    agentId: detail.settings.agentId ?? 'claude',
    mode: detail.settings.mode,
    inputs,
    startedAt,
    endedAt: null,
    steps: detail.settings.runner === 'steps' ? detail.steps.map(newStep) : [],
    gates: [],
    requests: [],
    usage: { inputTokens: null, outputTokens: null, costUsd: null, durationMs: 0 },
    outputs: [],
    feedback: [],
    error: null,
    canResume: false,
    canUndo: false,
  };
}

/** The steps a run walks: the listed ones, or the coordinator's plan (the listed ones when it has none). */
function planOf(entry: Entry, runner: RunInfo['runner']): StepInfo[] {
  return runner === 'steps' || entry.plan.length === 0 ? entry.detail.steps : entry.plan;
}

function outputsOf(entry: Entry, run: RunInfo, first: boolean): OutputFile[] {
  const specs = planOf(entry, run.runner);
  const declared = specs
    .filter((spec) => run.steps.some((s) => s.id === spec.id && s.status === 'done'))
    .flatMap((spec) => spec.outputs)
    .map((path): OutputFile => ({ path, change: first ? 'added' : 'modified', declared: true, exists: true }));
  const extra = entry.extraChanges.map((path): OutputFile => ({ path, change: 'modified', declared: false, exists: true }));
  return [...declared, ...extra];
}

function joinPath(folder: string, relative: string): string {
  return `${folder}\\${relative.split('/').join('\\')}`;
}

type Ending =
  | { kind: 'completed' }
  | { kind: 'gate'; at: number }
  | { kind: 'permission'; at: number }
  | { kind: 'lock'; at: number; waitingFor: string }
  | { kind: 'failed'; at: number; error: string }
  | { kind: 'stopped'; at: number };

/** A run from history, finished or paused where `ending` says. */
function pastRun(
  entry: Entry,
  number: number,
  startedAt: number,
  ending: Ending,
  extra: { inputs?: RunInfo['inputs']; feedback?: Feedback[]; undone?: boolean; first?: boolean; runner?: RunInfo['runner'] } = {},
): RunInfo {
  const run = blankRun(entry, number, startedAt, extra.inputs ?? {});
  if (extra.runner) run.runner = extra.runner;
  const specs = planOf(entry, run.runner);
  const stop = ending.kind === 'completed' ? specs.length : ending.at;
  let clock = startedAt;
  run.steps = specs.slice(0, run.runner === 'steps' ? specs.length : stop + 1).map(newStep);
  for (const [index, spec] of specs.entries()) {
    const target = run.steps[index];
    if (!target) break;
    if (spec.gate && index <= stop && !(ending.kind === 'gate' && index === stop)) {
      run.gates.push({
        stepId: spec.id,
        spec: spec.gate,
        state: 'approved',
        comment: index === 2 && number % 2 === 0 ? 'Looks right.' : null,
        decidedAt: clock,
        byDashboard: false,
        estimate: null,
      });
    }
    if (index < stop) {
      const usage = usageFor(index, number, entry.scale);
      Object.assign(target, {
        status: 'done',
        summary: entry.summaries[spec.id] ?? null,
        usage,
        startedAt: clock,
        endedAt: clock + usage.durationMs,
      });
      clock += usage.durationMs;
    } else if (index === stop) {
      target.startedAt = clock;
      switch (ending.kind) {
        case 'gate':
          target.status = 'waiting';
          target.startedAt = null;
          run.gates.push({ stepId: spec.id, spec: spec.gate!, state: 'pending', comment: null, decidedAt: null, byDashboard: false, estimate: null });
          break;
        case 'permission':
          target.status = 'waiting';
          run.requests.push({
            type: 'permission',
            requestId: `${run.id}-${spec.id}-write`,
            stepId: spec.id,
            toolName: 'Write',
            kind: 'edit',
            title: `Write ${spec.outputs[0] ?? 'the result'}`,
            detail: `Create ${spec.outputs[0] ?? 'the result'} with this step's result.`,
            paths: [joinPath(entry.detail.folder, spec.outputs[0] ?? `${spec.id}.md`)],
          });
          break;
        case 'lock':
          target.status = 'waiting';
          target.waitingFor = ending.waitingFor;
          break;
        case 'failed':
          target.status = 'failed';
          target.error = ending.error;
          target.usage = usageFor(index, number, entry.scale * 0.4);
          target.endedAt = clock + target.usage.durationMs;
          clock = target.endedAt;
          break;
        case 'stopped':
          target.status = 'stopped';
          target.endedAt = clock + 9_000;
          clock = target.endedAt;
          break;
      }
    }
  }
  run.usage = total(run.steps);
  switch (ending.kind) {
    case 'completed':
      run.status = extra.undone ? 'undone' : 'completed';
      run.endedAt = clock;
      run.outputs = outputsOf(entry, run, extra.first ?? false);
      if (extra.undone) run.outputs = run.outputs.map((file) => (file.change === 'added' ? { ...file, exists: false } : file));
      break;
    case 'gate':
    case 'permission':
      run.status = 'waiting';
      break;
    case 'lock':
      run.status = 'running';
      break;
    case 'failed':
      run.status = 'failed';
      run.endedAt = clock;
      run.error = `Step “${specs[ending.at]?.title ?? ''}” failed.`;
      run.canResume = true;
      break;
    case 'stopped':
      run.status = 'stopped';
      run.endedAt = clock;
      run.canResume = true;
      break;
  }
  run.feedback = extra.feedback ?? [];
  return run;
}

/** Gives the pending gates of seeded runs their estimate, now that the history they're based on exists. */
function withGateEstimates(entry: Entry): Entry {
  const specs = (run: RunInfo) => planOf(entry, run.runner);
  for (const run of entry.runs) {
    for (const gate of run.gates) {
      if (gate.state !== 'pending') continue;
      const index = specs(run).findIndex((spec) => spec.id === gate.stepId);
      const done = entry.runs.filter((r) => r.status !== 'undone' && r.steps.some((s) => s.id === gate.stepId && s.status === 'done')).length;
      const base = usageFor(index, 0, entry.scale);
      gate.estimate = {
        basis: done > 0 ? 'sameVersion' : 'none',
        runs: Math.min(3, done),
        costUsd: done > 0 ? base.costUsd : null,
        tokens: done > 0 ? (base.inputTokens ?? 0) + (base.outputTokens ?? 0) : null,
        durationMs: done > 0 ? base.durationMs : null,
      };
    }
  }
  const latest = entry.runs[0];
  if (latest?.status === 'completed') latest.canUndo = true;
  entry.detail.lastRunAt = latest?.startedAt ?? null;
  return entry;
}

function sampleEntry(id: string, folder: string): Entry {
  const detail = pipeline(id, 'Sample pipeline', folder.split('\\').at(-1) ?? 'sample', {
    description: 'Three text-file steps with a gate before the last one.',
    inputs: [field('topic', 'text', 'Topic', { required: true, default: 'Tea', description: 'What the three steps write about.' })],
    steps: [
      step('ideas', 'Find ideas', { tier: 'fast', outputs: ['out/ideas.md'] }),
      step('draft', 'Write the draft', { tier: 'fast', outputs: ['out/draft.md'] }),
      step('publish', 'Publish the note', {
        tier: 'fast',
        gate: { kind: 'publish', label: 'Publish the note', cost: { amount: 0.1, currency: 'USD', per: null } },
        outputs: ['out/published.md'],
      }),
    ],
  });
  detail.folder = folder;
  return entry(detail, {
    summaries: { ideas: 'Listed 5 ideas.', draft: 'Drafted 180 words.', publish: 'Pretended to publish the note.' },
  });
}

// ---- Demo: one pipeline of each kind ----

function demoEntries(now: number): Entry[] {
  const newsletter = entry(
    pipeline('nwslttr1', 'Weekly newsletter', 'weekly-newsletter', {
      description: 'Researches a topic, drafts the issue and publishes it to the mailing list.',
      inputs: [
        field('topic', 'text', 'Topic', { required: true, default: 'Tea', description: "What this week's issue is about." }),
        field('audience', 'choice', 'Audience', { required: true, default: 'Customers', options: ['Customers', 'Team', 'Investors'] }),
        field('length', 'number', 'Length in words', { default: 300 }),
        field('links', 'toggle', 'Include links', { default: true }),
      ],
      steps: [
        step('ideas', 'Find ideas', { tier: 'fast', outputs: ['out/ideas.md'] }),
        step('draft', 'Write the draft', { outputs: ['out/draft.md'] }),
        step('publish', 'Publish the note', {
          tier: 'fast',
          gate: { kind: 'publish', label: 'Publish the issue to 1,240 subscribers', cost: { amount: 0.1, currency: 'USD', per: null } },
          outputs: ['out/published.md'],
        }),
      ],
    }),
    {
      summaries: {
        ideas: 'Found 8 angles on tea; picked the history of the tea clipper.',
        draft: 'Drafted 312 words with 3 links.',
        publish: 'Queued the issue for 1,240 subscribers.',
      },
      extraChanges: ['notes/sources.md'],
    },
  );
  const tea = { topic: 'Tea', audience: 'Customers', length: 300, links: true };
  newsletter.runs = [
    pastRun(newsletter, 12, now - 6 * minute, { kind: 'gate', at: 2 }, { inputs: tea }),
    pastRun(newsletter, 11, now - 2 * day, { kind: 'completed' }, {
      inputs: { ...tea, topic: 'Coffee' },
      feedback: [{ verdict: 'approve', comment: 'Good tone. Keep the links short.', at: now - 2 * day + 20 * minute }],
    }),
    pastRun(newsletter, 10, now - 9 * day, { kind: 'completed' }, { inputs: { ...tea, topic: 'Matcha' } }),
    pastRun(newsletter, 9, now - 16 * day, { kind: 'completed' }, { inputs: { ...tea, topic: 'Cocoa' }, undone: true }),
    pastRun(newsletter, 8, now - 23 * day, {
      kind: 'failed',
      at: 1,
      error: 'Claude Code stopped: the usage limit for this window was reached. Try again after it resets, or pick another agent for this pipeline.',
    }, { inputs: { ...tea, topic: 'Chai' } }),
  ];

  const support = entry(
    pipeline('support1', 'Support inbox triage', 'support-triage', {
      description: 'Sorts new support mail, drafts replies and sends them once you approve.',
      settings: { mode: 'manual' },
      inputs: [
        field('inbox', 'choice', 'Inbox', { required: true, default: 'support@', options: ['support@', 'billing@'] }),
        field('since', 'text', 'Since', { default: 'yesterday', description: 'How far back to read, in plain words.' }),
      ],
      steps: [
        step('sort', 'Sort new messages', { tier: 'fast', outputs: ['triage/sorted.md'] }),
        step('draft', 'Draft replies', { outputs: ['replies/drafts.md'] }),
        step('send', 'Send the replies', { tier: 'fast', gate: { kind: 'send', label: 'Send 14 replies', cost: null }, outputs: ['replies/sent.md'] }),
      ],
    }),
    { summaries: { sort: 'Sorted 23 messages: 14 need a reply.', draft: 'Drafted 14 replies.', send: 'Sent 14 replies.' } },
  );
  support.runs = [
    pastRun(support, 7, now - 2 * minute, { kind: 'permission', at: 1 }, { inputs: { inbox: 'support@', since: 'yesterday' } }),
    pastRun(support, 6, now - 1 * day, { kind: 'completed' }, { inputs: { inbox: 'support@', since: 'Monday' } }),
    pastRun(support, 5, now - 4 * day, { kind: 'completed' }, { inputs: { inbox: 'billing@', since: 'last week' } }),
  ];

  const photos = entry(
    pipeline('photos01', 'Product photos', 'product-photos', {
      description: 'Plans the shoot list, retouches the photos and uploads them to the shop.',
      settings: { mode: 'auto', agentId: 'opencode' },
      agents: [
        { name: 'shoot-list', description: 'Plans which photos each product needs.' },
        { name: 'retouch', description: 'Crops, levels and names the photos.' },
        { name: 'upload', description: 'Uploads the finished photos to the shop.' },
      ],
    }),
    {
      plan: [
        step('shoot-list', 'Plan the shoot list', { outputs: ['photos/shoot-list.md'] }),
        step('retouch', 'Retouch the photos', { outputs: ['photos/final/'] }),
        step('upload', 'Upload to the shop', {
          gate: { kind: 'publish', label: 'Upload 24 photos to the shop', cost: { amount: 4.5, currency: 'EUR', per: 'per upload batch' } },
          outputs: ['photos/uploaded.md'],
        }),
      ],
      summaries: { 'shoot-list': 'Planned 24 photos for 8 products.', retouch: 'Retouched 24 photos.', upload: 'Uploaded 24 photos.' },
    },
  );
  photos.runs = [
    pastRun(photos, 3, now - 3 * hour, {
      kind: 'failed',
      at: 1,
      error: "Retouch couldn't open IMG_0412.HEIC: the format isn't supported. Convert it to JPEG, then resume the run.",
    }, { runner: 'coordinator' }),
    pastRun(photos, 2, now - 6 * day, { kind: 'completed' }, { runner: 'coordinator' }),
    pastRun(photos, 1, now - 13 * day, { kind: 'completed' }, { runner: 'coordinator', first: true }),
  ];

  const social = entry(
    pipeline('socials1', 'Social posts', 'social-posts', {
      description: 'Writes the week’s posts, picks images and boosts the best one.',
      settings: { agentId: 'codex' },
      inputs: [
        field('theme', 'text', 'Theme', { required: true, default: 'Spring launch' }),
        field('channels', 'choice', 'Channels', { required: true, default: 'Both', options: ['LinkedIn', 'Bluesky', 'Both'] }),
      ],
      steps: [
        step('write', 'Write the posts', { outputs: ['posts/linkedin.md', 'posts/bluesky.md'] }),
        step('images', 'Pick images', { tier: 'fast', locks: ['gpu'], outputs: ['posts/images.md'] }),
        step('boost', 'Boost the best post', {
          tier: 'fast',
          gate: { kind: 'money', label: 'Boost the LinkedIn post', cost: { amount: 5, currency: 'EUR', per: 'per post' } },
          outputs: ['posts/boosted.md'],
        }),
      ],
    }),
    {
      summaries: {
        write: 'Wrote 2 posts: 186 and 240 characters.',
        images: 'Picked 3 images from the media folder.',
        boost: 'Boosted the LinkedIn post for 7 days.',
      },
      changed: ['images'],
      extraChanges: ['media/picked.txt'],
    },
  );
  const spring = { theme: 'Spring launch', channels: 'Both' };
  social.runs = [
    pastRun(social, 4, now - 1 * hour, { kind: 'completed' }, {
      inputs: spring,
      feedback: [
        { verdict: 'approve', comment: 'Ship these.', at: now - 40 * minute },
        { verdict: 'comment', comment: 'The LinkedIn one runs a little long. Aim for under 200 characters next time.', at: now - 35 * minute },
      ],
    }),
    pastRun(social, 3, now - 8 * day, { kind: 'completed' }, { inputs: { theme: 'Customer stories', channels: 'LinkedIn' } }),
    pastRun(social, 2, now - 15 * day, { kind: 'completed' }, { inputs: { theme: 'Hiring', channels: 'Both' } }),
    pastRun(social, 1, now - 22 * day, { kind: 'stopped', at: 1 }, { inputs: { theme: 'Hiring', channels: 'Both' } }),
  ];
  social.runs[0]!.outputs.push({ path: 'posts/draft-old.md', change: 'deleted', declared: false, exists: false });

  const report = entry(
    pipeline('qreport1', 'Quarterly report', 'quarterly-report', {
      description: 'Pulls the quarter’s numbers into a report with charts.',
      hasManifest: true,
      problems: [
        { file: 'pipeline.yaml', line: 12, message: 'Unknown key “step”. Did you mean “steps”?' },
        { file: 'agents/charts.md', line: 3, message: 'tier must be strong, standard or fast, not “quick”.' },
      ],
    }),
    {
      fix: {
        inputs: [field('quarter', 'choice', 'Quarter', { required: true, options: ['Q3 2026', 'Q4 2026'] })],
        steps: [
          step('numbers', 'Pull the numbers', { outputs: ['report/numbers.md'] }),
          step('charts', 'Draw the charts', { tier: 'fast', outputs: ['report/charts.md'] }),
        ],
        agents: [
          { name: 'numbers', description: 'Pull the numbers' },
          { name: 'charts', description: 'Draw the charts' },
        ],
      },
      summaries: { numbers: 'Pulled 412 rows from the finance export.', charts: 'Drew 4 charts.' },
    },
  );

  return [newsletter, support, photos, social, report].map(withGateEstimates);
}

function demoActivity(now: number): ActivityItem[] {
  return [
    { id: 'supp0007-draft', kind: 'step', agentId: 'claude', pipelineId: 'support1', label: 'Support inbox triage · draft', since: now - 90_000 },
  ];
}

// ---- Worst case: long names, many runs, failures, huge numbers ----

const longName =
  'Wiśniewska-Kowalczyk quarterly investor update with board-approved figures, translated into German, French and Japanese (draft for legal review)';
const longError =
  'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"},"request_id":"req_011CUqA9f8e7d6c5b4a4c3d8e2f1a0b9c8d7e6f"} The model is overloaded. Try again in a few minutes, or pick another model for the standard tier on OpenCode.';

function worstEntries(now: number): Entry[] {
  const titles = [
    'Collect every figure from the finance exports and reconcile them against the board pack',
    'Translate',
    'Draft the investor letter in the house style with the approved disclaimers',
    'Übersetzung ins Deutsche mit Fachbegriffen aus dem Glossar',
    'Traduction en français',
    '日本語への翻訳とレビュー',
    'Check every number against the source spreadsheet, cell by cell, and list differences',
    'Render the charts on the GPU',
    'Build the PDF',
    'Ask legal',
    'Write the summary for the board',
    'Send to 18,000 investors',
    'Archive',
    'Delete the working copies from the shared drive',
  ];
  const steps = titles.map((title, index) =>
    step(`step-${String(index + 1).padStart(2, '0')}-${title.toLowerCase().replace(/[^a-z]+/g, '-').slice(0, 24).replace(/-$/, '')}`, title, {
      tier: index % 3 === 0 ? 'strong' : 'standard',
      outputs: [`out/${String(index + 1).padStart(2, '0')}/${title.toLowerCase().replace(/[^a-z]+/g, '-').slice(0, 60)}.md`],
      locks: index === 7 ? ['gpu'] : [],
      gate:
        index === 11
          ? {
              kind: 'send',
              label: 'Send the investor letter to 18,000 recipients in 41 countries, including the confidential appendix for institutional holders',
              cost: { amount: 12345.678, currency: 'USD', per: 'per 10,000 recipients in the EU and the UK, billed monthly by the mailing provider' },
            }
          : index === 13
            ? { kind: 'delete', label: null, cost: null }
            : index === 9
              ? { kind: 'approval', label: 'Legal sign-off', cost: { amount: 1_250_000, currency: 'JPY', per: null } }
              : null,
    }),
  );
  const big = entry(
    pipeline('wrst0001', longName, 'wisniewska-kowalczyk-quarterly-investor-update-with-board-approved-figures', {
      description:
        'Collects the quarter’s figures from 14 finance exports, reconciles them, drafts the investor letter, translates it into three languages, renders the charts, gets legal sign-off and sends it to every investor on the list.',
      settings: { mode: 'manual', agentId: 'opencode' },
      inputs: [
        field('quarter', 'choice', 'Quarter', { required: true, options: ['Q1 2026', 'Q2 2026', 'Q3 2026', 'Q4 2026 (preliminary, before the audit closes)'] }),
        field('company', 'text', 'Company name as it appears on the letterhead, including the legal form', {
          required: true,
          default: 'Wiśniewska-Kowalczyk & Fitzgerald-Montgomery Industrial Holdings, Logistics and Precision Engineering Group GmbH & Co. KGaA',
          description: 'Used in the greeting, the footer and the legal disclaimer of every translation. Must match the commercial register exactly.',
        }),
        field('notes', 'longText', 'Notes for the writer', {
          description: 'Anything the letter must mention. Plain words are fine; the writer turns them into the house style.',
          default: 'Mention the new plant in Gdańsk.\nDon’t mention the delayed order from Osaka until legal clears it.\n\n\nKeep it under two pages.',
        }),
        field('recipients', 'number', 'Recipients', { required: true, default: 18000 }),
        field('threshold', 'number', 'Difference threshold', { description: 'In euros. Differences above it stop the run.' }),
        field('confidential', 'toggle', 'Include the confidential appendix for institutional holders and the board observers', { default: false }),
        field('j', 'text', 'J'),
        field('tone', 'choice', 'Tone', { options: ['Formal', 'Warm', 'Benachrichtigungseinstellungen-konform'] }),
      ],
      steps,
    }),
    {
      scale: 3000,
      summaries: Object.fromEntries(
        steps.map((s, index) => [
          s.id,
          index % 4 === 0
            ? `Reconciled 1,284,331 rows across 14 exports; 3 differences above the threshold in C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\Finance\\Q4\\exports\\very-long-folder-name-without-any-spaces-that-keeps-going\\ledger.xlsx`
            : index % 4 === 1
              ? 'OK'
              : `Wrote ${s.outputs[0]}.`,
        ]),
      ),
      changed: [steps[2]!.id],
      extraChanges: Array.from(
        { length: 46 },
        (_, i) => `archive/2026/q4/working-copies/very-long-folder-name-without-any-spaces-that-keeps-going/file-${String(i).padStart(3, '0')}-Übersicht.xlsx`,
      ),
      failAt: { stepId: steps[2]!.id, error: longError },
      code: 'wbig',
    },
  );
  const quarter = { quarter: 'Q4 2026 (preliminary, before the audit closes)', company: 'Wiśniewska-Kowalczyk', recipients: 18000, confidential: true };
  const history: RunInfo[] = [];
  for (let number = 239; number >= 1; number--) {
    // Worst-case steps take hours each, so older runs start far enough back to have ended by now.
    const at = now - (241 - number) * 5 * day;
    const kind = number % 11 === 0 ? 'failed' : number % 7 === 0 ? 'stopped' : 'completed';
    history.push(
      kind === 'failed'
        ? pastRun(big, number, at, { kind: 'failed', at: 6, error: longError }, { inputs: quarter })
        : kind === 'stopped'
          ? pastRun(big, number, at, { kind: 'stopped', at: 4 }, { inputs: quarter })
          : pastRun(big, number, at, { kind: 'completed' }, {
              inputs: quarter,
              undone: number % 5 === 0,
              feedback:
                number === 239
                  ? Array.from({ length: 12 }, (_, i) => ({
                      verdict: (['approve', 'reject', 'comment'] as const)[i % 3]!,
                      comment:
                        i % 2 === 0
                          ? 'The German translation uses „Geschäftsjahr“ where the glossary says „Wirtschaftsjahr“; the French one drops the disclaimer on page 2. Fix both before the next run, and keep the appendix out of the retail version.'
                          : null,
                      at: at + (i + 1) * hour,
                    }))
                  : [],
            }),
    );
  }
  big.runs = [pastRun(big, 240, now - 3 * day - 7 * hour, { kind: 'gate', at: 11 }, { inputs: quarter }), ...history];
  const latest = big.runs[0]!;
  latest.steps[3]!.status = 'failed';
  latest.steps[3]!.error = longError;
  latest.steps[4]!.summary = null;
  latest.requests.push({
    type: 'question',
    requestId: 'wrst0240-q',
    stepId: steps[11]!.id,
    questions: [
      {
        question: 'Which list should the letter go to? The CRM has two lists named “Investors” for C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\CRM.',
        header: 'List',
        multiSelect: false,
        options: [
          { label: 'Investors (18,000, updated yesterday)', description: 'The list the pipeline used last quarter.' },
          { label: 'Investors — OLD (do not use) [archived by legal] v12', description: null },
          { label: 'J', description: null },
        ],
      },
    ],
  });
  latest.outputs = Array.from({ length: 60 }, (_, i): OutputFile => ({
    path: `out/${String(i).padStart(2, '0')}/very-long-folder-name-without-any-spaces-that-keeps-going-and-going/übersicht-${i}.md`,
    change: (['added', 'modified', 'deleted', null] as const)[i % 4]!,
    declared: i % 2 === 0,
    exists: i % 4 !== 2,
  }));
  big.runs[1]!.outputs = latest.outputs;

  const broken = entry(
    pipeline('wrst0002', 'Broken pipeline with a very long list of problems that someone copied from an old repo', 'broken', {
      description: null,
      hasManifest: true,
      problems: Array.from({ length: 30 }, (_, i): PipelineProblem => ({
        file: i % 3 === 0 ? 'pipeline.yaml' : `agents/very-long-agent-file-name-without-any-spaces-${i}.md`,
        line: i % 4 === 0 ? null : i * 7 + 1,
        message:
          i % 5 === 0
            ? `Unknown key “${'x'.repeat(60)}”. Unknown keys are an error so typos show up; remove it or fix its spelling.`
            : `steps[${i}].gate.cost.currency must be a three-letter code such as USD or EUR, not “dollars”.`,
      })),
    }),
    { code: 'wbrk' },
  );

  const oneLetter = entry(pipeline('wrst0003', 'J', 'j', {
    steps: [step('only', 'J', { tier: 'fast' })],
  }), { summaries: { only: 'J' }, code: 'wone' });

  const japanese = entry(
    pipeline('wrst0004', '四半期レポートの自動作成と配信', 'shihanki', {
      description: '数値を集計し、グラフを作成して、取締役会に送信します。',
      settings: { mode: 'auto', agentId: 'antigravity' },
      steps: [step('collect', '数値の集計'), step('render', 'グラフの作成', { locks: ['gpu'] }), step('send', '送信')],
    }),
    { code: 'wjap' },
  );
  japanese.runs = [
    pastRun(japanese, 1, now - 26 * hour, {
      kind: 'lock',
      at: 1,
      waitingFor:
        'the gpu lock (used by Wiśniewska-Kowalczyk quarterly investor update with board-approved figures, translated into German, French and Japanese, run 240)',
    }),
  ];

  const arabic = entry(pipeline('wrst0005', 'تقرير المبيعات الأسبوعي', 'arabic', { steps: [step('write', 'كتابة التقرير')] }), {
    code: 'wara',
  });
  arabic.runs = [pastRun(arabic, 1, now - 400 * day, { kind: 'failed', at: 0, error: longError })];

  const filler = Array.from({ length: 19 }, (_, i) => {
    const filled = entry(
      pipeline(`wfil${String(i).padStart(4, '0')}`, `Client onboarding ${i + 6} for Fitzgerald-Montgomery Logistics`, `onboarding-${i}`, {
        description: i % 2 === 0 ? 'Sends the welcome pack, sets up the shared folder and books the kickoff call.' : null,
        settings: { mode: (['manual', 'acceptEdits', 'auto'] as const)[i % 3]!, agentId: (['claude', 'codex', null] as Array<AgentId | null>)[i % 3]! },
        steps: [step('welcome', 'Send the welcome pack', { gate: { kind: 'send', label: null, cost: null } })],
      }),
      { code: `wf${String(i).padStart(2, '0')}` },
    );
    if (i % 4 !== 3) {
      filled.runs = [
        pastRun(filled, 1000 + i, now - i * 37 * hour, i % 4 === 1 ? { kind: 'failed', at: 0, error: longError } : { kind: 'completed' }),
      ];
    }
    return filled;
  });

  return [big, broken, oneLetter, japanese, arabic, ...filler].map(withGateEstimates);
}

function worstActivity(now: number): ActivityItem[] {
  return Array.from({ length: 14 }, (_, i) => ({
    id: `worst-${i}`,
    kind: (['step', 'coordinator', 'chat', 'test'] as const)[i % 4]!,
    agentId: (['claude', 'codex', 'opencode', 'antigravity'] as const)[i % 4]!,
    pipelineId: i % 4 === 3 ? null : 'wrst0001',
    label: `${longName} · step-${String(i + 1).padStart(2, '0')}`,
    since: now - (i + 1) * 3 * day,
  }));
}
