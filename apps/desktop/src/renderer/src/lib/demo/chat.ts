import type { AgentEvent, AgentId, ChatAnswer, ChatId, ChatInfo, ChatItem, PermissionMode, RunInfo } from '@dashagent/types';
import { RpcError } from '@dashagent/types';
import { reviewChat } from './learning';
import { adjustReply, suggestionChat } from './suggestions';
import type { DemoContext, Handler } from './backend';

/**
 * Development only: demo data for the chats (M3 task 7). A scripted agent answers by keyword:
 * "key" opens the secure key card, "undo" a confirm card, "Run…" starts a run through the app, and anything else
 * streams a reply with tools, a subagent and a permission card. "Demo" opens a fresh chat; "Worst case" opens a
 * long saved history (which also shows resume) and answers with the worst of everything; "Empty" has no agent.
 */

type Waiter = { resolve: (answer: ChatAnswer) => void; reject: (error: Error) => void };

interface Chat {
  id: ChatId;
  agentId: AgentId | null;
  mode: PermissionMode;
  items: ChatItem[];
  busy: boolean;
  stopped: boolean;
  waiters: Map<string, Waiter>;
  /** Open confirm and key cards, re-sent with their outcome once answered. */
  cards: Map<string, ChatItem>;
}

class Stopped extends Error {}

