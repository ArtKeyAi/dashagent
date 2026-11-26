import type { AgentEvent, DashboardFrameEvent, EditJob, GateState, PipelineChange, RecordAuthor, RunInfo, RunStep, Schedule, StepEstimate, StepInfo } from '@dashagent/types';
import type { SdkMethod, SdkParams, SdkResult } from '../src/protocol';
import { applyChange, collectionInfo, serp, viewsOn, type CollectionStore } from './records';
import { fileList, run, scenario, step, usage, type ScenarioName } from './scenarios';

const ALWAYS_ASK = ['money', 'publish', 'send', 'delete'];

/** The gate the app's approval sheet shows (`approvals.show`), with the run it's in. */
export interface SheetRequest {
  run: RunInfo;
  gate: GateState;
}

type Handlers = { [M in SdkMethod]: (params: SdkParams<M>) => SdkResult<M> | Promise<SdkResult<M>> };

/**
 * A fake orchestrator for the harness: answers every SDK call from the scenario's data and plays runs, tasks,
 * scripts, chat turns and parameter jobs with events, like the real one would.
 */
export function createFakeHost(
  name: ScenarioName,
  emit: (event: DashboardFrameEvent) => void,
  log: (line: string) => void,
  /** The host opens its approval sheet on a gate (the renderer does it in the app). */
  showSheet: (request: SheetRequest) => void = () => {},
) {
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

  const collection = (name: string): CollectionStore => {
    const found = data.collections.find((item) => item.info.name === name);
    if (!found) throw new Error(`This pipeline has no collection "${name}".`);
    return found;
  };

  /** A change to a collection, as a step, a script or the dashboard makes it; the frame hears `records`. */
  const change = (name: string, op: 'upsert' | 'delete', id: string, fields: Record<string, string | number | boolean | null>, by: RecordAuthor) => {
    const row = applyChange(collection(name), op, id, fields, Date.now(), by);
    emit({ type: 'records', collection: name });
    return row;
  };

  /** The steps a run of the workflow takes: one turned off (M6) is skipped, as the runner does. */
  const stepsOf = (workflow: string | null | undefined): StepInfo[] =>
    (data.pipeline.workflows?.find((w) => w.id === (workflow ?? 'default'))?.steps ?? data.pipeline.steps).filter((info) => info.enabled !== false);

  /** What a workflow's script step does to the records when it ends. */
  const effects = (r: RunInfo, stepId: string) => {
    const author: RecordAuthor = { kind: 'script', runId: r.id, stepId };
    if (stepId === 'send' && typeof r.inputs.url === 'string') change('backlinks', 'upsert', r.inputs.url, { url: r.inputs.url, status: 'pitched' }, author);
    if (stepId === 'rank-check') {
      const day = Number(r.inputs.day ?? 1);
      for (const { keyword, ranks } of serp) change('rankings', 'upsert', keyword, { keyword, rank: ranks[(day - 1) % ranks.length]! + Math.floor((day - 1) / ranks.length), day }, author);
    }
    if (stepId === 'publish' && typeof r.inputs.slug === 'string') change('posts', 'upsert', r.inputs.slug, { slug: r.inputs.slug, status: 'published', url: `http://127.0.0.1:47800/publish/${r.number}` }, author);
    if (stepId === 'check-views') {
      // As the SEO example's check-views script: each published post's views from the sink's stats, a little higher each time.
      checks += 1;
      for (const row of collection('posts').rows.filter((item) => item.fields.status === 'published')) {
        const before = typeof row.fields.views === 'number' ? row.fields.views : 0;
        change('posts', 'upsert', row.id, { views: before + viewsOn(1, 0.3 + (checks % 3) * 0.2) }, author);
      }
    }
  };
  let checks = 0;

  const putSchedule = (next: Schedule) => {
    data.schedules = data.schedules.some((item) => item.id === next.id) ? data.schedules.map((item) => (item.id === next.id ? next : item)) : [...data.schedules, next];
    emit({ type: 'changed', what: 'schedules' });
    return next;
  };
  const findSchedule = (scheduleId: string) => {
    const found = data.schedules.find((item) => item.id === scheduleId);
    if (!found) throw new Error("that schedule isn't one of this pipeline's.");
    return found;
  };

  /** Plays a pipeline run: each step works with a few tool lines, then the gated step waits for you. */
  const play = (r: RunInfo, index: number) => {
    const info = stepsOf(r.workflow)[index];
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
    later(info.script ? 900 : 2600, () => {
      turnEnd(r.id, info.id);
      const now = Date.now();
      effects(find(r.id), info.id);
      put(setStep(find(r.id), info.id, { status: 'done', endedAt: now, summary: `${info.title}: done.`, usage: usage(now - startedAt, info.script ? null : 0.012, info.script ? 0 : 4000) }));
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

  /** Decides a gate: the dashboard (approval gates only) or the app's sheet. */
  const decideGate = (runId: string, stepId: string, decision: 'approve' | 'reject', comment: string | undefined, byDashboard: boolean): RunInfo => {
    const current = find(runId);
    const gates = current.gates.map((g) => (g.stepId === stepId ? { ...g, state: decision === 'approve' ? ('approved' as const) : ('rejected' as const), comment: comment ?? null, decidedAt: Date.now(), byDashboard } : g));
    if (decision === 'reject') {
      const title = current.steps.find((s) => s.id === stepId)?.title ?? stepId;
      return put({ ...setStep({ ...current, gates }, stepId, { status: 'stopped' }), status: 'stopped', endedAt: Date.now(), error: `Rejected at “${title}”${comment ? `: ${comment}` : ''}` });
    }
    const approved = put({ ...current, gates, status: 'running' });
    const index = stepsOf(current.workflow).findIndex((info) => info.id === stepId);
    later(150, () => {
      const startedAt = Date.now();
      put(setStep(find(runId), stepId, { status: 'running', startedAt }));
      later(300, () => tool(runId, stepId, 'Talking to the fake sink'));
      later(1600, () => {
        turnEnd(runId, stepId);
        effects(find(runId), stepId);
        put(setStep(find(runId), stepId, { status: 'done', endedAt: Date.now(), summary: 'Done.', usage: usage(Date.now() - startedAt, 0.008) }));
        play(approved, index + 1);
      });
    });
    return approved;
  };

  const handlers: Handlers = {
    'pipeline.get': () => ({ ...data.pipeline, collections: data.collections.map(collectionInfo) }),
    'runs.list': ({ limit }) => data.runs.slice(0, limit ?? 50),
    'runs.get': ({ runId }) => find(runId),
    // Runs may overlap (M5b D12).
    'runs.start': ({ inputs, workflow, record }) => {
      const created = put(
        run({
          number: nextNumber(),
          status: 'running',
          startedAt: Date.now(),
          inputs,
          workflow: workflow ?? 'default',
          record: record ?? null,
          startedBy: 'dashboard',
          steps: stepsOf(workflow).map((info) => step(info)),
        }),
      );
      later(150, () => play(created, 0));
      return created;
    },
    'runs.task': ({ title, prompt, agents, maxTurns }) => {
      const created = oneStep('task', title, agents ? `Done with ${agents.length} subagents.` : 'Added 5 topics to data/topics.json.');
      if (!agents || agents.length === 0) return created;
      // A task with subagents: the orchestrator hands each one work by message, and they answer.
      const task = { title, instruction: prompt, agents, tier: null, maxTurns: maxTurns ?? 20 };
      const withTask = put({ ...find(created.id), task, messages: [], messageCount: 0, agentsUsed: [], turns: { used: 0, limit: task.maxTurns } });
      agents.slice(0, 3).forEach((agent, i) => {
        const message = (from: string, to: string, text: string) => {
          const current = find(withTask.id);
          const messages = [...(current.messages ?? []), { from, to, text, at: Date.now(), stepId: `${agent}-1` }];
          put({ ...current, messages, messageCount: messages.length, agentsUsed: [...new Set([...(current.agentsUsed ?? []), agent])], turns: { used: Math.ceil(messages.length / 2), limit: task.maxTurns } });
        };
        later(500 + i * 900, () => message('orchestrator', agent, `Your part of “${title}”: do what you do best, then report back in one line.`));
        later(900 + i * 900, () => message(agent, 'orchestrator', `${agent}: done.`));
      });
      return withTask;
    },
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
      const from = Math.max(0, stepsOf(current.workflow).findIndex((info) => current.steps.find((s) => s.id === info.id)?.status !== 'done'));
      later(150, () => play(resumed, from));
      return resumed;
    },
    'runs.decide': ({ runId, stepId, decision, comment }) => {
      const pending = find(runId).gates.find((g) => g.stepId === stepId && g.state === 'pending');
      if (!pending) throw new Error("runs.decide: that step isn't waiting for approval.");
      // As the orchestrator does (M5b D11): a dashboard can't decide an always-ask gate.
      if (ALWAYS_ASK.includes(pending.spec.kind)) throw new Error(`runs.decide: a ${pending.spec.kind} gate can't be decided from a dashboard. Approve this in the app's approval sheet.`);
      return decideGate(runId, stepId, decision, comment, true);
    },
    'approvals.show': ({ runId, stepId }) => {
      const current = find(runId);
      const gate = current.gates.find((g) => g.stepId === stepId && g.state === 'pending');
      if (!gate) throw new Error("approvals.show: that step isn't waiting for approval.");
      showSheet({ run: current, gate });
      log(`The app's approval sheet opened on “${gate.spec.label ?? stepId}”`);
      return {};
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
      data.pipeline.steps.filter((info) => info.enabled !== false).map(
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
    'records.collections': () => data.collections.map(collectionInfo),
    'records.list': ({ collection: name, where, limit, cursor }) => {
      const matching = collection(name)
        .rows.filter((row) => Object.entries(where ?? {}).every(([key, value]) => (row.fields[key] ?? null) === value))
        .sort((x, y) => y.updatedAt - x.updatedAt || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
      const from = cursor ? matching.findIndex((row) => row.id === cursor) + 1 : 0;
      const rows = matching.slice(from, from + (limit ?? 100));
      const next = from + rows.length < matching.length ? (rows.at(-1)?.id ?? null) : null;
      return { rows, next, total: matching.length };
    },
    'records.get': ({ collection: name, id }) => {
      const row = collection(name).rows.find((item) => item.id === id);
      if (!row) throw new Error(`There is no row ${id}.`);
      return row;
    },
    'records.upsert': ({ collection: name, id, fields }) => {
      const store = collection(name);
      const key = store.info.key ? fields[store.info.key] : undefined;
      const rowId = id ?? (key !== undefined && key !== null ? String(key) : `r${Date.now().toString(36)}`);
      return change(name, 'upsert', rowId, fields, { kind: 'dashboard', runId: null, stepId: null })!;
    },
    'records.delete': ({ collection: name, id }) => {
      change(name, 'delete', id, {}, { kind: 'dashboard', runId: null, stepId: null });
      return {};
    },
    'records.history': ({ collection: name, id, field, since, limit }) => {
      const picked = collection(name).history.flatMap((entry) => {
        if ((id !== undefined && entry.id !== id) || (since !== undefined && entry.at < since)) return [];
        if (field === undefined) return [entry];
        const changes = entry.changes.filter((item) => item.field === field);
        return changes.length > 0 ? [{ ...entry, changes }] : [];
      });
      return limit === undefined ? picked : picked.slice(-limit);
    },
    // M6: a dashboard proposes (off, waiting for you in the app), pauses any schedule and removes only its own.
    'schedules.list': () => data.schedules,
    'schedules.propose': ({ title, target, cron, timezone }) => {
      const workflow = data.pipeline.workflows?.find((item) => item.id === target.workflow);
      if (!workflow) throw new Error(`schedules.propose: this pipeline has no workflow "${target.workflow}".`);
      if (cron.trim().split(/\s+/).length !== 5) throw new Error(`The cron "${cron}" needs five fields.`);
      log(`The app asks you to turn on “${title ?? workflow.title}”`);
      return putSchedule({
        id: `sch${Date.now().toString(36).slice(-5)}`,
        pipelineId: data.pipeline.id,
        title: title ?? workflow.title,
        target: { workflow: target.workflow, inputs: target.inputs, record: target.record ?? null },
        cron,
        timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        on: false,
        preApproved: false,
        preApprovalPaused: false,
        createdBy: 'dashboard',
        proposal: 'pending',
        createdAt: Date.now(),
        nextFireAt: null,
        lastFireAt: null,
        lastRunId: null,
        problem: null,
        events: [],
      });
    },
    'schedules.pause': ({ scheduleId }) => putSchedule({ ...findSchedule(scheduleId), on: false, nextFireAt: null }),
    'schedules.remove': ({ scheduleId }) => {
      if (findSchedule(scheduleId).createdBy !== 'dashboard') throw new Error('schedules.remove: a dashboard removes only the schedules it proposed. Pause this one instead.');
      data.schedules = data.schedules.filter((item) => item.id !== scheduleId);
      emit({ type: 'changed', what: 'schedules' });
      return {};
    },
    'outcomes.get': ({ runId }) => ({ fields: data.outcomes, values: find(runId).outcome ?? {} }),
    'outcomes.set': ({ runId, values }) => {
      const current = find(runId);
      const unknown = Object.keys(values).filter((id) => !data.outcomes.some((field) => field.id === id));
      if (unknown.length > 0) throw new Error(`outcomes.set: Unknown field "${unknown[0]}".`);
      const outcome = { ...(current.outcome ?? {}) };
      for (const [id, value] of Object.entries(values)) {
        if (value === null) delete outcome[id];
        else outcome[id] = value;
      }
      if (data.collections.some((item) => item.info.name === 'outcomes')) {
        change('outcomes', 'upsert', runId, { ...values, ...(current.workflow ? { _workflow: current.workflow } : {}) }, { kind: 'dashboard', runId: null, stepId: null });
      }
      return put({ ...current, outcome: Object.keys(outcome).length > 0 ? outcome : null });
    },
    'rules.list': () => ({ rules: data.rules }),
  };

  return {
    job: () => job,
    /** The click in the app's approval sheet. */
    decideAsHost: (runId: string, stepId: string, decision: 'approve' | 'reject') => decideGate(runId, stepId, decision, undefined, false),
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
