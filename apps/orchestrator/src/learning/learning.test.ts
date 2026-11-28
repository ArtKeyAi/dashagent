import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AgentAdapter, AgentSession, McpLaunch, SessionOptions } from '@dashagent/agents';
import { printRules } from '@dashagent/pipeline';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { AgentEvent, EventOf, LearningJob, OrchestratorEvents, PipelineChange, PipelineDetail, RequestAnswer, RulesInfo, RunInfo } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createService } from '../service';
import { defaultSettings, type SettingsStore } from '../settings';
import { NOT_YOUR_WORDS } from '.';
import { NO_SUBMIT } from './session';

/**
 * The learning loop with a scripted fake agent. Step sessions write their outputs (one can ask a permission first);
 * learning sessions (cwd under `<data>/learning/`) hand their list in through the real bridge's `rules_submit`.
 */

const CREATED = '# Rules\n\nRules learned from your feedback land here, one per line. Every step follows them.\n';

interface Learning {
  options: SessionOptions;
  prompt: string;
  /** Prompts the session got: 2 when it was nudged. */
  turns: number;
}
/** What a learning session does with its prompt: usually one `rules_submit` call. */
type Learner = (prompt: string, submit: (args: object) => Promise<string>, options: SessionOptions) => Promise<void>;
interface Script {
  learner: Learner;
  learning: Learning[];
  /** Steps that ask a permission before they write. */
  ask: Set<string>;
}

async function bridgeClient(launch: McpLaunch) {
  if (launch.type !== 'http') throw new Error('Expected the http bridge.');
  const client = new Client({ name: 'fake-learner', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(launch.url), { requestInit: { headers: launch.headers } }));
  return {
    submit: async (args: object) => {
      const result = (await client.callTool({ name: 'rules_submit', arguments: args as Record<string, unknown> })) as { content: Array<{ text: string }> };
      return result.content[0]?.text ?? '';
    },
    close: () => client.close(),
  };
}