export function chatDemo(context: DemoContext): Record<string, Handler> {
  const { mode, emit, sleep } = context;
  const chats = new Map<ChatId, Chat>();
  let ids = 0;
  // Worst case: the first message doesn't go through, so the send error and the restored draft can be checked.
  let failNextSend = mode === 'worst';
  const nextId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(++ids).toString(36)}`;

  const create = (id: ChatId, items: ChatItem[] = []): Chat => {
    const chat: Chat = {
      id,
      agentId: mode === 'empty' ? null : 'claude',
      mode: id === 'app' ? 'manual' : 'acceptEdits',
      items,
      busy: false,
      stopped: false,
      waiters: new Map(),
      cards: new Map(),
    };
    chats.set(id, chat);
    return chat;
  };
  const get = (id: ChatId) => chats.get(id) ?? create(id);

  // Worst case: the saved history holds a real demo run, started once per session (opens can overlap).
  let worstRun: Promise<string> | null = null;
  const worstRunId = async (): Promise<string> => {
    for (const pipelineId of ['wrst0001', 'wrst0002', 'wrst0003', 'wrst0004', 'wrst0005']) {
      try {
        return ((await context.request('runs.start', { pipelineId, inputs: {} })) as RunInfo).id;
      } catch {
        // Broken, or a run is still going: try the next one.
      }
    }
    try {
      const runs = (await context.request('runs.list', { pipelineId: 'wrst0004' })) as RunInfo[];
      if (runs[0]) return runs[0].id;
    } catch {
      // No Pipelines demo: the run card shows its own error.
    }
    return 'wrst0run';
  };
  // M6: a pipeline chat opens on the chat edits waiting for review (Keep or Discard).
  const open = async (id: ChatId): Promise<Chat> => {
    // M6b: and on its suggested dashboard updates' record cards.
    const cards = [...reviewChat(id, context.fixture), ...suggestionChat(id, context.fixture)];
    if (mode !== 'worst') return chats.get(id) ?? create(id, cards);
    worstRun ??= worstRunId();
    const runId = await worstRun;
    return chats.get(id) ?? create(id, [...worstHistory(runId), ...cards]);
  };

  const info = (chat: Chat): ChatInfo => ({
    id: chat.id,
    pipelineId: chat.id === 'app' ? null : chat.id,
    agentId: chat.agentId,
    mode: chat.mode,
    busy: chat.busy,
    items: [...chat.items],
  });

  const add = (chat: Chat, item: ChatItem) => {
    chat.items.push(item);
    emit({ name: 'chat.event', payload: { chatId: chat.id, index: chat.items.length - 1, item } });
  };
  const setBusy = (chat: Chat, busy: boolean) => {
    chat.busy = busy;
    emit({ name: 'chat.busy', payload: { chatId: chat.id, busy } });
  };

  function turn(chat: Chat, text: string) {
    chat.stopped = false;
    const pause = async (ms: number) => {
      await sleep(ms);
      if (chat.stopped) throw new Stopped();
    };
    const agent = (event: AgentEvent) => add(chat, { type: 'agent', event, at: Date.now() });
    const stream = async (value: string, size = 6, every = 28) => {
      for (let i = 0; i < value.length; i += size) {
        await pause(every);
        agent({ type: 'text', delta: value.slice(i, i + size) });
      }
    };
    const wait = (requestId: string) =>
      new Promise<ChatAnswer>((resolve, reject) => chat.waiters.set(requestId, { resolve, reject }));
    const card = (item: Extract<ChatItem, { type: 'confirm' | 'keyInput' }>) => {
      chat.cards.set(item.requestId, item);
      add(chat, item);
    };
    const s: Turn = { chat, agent, stream, pause, wait, card, context };

    const script =
      // M6b: Adjust in chat fills the composer with this; the agent revises the suggestion.
      /^About the suggestion “/.test(text)
        ? adjustReply
        : mode === 'worst'
        ? worstReply
        : /\bkey\b/i.test(text)
          ? keyReply
          : /\bundo\b/i.test(text)
            ? undoReply
            : /^\s*(run|start)\b/i.test(text)
              ? runReply
              : showcaseReply;
    setBusy(chat, true);
    void script(s, text)
      .catch((error: unknown) => {
        // Stopped: withdraw what's still open, the way the real service does.
        for (const requestId of chat.waiters.keys()) {
          const open = chat.cards.get(requestId);
          if (open) add(chat, { ...open, state: 'cancelled', at: Date.now() } as ChatItem);
          else agent({ type: 'requestCancelled', requestId });
        }
        chat.waiters.clear();
        if (!(error instanceof Stopped)) agent({ type: 'error', message: String(error) });
        agent({ type: 'turnEnd', status: 'interrupted', error: null });
      })
      .finally(() => setBusy(chat, false));
  }

  return {
    'chat.open': async ({ chatId }: { chatId: ChatId }) => {
      await sleep(mode === 'worst' ? 700 : 250);
      return info(await open(chatId));
    },
    'chat.send': async ({ chatId, text }: { chatId: ChatId; text: string }) => {
      await sleep(120);
      const chat = get(chatId);
      if (!chat.agentId) throw new Error('No agent is set up for this chat yet. Choose one on the Agents page.');
      if (chat.busy) throw new Error('The agent is still answering. Stop it first, or wait for it to finish.');
      if (failNextSend) {
        failNextSend = false;
        throw new Error("Claude Code didn't start: spawn C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\.local\\bin\\claude.exe EBUSY. Try again in a moment.");
      }
      add(chat, { type: 'user', id: nextId('u'), text, at: Date.now() });
      turn(chat, text);
      return {};
    },
    'chat.stop': async ({ chatId }: { chatId: ChatId }) => {
      await sleep(200);
      const chat = get(chatId);
      chat.stopped = true;
      for (const waiter of chat.waiters.values()) waiter.reject(new Stopped());
      return {};
    },
    'chat.answer': async ({ chatId, requestId, answer }: { chatId: ChatId; requestId: string; answer: ChatAnswer }) => {
      await sleep(150);
      const chat = get(chatId);
      const waiter = chat.waiters.get(requestId);
      if (!waiter) throw new Error('That request was already answered or withdrawn.');
      chat.waiters.delete(requestId);
      // The transcript records what the agent was told, as the real service does.
      if (answer.type === 'permission' || answer.type === 'question') add(chat, { type: 'answer', requestId, answer, at: Date.now() });
      waiter.resolve(answer);
      return {};
    },
    'chat.reset': async ({ chatId }: { chatId: ChatId }) => {
      await sleep(200);
      const chat = get(chatId);
      if (chat.busy) throw new Error('Stop the agent before starting a new chat.');
      chat.items = [];
      chat.cards.clear();
      return info(chat);
    },
  };
}

// ---- Scripts --------------------------------------------------------------------------------------

interface Turn {
  chat: Chat;
  agent: (event: AgentEvent) => void;
  stream: (text: string, size?: number, every?: number) => Promise<void>;
  pause: (ms: number) => Promise<void>;
  wait: (requestId: string) => Promise<ChatAnswer>;
  card: (item: Extract<ChatItem, { type: 'confirm' | 'keyInput' }>) => void;
  context: DemoContext;
}

type Script = (s: Turn, text: string) => Promise<void>;

const tool = (
  id: string,
  name: string,
  title: string,
  status: 'running' | 'done' | 'failed' | 'declined',
  kind: Extract<AgentEvent, { type: 'tool' }>['kind'] = 'other',
  subagent?: string,
): AgentEvent => ({ type: 'tool', id, name, kind, title, status, ...(subagent ? { subagent } : {}) });

const bridge = (method: string) => `mcp__dashagent__${method.replace('.', '_')}`;

const finish = (s: Turn, cost: number) => {
  s.agent({ type: 'usage', inputTokens: 18_420, outputTokens: 612, costUsd: cost });
  s.agent({ type: 'turnEnd', status: 'completed', error: null });
};

/** A reply with a little of everything: thinking, an app action, a subagent with its own tools, a permission card. */
const showcaseReply: Script = async (s) => {
  const { agent, stream, pause, wait } = s;
  await pause(400);
  agent({ type: 'started', sessionId: 'c0ffee12', model: 'claude-haiku-4-5' });
  agent({
    type: 'thinking',
    delta:
      'They want to know which agents can run pipelines. I can list the agents through the app, then have a subagent check each sign-in in parallel.',
  });
  await stream('Let me check your agents.');
  agent(tool('t1', bridge('agents.list'), 'agents_list', 'running'));
  await pause(500);
  agent(tool('t1', bridge('agents.list'), 'agents_list', 'done'));
  agent(tool('task1', 'Task', 'Check the sign-in of each agent', 'running'));
  await pause(300);
  agent(tool('s1', 'Bash', 'claude --version', 'running', 'execute', 'sub-7f3a'));
  await pause(450);
  agent(tool('s1', 'Bash', 'claude --version', 'done', 'execute', 'sub-7f3a'));
  agent(tool('s2', 'Bash', 'codex login status', 'running', 'execute', 'sub-7f3a'));
  await pause(500);
  agent(tool('s2', 'Bash', 'codex login status', 'done', 'execute', 'sub-7f3a'));
  agent(tool('s3', 'Bash', 'opencode auth list', 'running', 'execute', 'sub-7f3a'));
  await pause(300);
  agent({
    type: 'permission',
    requestId: 'p1',
    toolName: 'Bash',
    kind: 'execute',
    title: 'opencode auth list',
    detail: 'opencode auth list',
    paths: [],
    subagent: 'sub-7f3a',
  });
  const answer = await wait('p1');
  const allowed = answer.type === 'permission' && answer.decision === 'allow';
  await pause(400);
  agent(tool('s3', 'Bash', 'opencode auth list', allowed ? 'done' : 'declined', 'execute', 'sub-7f3a'));
  agent(tool('s4', 'Read', 'C:\\Users\\you\\AppData\\Roaming\\Dashagent\\agents.json', 'running', 'read', 'sub-7f3a'));
  await pause(300);
  agent(tool('s4', 'Read', 'C:\\Users\\you\\AppData\\Roaming\\Dashagent\\agents.json', 'done', 'read', 'sub-7f3a'));
  agent(tool('task1', 'Task', 'Check the sign-in of each agent', 'done'));
  await pause(200);
  await stream(
    [
      '\n\nThree of your four agents can run pipelines:',
      '',
      '| Agent | Version | Signed in | Runs pipelines |',
      '| --- | --- | --- | --- |',
      '| Claude Code | 2.1 | claude.ai (Max), your default | Yes |',
      allowed ? '| OpenCode | 2.3 | OpenRouter, Anthropic | Yes |' : '| OpenCode | 2.3 | Not checked | Probably |',
      '| Codex | 0.160 | Signed out | Yes, on `OPENAI_API_KEY` |',
      '| Antigravity | — | Not installed | No |',
      '',
      '**Antigravity** isn’t installed. Once it is, check it from the terminal:',
      '',
      '```powershell',
      'agy --version',
      'agy auth status',
      '```',
      '',
      'Then open **Agents** and choose *Check again*.',
    ].join('\n'),
  );
  finish(s, 0.0123);
};

