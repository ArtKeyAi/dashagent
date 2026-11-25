import type { AgentEvent, DashboardFrameEvent, EditJob, PipelineChange, RunInfo, RunStep, StepEstimate } from '@dashagent/types';
import type { SdkMethod, SdkParams, SdkResult } from '../src/protocol';
import { fileList, run, scenario, step, usage, type ScenarioName } from './scenarios';

type Handlers = { [M in SdkMethod]: (params: SdkParams<M>) => SdkResult<M> | Promise<SdkResult<M>> };

/**
 * A fake orchestrator for the harness: answers every SDK call from the scenario's data and plays runs, tasks,
 * scripts, chat turns and parameter jobs with events, like the real one would.
 */
export function createFakeHost(name: ScenarioName, emit: (event: DashboardFrameEvent) => void, log: (line: string) => void) {
  const data = scenario(name);
  let job: EditJob | null = null;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const later = (ms: number, fn: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  };

  const find = (runId: string) => {
    const found = data.runs.find((r) => r.id === runId);
    if (!found) throw new Error(`No run ${runId} in this pipeline.`);
    return found;
  };

  const put = (next: RunInfo) => {
    const index = data.runs.findIndex((r) => r.id === next.id);
    if (index >= 0) data.runs[index] = next;
    else data.runs.unshift(next);
    emit({ type: 'run', run: next });
    return next;
  };

  const tool = (runId: string, stepId: string, title: string, status: 'running' | 'done' = 'running') =>
    emit({ type: 'step', runId, stepId, event: { type: 'tool', id: title, name: 'Tool', kind: 'other', title, status } satisfies AgentEvent });
  const turnEnd = (runId: string, stepId: string) => emit({ type: 'step', runId, stepId, event: { type: 'turnEnd', status: 'completed', error: null } });

  const setStep = (r: RunInfo, stepId: string, change: Partial<RunStep>): RunInfo => ({
    ...r,
    steps: r.steps.map((s) => (s.id === stepId ? { ...s, ...change } : s)),
  });

  const nextNumber = () => Math.max(0, ...data.runs.map((r) => r.number)) + 1;

  /** Plays a pipeline run: each step works with a few tool lines, then the gated step waits for you. */
  const play = (r: RunInfo, index: number) => {
    const info = data.pipeline.steps[index];
    if (!info) {
      const outputs = ['out/post.md', 'out/cover.svg'].map((path) => ({ path, change: 'modified' as const, declared: true, exists: true }));
      const done = put({ ...find(r.id), status: 'completed', endedAt: Date.now(), canUndo: true, outputs });
      log(`Run ${done.number} completed`);
      return;
    }
    let current = find(r.id);
    if (info.gate && !current.gates.some((g) => g.stepId === info.id)) {
      current = setStep(current, info.id, { status: 'waiting' });
      put({ ...current, status: 'waiting', gates: [...current.gates, { stepId: info.id, spec: info.gate, state: 'pending', comment: null, decidedAt: null, byDashboard: false, estimate: { basis: 'sameVersion', runs: 6, costUsd: 0.0084, tokens: 3100, durationMs: 21_000 } }] });
      return;
    }
    const startedAt = Date.now();
    put({ ...setStep(current, info.id, { status: 'running', startedAt }), status: 'running' });
    const lines = ['Reading the brief', `Searching for “${String(current.inputs.topic ?? 'the topic')}”`, 'Writing out/post.md'];
    lines.forEach((line, i) => later(700 * i + 200, () => tool(r.id, info.id, line)));
    later(2600, () => {
      turnEnd(r.id, info.id);
      const now = Date.now();
      put(setStep(find(r.id), info.id, { status: 'done', endedAt: now, summary: `${info.title}: done.`, usage: usage(now - startedAt, 0.012, 4000) }));
      play(r, index + 1);
    });
  };

  const oneStep = (kind: 'task' | 'script', title: string, summary: string, after?: () => void): RunInfo => {
    const stepId = kind;
    const created = put(
      run({ number: nextNumber(), kind, status: 'running', startedAt: Date.now(), steps: [step({ id: stepId, title }, { status: 'running', startedAt: Date.now() })] }),
    );
    if (kind === 'task') {
      later(300, () => tool(created.id, stepId, 'Reading data/topics.json'));
      later(1300, () => tool(created.id, stepId, 'Searching the web for local café topics'));
    }
    later(kind === 'task' ? 3200 : 1500, () => {
      turnEnd(created.id, stepId);
      const now = Date.now();
      const current = find(created.id);
      put({
        ...setStep(current, stepId, { status: 'done', endedAt: now, summary, usage: usage(now - current.startedAt, kind === 'task' ? 0.0187 : null) }),
        status: 'completed',
        endedAt: now,
        usage: usage(now - current.startedAt, kind === 'task' ? 0.0187 : null),
      });
      after?.();
    });
    return created;
  };

  const handlers: Handlers = {
    'pipeline.get': () => data.pipeline,
    'runs.list': ({ limit }) => data.runs.slice(0, limit ?? 50),
    'runs.get': ({ runId }) => find(runId),
    'runs.start': ({ inputs }) => {
      if (data.runs.some((r) => r.kind === 'pipeline' && (r.status === 'running' || r.status === 'waiting'))) throw new Error('A run of this pipeline is still going.');
      const created = put(
        run({ number: nextNumber(), status: 'running', startedAt: Date.now(), inputs, steps: data.pipeline.steps.map((info) => step(info)) }),
      );
      later(150, () => play(created, 0));
      return created;
    },
    'runs.task': ({ title }) => oneStep('task', title, 'Added 5 topics to data/topics.json.'),
    'runs.script': ({ path }) => {
      if (!data.pipeline.scripts.includes(path)) throw new Error(`${path} isn't a script of this pipeline.`);
      return oneStep('script', path, 'Checked 221 backlinks: 219 live, 2 lost.', () => {
        const rows = JSON.parse(data.files.get('data/backlinks.json') ?? '[]') as Array<{ backlinks: number }>;
        const today = new Date().toISOString().slice(0, 10);
        rows.push({ id: `${today}-${rows.length}`, updatedAt: new Date().toISOString(), date: today, backlinks: (rows.at(-1)?.backlinks ?? 1000) + 9, lost: 2 } as never);
        data.files.set('data/backlinks.json', `${JSON.stringify(rows, null, 2)}\n`);
        emit({ type: 'changed', what: 'files' });
      });
    },
    'runs.stop': ({ runId }) => {
      const current = find(runId);
      return put({ ...current, status: 'stopped', endedAt: Date.now(), steps: current.steps.map((s) => (s.status === 'running' || s.status === 'waiting' || s.status === 'pending' ? { ...s, status: 'stopped' } : s)) });
    },
    'runs.resume': ({ runId }) => {
      const current = find(runId);
      const resumed = put({ ...current, status: 'running', canResume: false, error: null, endedAt: null });
      const from = Math.max(0, data.pipeline.steps.findIndex((info) => current.steps.find((s) => s.id === info.id)?.status !== 'done'));
      later(150, () => play(resumed, from));
      return resumed;
    },
    'runs.decide': ({ runId, stepId, decision, comment }) => {
      const current = find(runId);
      const gates = current.gates.map((g) => (g.stepId === stepId ? { ...g, state: decision === 'approve' ? ('approved' as const) : ('rejected' as const), comment: comment ?? null, decidedAt: Date.now(), byDashboard: true } : g));
      if (decision === 'reject') {
        const title = current.steps.find((s) => s.id === stepId)?.title ?? stepId;
        return put({ ...setStep({ ...current, gates }, stepId, { status: 'stopped' }), status: 'stopped', endedAt: Date.now(), error: `Rejected at “${title}”${comment ? `: ${comment}` : ''}` });
      }
      const approved = put({ ...current, gates, status: 'running' });
      const index = data.pipeline.steps.findIndex((info) => info.id === stepId);
      later(150, () => {
        const startedAt = Date.now();
        put(setStep(find(runId), stepId, { status: 'running', startedAt }));
        later(300, () => tool(runId, stepId, 'Publishing to the blog'));
        later(1600, () => {
          turnEnd(runId, stepId);
          put(setStep(find(runId), stepId, { status: 'done', endedAt: Date.now(), summary: 'Published.', usage: usage(Date.now() - startedAt, 0.008) }));
          play(approved, index + 1);
        });
      });
      return approved;
    },
    'runs.answer': ({ runId, requestId }) => {
      const current = find(runId);
      put({ ...current, requests: current.requests.filter((r) => r.requestId !== requestId) });
      return {};
    },
    'runs.feedback': ({ runId, verdict, comment }) => {
      const current = find(runId);
      return put({ ...current, feedback: [...current.feedback, { verdict, comment, at: Date.now() }] });
    },
    'runs.undo': () => {
      const last = data.runs.find((r) => r.canUndo);
      if (!last) throw new Error('There is no run to undo.');
      return put({ ...last, status: 'undone', canUndo: false });
    },
    'runs.estimate': () =>
      data.pipeline.steps.map(
        (info, index): StepEstimate => ({
          stepId: info.id,
          estimate: { basis: data.runs.length > 0 ? 'sameVersion' : 'none', runs: 6, costUsd: [0.0218, 0.0467, 0.0081][index] ?? 0.01, tokens: null, durationMs: [50_000, 99_000, 20_000][index] ?? 30_000 },
          price: info.gate?.cost ?? null,
        }),
      ),
    'files.list': ({ glob }) => {
      const files = fileList(data.files);
      if (!glob) return files;
      const pattern = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`);
      return files.filter((file) => pattern.test(file.path));
    },
    'files.read': ({ path }) => {
      const text = data.files.get(path);
      if (text === undefined) throw new Error(`${path} doesn't exist.`);
      return { path, text, truncated: false, size: text.length };
    },
    'files.write': ({ path, text }) => {
      data.files.set(path, text);
      emit({ type: 'changed', what: 'files' });
      return { path, size: text.length, modifiedAt: Date.now() };
    },
    'files.delete': ({ path }) => {
      data.files.delete(path);
      emit({ type: 'changed', what: 'files' });
      return {};
    },
    'files.open': ({ path }) => {
      log(`Open ${path}`);
      return {};
    },
    'files.reveal': ({ path }) => {
      log(`Show ${path} in its folder`);
      return {};
    },
    'net.fetch': ({ url }) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, ok: true }), truncated: false }),
    'parameters.get': () => ({ fields: data.pipeline.parameters, values: data.parameterValues }),
    'parameters.save': ({ values }) => {
      if (job?.status === 'working') throw new Error('Another change to this pipeline is being made.');
      const started: EditJob = { id: 'job00001', pipelineId: data.pipeline.id, kind: 'parameters', status: 'working', request: 'Parameters', agentId: 'claude', tier: 'fast', progress: ['Reading preferences.md'], startedAt: Date.now(), endedAt: null, error: null, changeId: null, fellBack: false, usage: null };
      job = started;
      data.parameterValues = values;
      emit({ type: 'changed', what: 'parameters' });
      ['Reading agents/writer.md', 'Updating the voice in agents/writer.md', 'Checking the pipeline still loads'].forEach((line, i) =>
        later(900 * (i + 1), () => {
          job = { ...job!, progress: [...job!.progress, line] };
          emit({ type: 'job', job });
        }),
      );
      later(3600, () => {
        const change: PipelineChange = { id: `chg${Date.now().toString().slice(-5)}`, kind: 'parameters', summary: 'The writer now follows the new voice and posting rhythm.', request: 'Parameters', files: [{ path: 'preferences.md', change: 'modified' }, { path: 'agents/writer.md', change: 'modified' }], at: Date.now(), agentId: 'claude', tier: 'fast', usage: usage(3600, 0.0092), undone: false, canUndo: true };
        data.changes = [change, ...data.changes.map((c) => ({ ...c, canUndo: false }))];
        job = { ...job!, status: 'done', endedAt: Date.now(), changeId: change.id };
        emit({ type: 'job', job });
        emit({ type: 'changed', what: 'changes' });
      });
      return started;
    },
    'changes.list': () => data.changes,
    'changes.undo': () => {
      const index = data.changes.findIndex((c) => c.canUndo);
      if (index < 0) throw new Error('There is no change to undo.');
      const undone = { ...data.changes[index]!, undone: true, canUndo: false };
      data.changes[index] = undone;
      const older = data.changes.findIndex((c, i) => i > index && !c.undone);
      if (older >= 0) data.changes[older] = { ...data.changes[older]!, canUndo: true };
      emit({ type: 'changed', what: 'changes' });
      emit({ type: 'changed', what: 'parameters' });
      return undone;
    },
    'chat.get': () => data.chat,
    'chat.send': ({ text }) => {
      const say = (item: (typeof data.chat.items)[number]) => {
        data.chat = { ...data.chat, items: [...data.chat.items, item] };
        emit({ type: 'chat', item });
      };
      say({ type: 'user', id: `u${Date.now()}`, text, at: Date.now() });
      data.chat = { ...data.chat, busy: true };
      emit({ type: 'chatBusy', busy: true });
      later(400, () => say({ type: 'agent', event: { type: 'tool', id: 'tl', name: 'Read', kind: 'read', title: 'Reading data/backlink-sources.json', status: 'running' }, at: Date.now() }));
      const reply = 'Done. I found **three** local sites that link to competitors but not to you yet:\n\n- localbiz.news\n- townhall.org\n- brewmag.com\n\nI added them to `data/outreach.json` so the next run can pitch them.';
      reply.match(/.{1,24}/gs)?.forEach((chunk, i) => later(900 + i * 90, () => say({ type: 'agent', event: { type: 'text', delta: chunk }, at: Date.now() })));
      later(900 + 90 * 14, () => {
        say({ type: 'agent', event: { type: 'turnEnd', status: 'completed', error: null }, at: Date.now() });
        data.chat = { ...data.chat, busy: false };
        emit({ type: 'chatBusy', busy: false });
      });
      return {};
    },
    // M5b calls: placeholders until the harness gets record data (M5b task 6).
    'approvals.show': () => ({}),
    'records.collections': () => [],
    'records.list': () => ({ rows: [], next: null, total: 0 }),
    'records.get': ({ id }) => {
      throw new Error(`There is no row ${id}.`);
    },
    'records.upsert': ({ id, fields }) => ({
      id: id ?? `r${Date.now()}`,
      fields,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      by: { kind: 'dashboard', runId: null, stepId: null },
    }),
    'records.delete': () => ({}),
    'records.history': () => [],
  };

  return {
    job: () => job,
    async handle(method: SdkMethod, params: unknown): Promise<unknown> {
      // Answered on a later task, like the real round trip (not a timer: a hidden harness tab throttles timers).
      await new Promise((resolve) => queueMicrotask(() => resolve(null)));
      return (handlers[method] as (params: unknown) => unknown)(params);
    },
    /** Plays a coordinator run: the coordinator plans, then adds steps one at a time. */
    coordinatorRun() {
      const created = put(run({ number: nextNumber(), runner: 'coordinator', status: 'running', startedAt: Date.now(), steps: [] }));
      const lead = (title: string) => tool(created.id, 'coordinator', title);
      lead('Planning the first step');
      const add = (id: string, title: string, at: number) => {
        later(at, () => {
          lead(`Running ${id}`);
          put(find(created.id).steps.some((s) => s.id === id) ? find(created.id) : { ...find(created.id), steps: [...find(created.id).steps, step({ id, title }, { status: 'running', startedAt: Date.now() })] });
          later(500, () => tool(created.id, id, `${id === 'researcher' ? 'Searching' : 'Writing'} for “cold brew menus”`));
        });
        later(at + 2200, () => {
          turnEnd(created.id, id);
          put(setStep(find(created.id), id, { status: 'done', endedAt: Date.now(), summary: `${title}: done.` }));
          lead('Deciding what to do next');
        });
      };
      add('researcher', 'researcher: find what people search for', 1200);
      add('writer', 'writer: draft the post', 4000);
      later(7000, () => {
        turnEnd(created.id, 'coordinator');
        put({ ...find(created.id), status: 'completed', endedAt: Date.now() });
      });
    },
    dispose() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },
  };
}