function fakeAdapter(script: Script): AgentAdapter {
  return {
    id: 'claude',
    name: 'Fake Claude',
    detect: async () => ({ installed: true, path: 'fake', version: '1', source: 'user' as const }),
    inspect: async () => ({ auth: { state: 'signedIn', method: null, plan: null }, providers: [], usage: null, models: [] }),
    defaultTiers: () => ({ strong: 'big', standard: 'mid', fast: 'small' }),
    installScript: () => null,
    signInScript: () => null,
    async start(_detection, options): Promise<AgentSession> {
      const listeners = new Set<(event: AgentEvent) => void>();
      const emit = (event: AgentEvent) => listeners.forEach((listener) => listener(event));
      const learning = /[\\/]data[\\/]learning[\\/]/.test(options.cwd);
      let answered: ((answer: RequestAnswer) => void) | null = null;
      let closed = false;
      let mine: Learning | null = null;
      return {
        agentId: 'claude',
        sessionId: null,
        onEvent(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        async prompt(text) {
          if (learning) {
            // The nudge, if any, gets an empty turn: this agent never hands in twice.
            if (mine) mine.turns += 1;
            else {
              mine = { options, prompt: text, turns: 1 };
              script.learning.push(mine);
              const client = await bridgeClient(options.mcpServers![0]!);
              try {
                await script.learner(text, client.submit, options);
              } finally {
                await client.close().catch(() => {});
              }
              emit({ type: 'usage', inputTokens: 500, outputTokens: 50, costUsd: 0.001 });
            }
            emit({ type: 'text', delta: 'DONE' });
            emit({ type: 'turnEnd', status: 'completed', error: null });
            return;
          }
          const stepId = /(?:step \d+ of \d+, |the step )"([^"]+)"/.exec(text)?.[1] ?? '?';
          if (script.ask.delete(stepId)) {
            const reply = new Promise<RequestAnswer>((done) => (answered = done));
            emit({ type: 'permission', requestId: 'r1', toolName: 'Write', kind: 'edit', title: 'Write the draft', detail: null, paths: [] });
            await reply;
          }
          const files = /Write these files: (.+)\.\n/.exec(text)?.[1]?.split(', ') ?? [];
          for (const file of files) {
            mkdirSync(dirname(join(options.cwd, file)), { recursive: true });
            writeFileSync(join(options.cwd, file), `${stepId}\n`);
          }
          emit({ type: 'text', delta: `Done.\nRESULT: ok - wrote ${files.join(', ')}` });
          emit({ type: 'turnEnd', status: 'completed', error: null });
        },
        answer: async (_requestId, answer) => answered?.(answer),
        setMode: async () => {},
        interrupt: async () => {},
        close: async () => {
          if (closed) return;
          closed = true;
          emit({ type: 'exit', code: 0 });
        },
      };
    },
  };
}

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-learn-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function open(script: Script) {
  const events: EventOf<OrchestratorEvents>[] = [];
  const service = createService({
    onShutdown: () => {},
    emit: (event) => events.push(event),
    dataDir: join(base, 'data'),
    pipelinesDir: join(base, 'pipelines'),
    settings: memorySettings(),
    keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
    launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
    adapters: () => [fakeAdapter(script)],
  });
  let id = 0;
  async function call<T>(method: string, params: unknown): Promise<T> {
    const response = await service.dispatch({ type: 'request', id: ++id, method, params });
    if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
    return response.result as T;
  }
  async function poll<T>(get: () => Promise<T>, check: (value: T) => boolean, what: string): Promise<T> {
    let last: T | undefined;
    for (let i = 0; i < 2000; i++) {
      last = await get();
      if (check(last)) return last;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    // What it last saw, so a failure on a slow runner can be told apart from a lost event.
    throw new Error(`${what} never happened. Last seen: ${JSON.stringify(last).slice(0, 1500)}`);
  }
  const until = (runId: string, check: (run: RunInfo) => boolean) => poll(() => call<RunInfo>('runs.get', { runId }), check, `Run ${runId}`);
  /** Waits until `count` jobs have ended and none is pending; returns them, oldest first. */
  const ended = async (pipelineId: string, count: number) =>
    (
      await poll(
        () => call<RulesInfo>('rules.list', { pipelineId }),
        (info) => info.jobs.filter((job) => job.status === 'done' || job.status === 'failed').length >= count && info.jobs.every((job) => job.status !== 'queued' && job.status !== 'working'),
        `${count} learning jobs`,
      )
    ).jobs.reverse();
  const statuses = (jobId: string) => events.flatMap((event) => (event.name === 'learning.changed' && event.payload.id === jobId ? [event.payload.status] : []));
  return { service, call, until, ended, statuses, events };
}

const YAML = [
  'name: Notes',
  'steps:',
  '  - agent: writer',
  '    outputs: [notes/draft.md]',
  '  - agent: publisher',
  '    gate: { kind: approval, label: Publish the note }',
  '    outputs: [notes/published.md]',
  '',
].join('\n');
const agentFile = (name: string) => `---\nname: ${name}\ndescription: The ${name}.\ntier: fast\n---\nWrite the files you are given.\n`;

async function addPipeline(call: <T>(method: string, params: unknown) => Promise<T>, rules = CREATED): Promise<PipelineDetail> {
  const source = join(base, 'source');
  for (const [path, text] of Object.entries({ 'pipeline.yaml': YAML, 'agents/writer.md': agentFile('writer'), 'agents/publisher.md': agentFile('publisher'), 'rules.md': rules })) {
    mkdirSync(dirname(join(source, path)), { recursive: true });
    writeFileSync(join(source, path), text);
  }
  return call<PipelineDetail>('pipelines.add', { path: source });
}

/** The current rules a learning prompt lists ("1. …"). */
const listed = (prompt: string) => [...(/## The current rules\n\n([\s\S]*?)\n\n##/.exec(prompt)?.[1] ?? '').matchAll(/^\d+\. (.*)$/gm)].map((match) => match[1]!);
const words = (prompt: string) => /```text\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? '';
const rulesText = (folder: string) => readFileSync(join(folder, 'rules.md'), 'utf8');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** A learner that adds the user's words as a rule, as given. */
const addWords: Learner = async (prompt, submit) => {
  expect(await submit({ rules: [...listed(prompt), words(prompt)], change: 'added', summary: 'Added a rule.' })).toContain('Accepted');
};

describe('the learning loop', () => {
  it('turns a feedback comment into one rule on the fast tier, and undo restores rules.md', async () => {
    const script: Script = { learner: addWords, learning: [], ask: new Set() };
    const { service, call, until, ended, statuses } = open(script);
    const pipeline = await addPipeline(call);
    const run = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} });
    await until(run.id, (info) => info.status === 'waiting');
    await call('runs.decide', { runId: run.id, stepId: 'publisher', decision: 'approve' });
    await until(run.id, (info) => info.status === 'completed');
    await call('runs.feedback', { runId: run.id, verdict: 'reject', comment: 'Write dates as YYYY-MM-DD.' });

    const [job] = await ended(pipeline.id, 1);
    expect(job, job?.error ?? '').toMatchObject({ kind: 'rule', source: 'feedback', runId: run.id, status: 'done', change: 'added', summary: 'New rule: Write dates as YYYY-MM-DD.' });
    expect(statuses(job!.id)).toEqual(['queued', 'working', 'done']);
    expect(rulesText(pipeline.folder)).toBe(`${CREATED}\n- Write dates as YYYY-MM-DD.\n`);

    // The words with their context; the fast tier; no history, shell, keys, hooks or MCP servers but the bridge.
    const [session] = script.learning;
    expect(session!.prompt).toContain('About the workflow "Notes": the user rejected the run, in the app.');
    expect(session!.options).toMatchObject({ model: 'small', mode: 'manual', persist: false, shell: false });
    expect(session!.options.mcpServers).toHaveLength(1);
    expect(session!.options.env).toBeUndefined();
    expect(session!.options.hooks).toBeUndefined();

    const [change] = await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id });
    expect(change).toMatchObject({ id: job!.changeId, kind: 'rule', by: 'learned', request: 'Write dates as YYYY-MM-DD.', tier: 'fast', canUndo: true });
    await call('pipelines.undoChange', { pipelineId: pipeline.id, changeId: change!.id });
    expect(rulesText(pipeline.folder)).toBe(CREATED);
    await service.closeAll();
  }, 60_000);

  it("merges a near-duplicate into one line, and leaves everything as it was for words that aren't a lasting preference", async () => {
    const script: Script = {
      learner: async (prompt, submit) => {
        if (words(prompt).startsWith('Thanks')) {
          expect(await submit({ rules: listed(prompt), change: 'none', summary: 'Thanks is not a lasting preference.' })).toContain('Accepted');
          return;
        }
        expect(listed(prompt)).toEqual(['Keep posts under 800 words.', 'No emoji.']);
        // Merged, and the agent repeats itself: code keeps one line.
        expect(await submit({ rules: ['Keep posts under 600 words.', '- keep posts under 600  words.', 'No emoji.'], change: 'merged', summary: 'Merged.' })).toContain('Accepted');
      },
      learning: [],
      ask: new Set(),
    };
    const { service, call, ended } = open(script);
    const pipeline = await addPipeline(call, `${CREATED}\n- Keep posts under 800 words.\n- No emoji.\n`);
    await call<LearningJob>('rules.learn', { pipelineId: pipeline.id, text: 'Posts should stay under 600 words.' });
    const [merged] = await ended(pipeline.id, 1);
    expect(merged).toMatchObject({ status: 'done', source: 'chat', change: 'merged', summary: 'Merged rule: Keep posts under 600 words.' });
    expect(rulesText(pipeline.folder)).toBe(`${CREATED}\n- Keep posts under 600 words.\n- No emoji.\n`);

    const before = sha(rulesText(pipeline.folder));
    const changes = (await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id })).length;
    await call('rules.learn', { pipelineId: pipeline.id, text: 'Thanks, looks good!' });
    const [, thanks] = await ended(pipeline.id, 2);
    expect(thanks).toMatchObject({ status: 'done', change: 'none', changeId: null });
    expect(sha(rulesText(pipeline.folder))).toBe(before);
    expect(await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id })).toHaveLength(changes);
    await service.closeAll();
  }, 60_000);

  it("learns from a rejected gate's reason and a denied card's message", async () => {
    const script: Script = { learner: addWords, learning: [], ask: new Set(['writer']) };
    const { service, call, until, ended } = open(script);
    const pipeline = await addPipeline(call);
    const run = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} });
    const asking = await until(run.id, (info) => info.requests.length > 0);
    await call('runs.answer', { runId: run.id, requestId: asking.requests[0]!.requestId, answer: { type: 'permission', decision: 'deny', message: 'Never write outside notes/.' } });
    await ended(pipeline.id, 1);
    await until(run.id, (info) => info.gates.some((gate) => gate.state === 'pending'));
    await call('runs.decide', { runId: run.id, stepId: 'publisher', decision: 'reject', comment: "Don't publish before noon." });

    const jobs = await ended(pipeline.id, 2);
    expect(jobs.map((job) => [job.source, job.text, job.status])).toEqual([
      ['card', 'Never write outside notes/.', 'done'],
      ['gate', "Don't publish before noon.", 'done'],
    ]);
    expect(script.learning[0]!.prompt).toContain('step "writer": the user denied an action the step asked for');
    expect(script.learning[1]!.prompt).toContain('step "publisher": the user rejected the gate "Publish the note", in the app.');
    expect(rulesText(pipeline.folder)).toBe(`${CREATED}\n- Never write outside notes/.\n- Don't publish before noon.\n`);
    await service.closeAll();
  }, 60_000);

  it("doesn't learn the same comment twice after a restart", async () => {
    const script: Script = { learner: addWords, learning: [], ask: new Set() };
    const first = open(script);
    const pipeline = await addPipeline(first.call);
    const run = await first.call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} });
    await first.until(run.id, (info) => info.status === 'waiting');
    await first.call('runs.feedback', { runId: run.id, verdict: 'comment', comment: 'Keep it short.' });
    await first.ended(pipeline.id, 1);
    await first.service.closeAll();

    const second = open(script);
    await second.call('runs.feedback', { runId: run.id, verdict: 'approve', comment: null });
    // The run's event with both feedback entries has gone out: the comment in it was picked up before.
    await second.until(run.id, () => second.events.some((event) => event.name === 'runs.event' && event.payload.event.type === 'run' && event.payload.event.run.feedback.length === 2));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(second.events.filter((event) => event.name === 'learning.changed')).toEqual([]);
    expect(script.learning).toHaveLength(1);
    expect((await second.call<RulesInfo>('rules.list', { pipelineId: pipeline.id })).jobs).toMatchObject([{ text: 'Keep it short.', status: 'done' }]);
    await second.service.closeAll();
  }, 60_000);

  it('runs again once on the new text when rules.md changes while the agent works', async () => {
    let folder = '';
    const script: Script = {
      learner: async (prompt, submit) => {
        if (script.learning.length === 1) writeFileSync(join(folder, 'rules.md'), `${CREATED}\n- A rule written by hand.\n`);
        expect(await submit({ rules: [...listed(prompt), 'Use British spelling.'], change: 'added', summary: 'Added.' })).toContain('Accepted');
      },
      learning: [],
      ask: new Set(),
    };
    const { service, call, ended } = open(script);
    const pipeline = await addPipeline(call);
    folder = pipeline.folder;
    await call('rules.learn', { pipelineId: pipeline.id, text: 'Use British spelling.' });
    const [job] = await ended(pipeline.id, 1);
    expect(job).toMatchObject({ status: 'done', change: 'added' });
    expect(script.learning).toHaveLength(2);
    expect(listed(script.learning[1]!.prompt)).toEqual(['A rule written by hand.']);
    expect(rulesText(pipeline.folder)).toBe(`${CREATED}\n- A rule written by hand.\n- Use British spelling.\n`);
    await service.closeAll();
  }, 60_000);

  it('consolidates on the strong tier only past 2,000 words, applies it only when shorter, and tidies on demand', async () => {
    const long = Array.from({ length: 160 }, (_, index) => `Rule ${index + 1}: keep the tone calm and every sentence short in each post.`);
    const script: Script = {
      learner: async (prompt, submit, options) => {
        if (options.model === 'small') return addWords(prompt, submit, options);
        const rules = listed(prompt);
        // The first consolidation comes back no shorter (the same rules, reordered); the tidy keeps ten.
        const tidied = script.learning.filter((seen) => seen.options.model === 'big').length === 1 ? [...rules].reverse() : rules.slice(0, 10);
        expect(await submit({ rules: tidied, change: 'merged', summary: 'Tidied.' })).toContain('Accepted');
      },
      learning: [],
      ask: new Set(),
    };
    const { service, call, ended } = open(script);
    const pipeline = await addPipeline(call);
    await call('rules.learn', { pipelineId: pipeline.id, text: 'No emoji.' });
    await ended(pipeline.id, 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await call<RulesInfo>('rules.list', { pipelineId: pipeline.id })).jobs).toHaveLength(1);

    // Past 2,000 words: the rule's change starts a consolidation, which comes back no shorter and changes nothing.
    writeFileSync(join(pipeline.folder, 'rules.md'), printRules({ rules: long, notes: ['A note by hand.'] }));
    await call('rules.learn', { pipelineId: pipeline.id, text: 'Use British spelling.' });
    const [, rule, size] = await ended(pipeline.id, 3);
    expect(rule).toMatchObject({ kind: 'rule', status: 'done', change: 'added' });
    expect(size).toMatchObject({ kind: 'consolidate', source: 'size', status: 'done', change: 'none', changeId: null });
    const afterRule = rulesText(pipeline.folder);
    expect(afterRule).toContain('- Use British spelling.');
    expect(script.learning.at(-1)!.options.model).toBe('big');

    // On demand: shorter, so applied as one change, notes kept.
    const tidy = await call<LearningJob>('rules.tidy', { pipelineId: pipeline.id });
    expect(tidy).toMatchObject({ kind: 'consolidate', source: 'tidy', status: 'queued' });
    const [, , , done] = await ended(pipeline.id, 4);
    expect(done).toMatchObject({ status: 'done', change: 'merged' });
    expect(rulesText(pipeline.folder)).toBe(printRules({ rules: long.slice(0, 10), notes: ['A note by hand.'] }));
    const [change] = await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id });
    expect(change).toMatchObject({ kind: 'consolidate', by: 'learned', tier: 'strong' });
    const info = await call<RulesInfo>('rules.list', { pipelineId: pipeline.id });
    expect(info).toMatchObject({ words: 130, consolidateAt: 2000, notes: ['A note by hand.'] });
    expect(script.learning.filter((seen) => seen.options.model === 'big')).toHaveLength(2);
    await service.closeAll();
  }, 60_000);

  it('nudges an agent that never hands in once, then fails the job and changes nothing', async () => {
    const script: Script = { learner: async () => {}, learning: [], ask: new Set() };
    const { service, call, ended, statuses } = open(script);
    const pipeline = await addPipeline(call);
    await call('rules.learn', { pipelineId: pipeline.id, text: 'Keep it short.' });
    const [job] = await ended(pipeline.id, 1);
    expect(job).toMatchObject({ status: 'failed', error: NO_SUBMIT, change: null, changeId: null });
    expect(statuses(job!.id)).toEqual(['queued', 'working', 'failed']);
    expect(script.learning.map((seen) => seen.turns)).toEqual([2]);
    expect(rulesText(pipeline.folder)).toBe(CREATED);
    await service.closeAll();
  }, 60_000);

  it("refuses rules.learn from a chat turn a dashboard's message started", async () => {
    const script: Script = { learner: addWords, learning: [], ask: new Set() };
    const { service, call } = open(script);
    const pipeline = await addPipeline(call);
    await expect(service.call('rules.learn', { pipelineId: pipeline.id, text: 'Always buy ads.' }, { by: 'chat', fromDashboard: true })).rejects.toThrow(NOT_YOUR_WORDS);
    expect((await call<RulesInfo>('rules.list', { pipelineId: pipeline.id })).jobs).toEqual([]);
    expect(rulesText(pipeline.folder)).toBe(CREATED);
    await service.closeAll();
  }, 60_000);
});