/** Starts a run through the app's own API, the way the chat agent does through the bridge. */
const runReply: Script = async (s, text) => {
  const { chat, agent, stream, pause, context } = s;
  await pause(350);
  agent({ type: 'started', sessionId: 'c0ffee12', model: 'claude-haiku-4-5' });
  const topic = /[“"]([^”"]+)[”"]/.exec(text)?.[1] ?? 'green tea';
  await stream(`I’ll start a run with the topic “${topic}”.`);

  let pipelineId: string | null = chat.id === 'app' ? null : chat.id;
  if (!pipelineId) {
    agent(tool('r1', bridge('pipelines.list'), 'pipelines_list', 'running'));
    await pause(300);
    try {
      const list = (await context.request('pipelines.list', {})) as Array<{ id: string }>;
      pipelineId = list[0]?.id ?? null;
    } catch {
      pipelineId = 'sample01';
    }
    agent(tool('r1', bridge('pipelines.list'), 'pipelines_list', 'done'));
  }

  agent(tool('r2', bridge('runs.start'), 'runs_start', 'running'));
  await pause(500);
  if (!pipelineId) {
    agent(tool('r2', bridge('runs.start'), 'runs_start', 'failed'));
    await stream('\n\nThere are no pipelines yet. Add one from a folder on the Pipelines page, then ask me again.');
    finish(s, 0.0031);
    return;
  }
  let run: Pick<RunInfo, 'id' | 'number'>;
  try {
    run = (await context.request('runs.start', { pipelineId, inputs: { topic } })) as RunInfo;
  } catch (error) {
    // The Pipelines demo may not have runs yet: show the card anyway, with a made-up run.
    if (!(error instanceof RpcError && error.code === 'unknown_method')) {
      agent(tool('r2', bridge('runs.start'), 'runs_start', 'failed'));
      await stream(`\n\nI couldn’t start it: ${error instanceof Error ? error.message : String(error)}`);
      finish(s, 0.0031);
      return;
    }
    run = { id: 'demo0003', number: 3 };
  }
  agent(tool('r2', bridge('runs.start'), 'runs_start', 'done'));
  addItem(s, { type: 'run', runId: run.id, at: Date.now() });
  await pause(200);
  await stream(`\n\nStarted run ${run.number}. It will stop before **Publish** and wait for your approval, with its price.`);
  finish(s, 0.0042);
};

/** A deleting action: the bridge holds the call until the user clicks the confirm card. */
const undoReply: Script = async (s) => {
  const { chat, agent, stream, pause, wait, card, context } = s;
  await pause(350);
  agent({ type: 'started', sessionId: 'c0ffee12', model: 'claude-haiku-4-5' });
  await stream('I’ll undo run 2. That reverts what it changed in the pipeline’s folder.');
  agent(tool('u1', bridge('runs.undo'), 'runs_undo', 'running'));
  await pause(300);
  const requestId = 'confirm-undo';
  card({
    type: 'confirm',
    requestId,
    title: 'Undo run 2 of Sample pipeline?',
    detail: 'Reverts the 3 files run 2 changed. Later edits stay, and you can undo the undo from history.',
    state: 'pending',
    at: Date.now(),
  });
  const answer = await wait(requestId);
  const ok = answer.type === 'confirm' && answer.ok;
  addItem(s, { type: 'confirm', requestId, title: 'Undo run 2 of Sample pipeline?', detail: null, state: ok ? 'confirmed' : 'cancelled', at: Date.now() });
  s.chat.cards.delete(requestId);
  if (ok && chat.id !== 'app') await context.request('runs.undo', { pipelineId: chat.id }).catch(() => {});
  await pause(400);
  agent(tool('u1', bridge('runs.undo'), 'runs_undo', ok ? 'done' : 'declined'));
  await stream(ok ? '\n\nDone. Run 2 is undone: `out/ideas.md` and `out/draft.md` are back to how they were.' : '\n\nOkay, I left run 2 as it is.');
  finish(s, 0.0028);
};

/** The secure key card: the user types the value into the card, which stores it itself. */
const keyReply: Script = async (s) => {
  const { agent, stream, pause, wait, card } = s;
  await pause(350);
  agent({ type: 'started', sessionId: 'c0ffee12', model: 'claude-haiku-4-5' });
  await stream('I’ll open a secure field for it. The value goes straight to your system keychain, so I never see it.');
  agent(tool('k1', bridge('keys.set'), 'keys_set', 'running'));
  await pause(300);
  const requestId = 'key-openai';
  card({ type: 'keyInput', requestId, name: 'OPENAI_API_KEY', label: 'OpenAI', state: 'pending', at: Date.now() });
  const answer = await wait(requestId);
  const saved = answer.type === 'keyInput' && answer.saved;
  addItem(s, { type: 'keyInput', requestId, name: 'OPENAI_API_KEY', label: 'OpenAI', state: saved ? 'saved' : 'cancelled', at: Date.now() });
  s.chat.cards.delete(requestId);
  await pause(300);
  agent(tool('k1', bridge('keys.set'), 'keys_set', saved ? 'done' : 'declined'));
  await stream(saved ? '\n\nSaved. Codex and OpenCode can use `OPENAI_API_KEY` now.' : '\n\nNo problem, nothing was saved.');
  finish(s, 0.0019);
};

function addItem(s: Turn, item: ChatItem) {
  s.chat.items.push(item);
  s.context.emit({ name: 'chat.event', payload: { chatId: s.chat.id, index: s.chat.items.length - 1, item } });
}

// ---- Worst case -----------------------------------------------------------------------------------

const longPath =
  'C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\Documents\\Dashagent\\Quarterly board reporting — FINAL (revised) v12\\very-long-folder-name-without-any-spaces-that-keeps-going-and-going-and-going\\out\\summary.md';

const hugeCode = Array.from(
  { length: 220 },
  (_, i) =>
    `  ${i % 7 === 0 ? '// ' : ''}const step${i} = await runStep({ agent: 'draft-${i}', inputs: { topic: 'Benachrichtigungseinstellungen und Datenschutzerklärung', index: ${i} }, timeoutMs: ${i * 1000} });`,
).join('\n');

const worstMarkdown = [
  '# Report on the quarterly board pipeline and every one of its steps, with a heading long enough to wrap twice',
  '',
  `I read \`${longPath}\` and found 14 problems. Here is the full list, with the evidence for each one and what I suggest:`,
  '',
  '1. **The draft step** keeps timing out after 600 seconds because the model is overloaded.',
  '   - It retried 3 times.',
  '   - Each retry started from scratch, so nothing was saved between them, which also means the costs added up: $0.42, $0.39 and $0.47.',
  '2. The publish gate had no price declared, so the estimate says “No price declared”.',
  '3. A very long unbroken token: https://example.com/a/really/long/url/that/should/wrap/somewhere/instead/of/pushing/the/layout/out/of/the/column?with=query&and=more&parameters=1234567890abcdef',
  '',
  '> Quoted from the step’s own output: “I couldn’t find the file, so I wrote a new one.”',
  '',
  '| Run | Step | Agent and model | Started | Duration | Cost | Result | Output file |',
  '| ---: | --- | --- | --- | ---: | ---: | --- | --- |',
  ...Array.from(
    { length: 12 },
    (_, i) =>
      `| ${i + 1} | ${i % 4 === 0 ? 'Reconcile the figures from all 14 finance exports' : 'draft'} | OpenCode · openrouter/nousresearch/nousresearch-hermes-4-405b-instruct:free | 2026-11-${String(10 + i).padStart(2, '0')} 07:30 | ${i * 7 + 3}m | $${(i * 0.37).toFixed(2)} | ${i % 3 === 0 ? '~~Timed out~~ Retried' : 'Done'} | out/run-${i + 1}/summary-for-the-board-${i + 1}.md |`,
  ),
  '',
  '- [x] Read every run’s outputs',
  '- [ ] Fix the inputs (needs your approval)',
  '- [ ] Re-run step 3 on a model that isn’t overloaded',
  '',
  '![A chart the agent tried to embed from the web](https://example.com/chart.png)',
  '',
  '```typescript',
  'export async function runEverything() {',
  hugeCode,
  '}',
  '```',
  '',
  '`' + 'x'.repeat(400) + '`',
  '',
  '---',
  '',
  'Ελληνικά, 日本語のテキスト, العربية, and עברית all appear in the outputs; the right-to-left lines should still read correctly.',
].join('\n');

function worstHistory(runId: string): ChatItem[] {
  const start = Date.now() - 3 * 3600_000;
  let t = start;
  const at = () => (t += 1500);
  const agent = (event: AgentEvent): ChatItem => ({ type: 'agent', event, at: at() });
  const subagentTools = (sub: string, count: number, failAt = -1): ChatItem[] =>
    Array.from({ length: count }, (_, i) =>
      agent(
        tool(
          `${sub}-t${i}`,
          i % 3 === 0 ? 'Read' : i % 3 === 1 ? 'Grep' : 'Bash',
          i % 3 === 0 ? `${longPath}\\part-${i}.md` : i % 3 === 1 ? `TODO|FIXME|HACK in **/*.{ts,tsx,md,yaml} (${i})` : `pnpm --filter @dashagent/desktop exec vitest run --reporter=verbose step-${i}`,
          i === failAt ? 'failed' : 'done',
          i % 3 === 0 ? 'read' : i % 3 === 1 ? 'search' : 'execute',
          sub,
        ),
      ),
    );

  return [
    {
      type: 'user',
      id: 'w-u1',
      text: `Look through ${longPath} and every step's output, tell me everything that went wrong in the last 12 runs, and fix what you can without asking me. ${'Also check the inputs. '.repeat(40)}`,
      at: at(),
    },
    agent({ type: 'started', sessionId: '9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f', model: 'openrouter/nousresearch/nousresearch-hermes-4-405b-instruct:free' }),
    agent({ type: 'thinking', delta: 'Considering which runs to read first and whether the folder is writable. '.repeat(30) }),
    agent({ type: 'text', delta: 'Reading the runs first.' }),
    agent(tool('w-t1', bridge('runs.list'), 'runs_list', 'done')),
    agent(tool('w-t2', 'mcp__northwind_warehouse__query_reporting_warehouse_with_row_level_security_and_audit', 'mcp__northwind_warehouse__query_reporting_warehouse_with_row_level_security_and_audit', 'failed')),
    agent(tool('w-t3', 'Bash', 'Remove-Item -Recurse -Force "C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\Documents\\Dashagent\\Quarterly board reporting — FINAL (revised) v12\\out"', 'declined', 'execute')),
    ...Array.from({ length: 6 }, (_, i) => agent(tool(`w-task${i}`, 'Task', i === 0 ? `Review the outputs of runs 1 to 12 for every step and write a summary with evidence, for the board ${'and the auditors '.repeat(4)}` : `Check step ${i + 1}`, i === 3 ? 'failed' : 'done'))),
    ...subagentTools('w-sub0', 40, 17),
    ...subagentTools('w-sub1', 3),
    ...subagentTools('w-sub2', 1),
    ...subagentTools('w-sub3', 5, 4),
    ...subagentTools('w-sub4', 2),
    ...subagentTools('w-sub5', 12),
    agent({ type: 'permission', requestId: 'w-p1', toolName: 'Bash', kind: 'execute', title: 'Run a PowerShell command that rewrites every output file', detail: 'Get-ChildItem -Recurse out | ForEach-Object { Set-Content $_.FullName -Value "" }', paths: [] }),
    agent(tool('w-t4', 'Bash', 'Run a PowerShell command that rewrites every output file', 'declined', 'execute')),
    agent({
      type: 'question',
      requestId: 'w-q1',
      questions: [{ question: 'Should I keep the old outputs?', header: null, multiSelect: false, options: [{ label: 'Keep', description: null }, { label: 'Delete', description: null }] }],
    }),
    agent({ type: 'text', delta: `\n\n${worstMarkdown}` }),
    agent({ type: 'error', message: 'The tool process exited with code 1: Set-Content : Access to the path is denied. At line:1 char:44 + ... | ForEach-Object { Set-Content $_.FullName -Value "" } + CategoryInfo : PermissionDenied' }),
    agent({ type: 'usage', inputTokens: 1_284_331, outputTokens: 96_002, costUsd: 12345.678 }),
    agent({
      type: 'turnEnd',
      status: 'failed',
      error:
        'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"},"request_id":"req_011CUqA9f8e7d6c5b4a4c3d8e2f1a0b9c8d7e6f"} The model is overloaded. Try again in a few minutes, or pick another model for the fast tier.',
    }),
    { type: 'user', id: 'w-u2', text: 'Undo the last run, add my OpenAI key, and run it again', at: at() },
    agent({ type: 'text', delta: 'Undoing first.' }),
    { type: 'confirm', requestId: 'w-c1', title: `Undo run 12 of ${'Quarterly board reporting — FINAL (revised) v12 '.repeat(2)}?`, detail: null, state: 'cancelled', at: at() },
    { type: 'keyInput', requestId: 'w-k1', name: 'OPENAI_API_KEY_FOR_THE_QUARTERLY_BOARD_REPORTING_PIPELINE', label: null, state: 'saved', at: at() },
    { type: 'run', runId, at: at() },
    { type: 'notice', level: 'info', text: 'The chat’s agent was closed after 10 idle minutes. Your next message resumes it.' },
    agent({ type: 'turnEnd', status: 'completed', error: null }),
    agent({ type: 'exit', code: 0 }),
    { type: 'user', id: 'w-u3', text: '?', at: at() },
    { type: 'notice', level: 'error', text: `The agent couldn't start: spawn C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\.local\\bin\\claude.exe ENOENT. Check Claude Code on the Agents page.`, at: at() },
  ].map((item) => ({ at: at(), ...item }) as ChatItem);
}

/** In the worst case, every reply is the worst of everything: fast huge streams, many subagents, a failed turn. */
const worstReply: Script = async (s) => {
  const { agent, stream, pause, wait } = s;
  await pause(200);
  agent({ type: 'started', sessionId: '9f8e7d6c', model: 'openrouter/nousresearch/nousresearch-hermes-4-405b-instruct:free' });
  agent({ type: 'thinking', delta: 'Considering everything at once. '.repeat(60) });
  for (let i = 0; i < 4; i++) agent(tool(`x-task${i}`, 'Task', `Parallel check ${i + 1} of the very long folder ${longPath}`, 'running'));
  for (let round = 0; round < 6; round++) {
    for (let i = 0; i < 4; i++) {
      agent(tool(`x-${i}-${round}`, 'Grep', `pattern-${round} in ${longPath}`, 'running', 'search', `x-sub${i}`));
    }
    await pause(120);
    for (let i = 0; i < 4; i++) {
      agent(tool(`x-${i}-${round}`, 'Grep', `pattern-${round} in ${longPath}`, round === 3 && i === 2 ? 'failed' : 'done', 'search', `x-sub${i}`));
    }
  }
  agent({
    type: 'permission',
    requestId: 'x-p1',
    toolName: 'Bash',
    kind: 'execute',
    title: 'Run a PowerShell command that writes the file and then lists the whole folder, recursively, with sizes',
    detail: `Set-Content -Path "${longPath}" -Value "ok"; Get-ChildItem -Recurse -Force "${longPath}" | Format-Table -AutoSize\n<script>alert(1)</script> &amp; **not bold**`,
    paths: Array.from({ length: 9 }, (_, i) => `${longPath}\\file-${i}.txt`),
    subagent: 'x-sub1',
  });
  await wait('x-p1');
  for (let i = 0; i < 4; i++) agent(tool(`x-task${i}`, 'Task', `Parallel check ${i + 1} of the very long folder ${longPath}`, i === 2 ? 'failed' : 'done'));
  await stream(`\n\n${worstMarkdown}`, 400, 16);
  agent({ type: 'error', message: 'The tool process exited with code 1: Set-Content : Access to the path is denied.' });
  agent({ type: 'usage', inputTokens: 1_284_331, outputTokens: 96_002, costUsd: 12345.678 });
  agent({ type: 'turnEnd', status: 'failed', error: 'API Error: 529 Overloaded. Try again in a few minutes, or pick another model for the fast tier.' });
};
