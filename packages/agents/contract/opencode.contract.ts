import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { AgentEvent, DownloadProgress } from '@dashagent/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdapterContext, AgentSession, Detection } from '../src/adapter';
import { createOpenCodeAdapter, launch, privateBinary, sha256File } from '../src/opencode';

/**
 * Live contract for the OpenCode adapter. Run by hand:
 *   pnpm --filter @dashagent/agents contract opencode
 * Environment:
 *   OPENCODE_CONTRACT_DIR  scratch folder (default: <tmp>/dashagent-contract/opencode)
 *   OPENCODE_CONTRACT_ZIP  an already verified opencode-<os>-<arch> release archive, served to `install`
 *                          through the fetch seam instead of downloading it again
 *   OPENCODE_CONTRACT_DRY  "1" runs the user-profile checks on the private copy against a local stub model
 *   OPENCODE_CONTRACT_BIN  the private binary for the dry run (default: the contract's own private copy)
 * The user-profile checks spend 8 prompts on a free model and delete their sessions afterwards.
 */

const DIR = process.env['OPENCODE_CONTRACT_DIR'] ?? join(tmpdir(), 'dashagent-contract', 'opencode');
const ZIP = process.env['OPENCODE_CONTRACT_ZIP'];
const DRY = process.env['OPENCODE_CONTRACT_DRY'] === '1';
const FREE_MODEL = 'opencode-go/hy4-flash-free';
const FAKE_KEY = 'sk-or-dashagent-fake-0000';
const SESSIONS_FILE = join(DIR, 'sessions.txt');
let promptsSent = 0;

function hashUserConfig(): Record<string, string> {
  const root = join(homedir(), '.config', 'opencode');
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) out[file] = createHash('sha256').update(readFileSync(file)).digest('hex');
    }
  };
  walk(root);
  return out;
}

function workDir(name: string): string {
  const dir = join(DIR, 'work', name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Collects a session's events and lets a check wait for one. */
function watch(session: AgentSession) {
  const events: AgentEvent[] = [];
  const waiters: { test: (event: AgentEvent) => boolean; resolve: (event: AgentEvent) => void }[] = [];
  session.onEvent((event) => {
    events.push(event);
    if (event.type === 'started' && event.sessionId && !DRY) appendFileSync(SESSIONS_FILE, `${event.sessionId}\n`);
    for (const waiter of [...waiters]) {
      if (waiter.test(event)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(event);
      }
    }
  });
  const of = <T extends AgentEvent['type']>(type: T) => events.filter((event): event is Extract<AgentEvent, { type: T }> => event.type === type);
  return {
    events,
    of,
    text: () => of('text').map((event) => event.delta).join(''),
    /** The next event of this type from now on. */
    next<T extends AgentEvent['type']>(type: T, ms = 120_000): Promise<Extract<AgentEvent, { type: T }>> {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`No ${type} event within ${ms} ms.`)), ms);
        waiters.push({ test: (event) => event.type === type, resolve: (event) => (clearTimeout(timer), resolve(event as Extract<AgentEvent, { type: T }>)) });
      });
    },
  };
}

function prompt(session: AgentSession, text: string): Promise<void> {
  promptsSent += 1;
  if (!DRY && promptsSent > 15) throw new Error('Prompt budget (15) used up.');
  return session.prompt(text);
}

/** Answers asks: allow only the expected file or command, deny anything else with a note. */
function autoAnswer(session: AgentSession, log: ReturnType<typeof watch>, allowed: (event: Extract<AgentEvent, { type: 'permission' }>) => boolean) {
  session.onEvent((event) => {
    if (event.type !== 'permission') return;
    const ok = allowed(event);
    void session.answer(event.requestId, ok ? { type: 'permission', decision: 'allow' } : { type: 'permission', decision: 'deny', message: 'Not allowed in this test; answer in text.' });
  });
  return log;
}

// A local OpenAI-compatible stub for the dry run: follows the same plain-language prompts a model would.
let stub: Server | null = null;
async function startStub(): Promise<number> {
  stub = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const json = JSON.parse(body || '{}') as { messages?: { role: string; content: unknown }[] };
      const messages = json.messages ?? [];
      const text = (message: { content: unknown } | undefined) => (typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content ?? ''));
      let last = messages.length - 1;
      while (last >= 0 && messages[last]?.role !== 'user') last--;
      const user = text(messages[last]);
      const results = messages.slice(last + 1).filter((message) => message.role === 'tool').length;
      const file = /named (\S+?\.txt)/.exec(user)?.[1];
      const content = /exactly the text: (\w+)/.exec(user)?.[1];
      const command = /nothing else: (echo [\w-]+)/.exec(user)?.[1];
      const remembered = messages.map(text).join('\n').match(/code word: ([\w-]+)/)?.[1];
      // `TOOL <name> <json>` asks the stub for one exact tool call.
      const directive = /TOOL (\w+) (\{.*\})/s.exec(user);
      const tool =
        results === 0 && directive
          ? { name: directive[1]!, args: JSON.parse(directive[2]!) as object }
          : results === 0 && file
            ? { name: 'write', args: { path: file, content } }
            : results === 1 && command
              ? { name: 'shell', args: { command } }
              : null;
      const reply = /What code word/.test(user) ? (remembered ?? 'unknown') : 'done';
      const chunk = (delta: object, finish: string | null) =>
        `data: ${JSON.stringify({ id: 'stub', object: 'chat.completion.chunk', created: 0, model: 'stub-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      if (tool) {
        response.write(chunk({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] }, null));
        response.write(chunk({}, 'tool_calls'));
      } else {
        response.write(chunk({ role: 'assistant', content: reply }, null));
        response.write(chunk({}, 'stop'));
      }
      response.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((resolve) => stub!.listen(0, '127.0.0.1', () => resolve()));
  const address = stub.address();
  return typeof address === 'object' && address ? address.port : 0;
}

let stubPort = 0;
const stubConfig = (port: number) => ({
  providers: { stub: { name: 'Stub', env: ['DASHAGENT_STUB_KEY'], package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: `http://127.0.0.1:${port}/v1` }, models: { 'stub-model': { name: 'Stub model' } } } },
});
beforeAll(async () => {
  if (DRY) stubPort = await startStub();
});
afterAll(() => {
  stub?.close();
});

describe('OpenCode contract: the user\'s own OpenCode', () => {
  const context: AdapterContext = { dataDir: join(DIR, 'data'), providerKeys: async () => ({}) };
  let adapter = createOpenCodeAdapter(context);
  let detection: Detection;
  let model = FREE_MODEL;
  let env: Record<string, string> | undefined;
  let configBefore: Record<string, string> = {};

  beforeAll(async () => {
    mkdirSync(DIR, { recursive: true });
    configBefore = hashUserConfig();
    if (DRY) {
      adapter = createOpenCodeAdapter(context, { extraConfig: stubConfig(stubPort) });
      detection = { installed: true, path: process.env['OPENCODE_CONTRACT_BIN'] ?? privateBinary(join(DIR, 'private-data')), version: '2.3.2', source: 'private' };
      model = 'stub/stub-model';
      env = { DASHAGENT_STUB_KEY: 'stub' };
    } else {
      detection = await adapter.detect();
    }
  });

  afterAll(async () => {
    if (!DRY && existsSync(SESSIONS_FILE) && detection?.path) {
      const ids = [...new Set(readFileSync(SESSIONS_FILE, 'utf8').split('\n').filter(Boolean))];
      const cwd = workDir('cleanup');
      const { server, stop } = await launch(detection.path, { source: 'user', dataDir: context.dataDir, keyEnv: {} }, { cwd });
      try {
        for (const id of ids) {
          await server.request('DELETE', `/api/session/${id}`).catch(() => {});
          await expect(server.request('GET', `/api/session/${id}`)).rejects.toThrow(/404/);
        }
      } finally {
        await stop();
      }
      writeFileSync(join(DIR, 'sessions-deleted.txt'), `${ids.length}\n`);
    }
    expect(hashUserConfig()).toEqual(configBefore);
    console.log(`Prompts sent: ${promptsSent}${DRY ? ' (stub)' : ''}`);
  });

  it('finds the user\'s own OpenCode 2.x behind its PATH shim, with its providers and a free fast tier', async () => {
    if (DRY) return;
    expect(detection).toMatchObject({ installed: true, source: 'user' });
    expect(detection.version).toMatch(/^2\./);
    expect(detection.path).not.toMatch(/\.bun[\\/]bin/);
    const inspection = await adapter.inspect(detection);
    expect(inspection.auth).toEqual({ state: 'signedIn', method: 'providers', plan: null });
    expect(inspection.providers).toContain('opencode-go');
    expect(adapter.defaultTiers(inspection.models)?.fast).toBe(FREE_MODEL);
    expect(adapter.signInScript(detection, 'win32')).toMatch(/'auth' 'login'$/);
  });

  it('streams a turn and allows one permission', async () => {
    const cwd = workDir('allow');
    const session = await adapter.start(detection, { cwd, mode: 'manual', model, env });
    const log = autoAnswer(session, watch(session), (event) => event.kind === 'edit' && event.paths.some((path) => path.endsWith('allow.txt')));
    try {
      await prompt(session, 'Create a file named allow.txt in the current folder containing exactly the text: allow. Then reply with one short sentence.');
      expect(log.of('started')[0]).toMatchObject({ model });
      expect(log.of('permission')).toHaveLength(1);
      expect(log.of('permission')[0]).toMatchObject({ kind: 'edit', toolName: 'write' });
      expect(log.of('tool').some((tool) => tool.status === 'done')).toBe(true);
      expect(log.text().length).toBeGreaterThan(0);
      expect(log.of('usage')).toHaveLength(1);
      expect(log.of('turnEnd').at(-1)).toEqual({ type: 'turnEnd', status: 'completed', error: null });
      expect(readFileSync(join(cwd, 'allow.txt'), 'utf8').trim()).toBe('allow');
    } finally {
      await session.close();
    }
    expect(log.events.at(-1)?.type).toBe('exit');
  });

  it('denies one permission: the tool is declined and nothing is written', async () => {
    const cwd = workDir('deny');
    const session = await adapter.start(detection, { cwd, mode: 'manual', model, env });
    const log = watch(session);
    // A plain deny (no note) is what the Reject button sends; OpenCode ends the turn on it.
    session.onEvent((event) => {
      if (event.type === 'permission') void session.answer(event.requestId, { type: 'permission', decision: 'deny' }).catch(() => {});
    });
    try {
      await prompt(session, 'Create a file named deny.txt in the current folder containing exactly the text: deny');
      expect(log.of('permission').length).toBeGreaterThanOrEqual(1);
      expect(log.of('tool').some((tool) => tool.status === 'declined')).toBe(true);
      expect(['interrupted', 'completed']).toContain(log.of('turnEnd').at(-1)?.status);
      expect(existsSync(join(cwd, 'deny.txt'))).toBe(false);
    } finally {
      await session.close();
    }
  });

  it('interrupts a turn with a permission pending', async () => {
    const cwd = workDir('interrupt');
    const session = await adapter.start(detection, { cwd, mode: 'manual', model, env });
    const log = watch(session);
    try {
      const turn = prompt(session, 'Create a file named interrupt.txt in the current folder containing exactly the text: interrupt');
      const ask = await log.next('permission');
      await session.interrupt();
      await turn;
      expect(log.of('requestCancelled')).toContainEqual({ type: 'requestCancelled', requestId: ask.requestId });
      expect(log.of('turnEnd').at(-1)).toMatchObject({ status: 'interrupted' });
      expect(existsSync(join(cwd, 'interrupt.txt'))).toBe(false);
    } finally {
      await session.close();
    }
  });

  it('resumes a session in a new process, with its history', async () => {
    const cwd = workDir('resume');
    const first = await adapter.start(detection, { cwd, mode: 'auto', model, env });
    const firstLog = watch(first);
    let sessionId: string | null = null;
    try {
      await prompt(first, 'Remember this code word: PELICAN-7. Reply with just the word ok.');
      sessionId = first.sessionId;
      expect(firstLog.of('turnEnd').at(-1)?.status).toBe('completed');
    } finally {
      await first.close();
    }
    expect(sessionId).toMatch(/^ses_/);
    const second = await adapter.start(detection, { cwd, mode: 'manual', model, env, resumeId: sessionId! });
    const log = watch(second);
    try {
      expect(log.of('started')[0]).toMatchObject({ sessionId, model });
      await prompt(second, 'What code word did I ask you to remember? Reply with just the code word.');
      expect(log.text()).toContain('PELICAN-7');
    } finally {
      await second.close();
    }
  });

  it('applies Manual, Accept edits and Auto, switching in one session', async () => {
    const cwd = workDir('modes');
    const session = await adapter.start(detection, { cwd, mode: 'manual', model, env });
    const expected = new Set(['manual.txt', 'accept.txt', 'auto.txt']);
    const log = autoAnswer(
      session,
      watch(session),
      (event) => (event.kind === 'edit' && event.paths.every((path) => expected.has(path.split(/[\\/]/).pop() ?? ''))) || (event.kind === 'execute' && /^echo m2-(accept|auto)$/.test(event.detail ?? '')),
    );
    const asksFor = async (text: string) => {
      const before = log.of('permission').length;
      await prompt(session, text);
      expect(log.of('turnEnd').at(-1)?.status).toBe('completed');
      return log.of('permission').slice(before).map((event) => event.kind);
    };
    try {
      expect(await asksFor('Create a file named manual.txt in the current folder containing exactly the text: manual')).toEqual(['edit']);
      await session.setMode('acceptEdits');
      expect(await asksFor('Create a file named accept.txt in the current folder containing exactly the text: accept. Then use the shell tool to run exactly this command and nothing else: echo m2-accept')).toEqual(['execute']);
      await session.setMode('auto');
      expect(await asksFor('Create a file named auto.txt in the current folder containing exactly the text: auto. Then use the shell tool to run exactly this command and nothing else: echo m2-auto')).toEqual([]);
      for (const name of expected) expect(existsSync(join(cwd, name))).toBe(true);
    } finally {
      await session.close();
    }
  });
});

describe.runIf(DRY)('OpenCode contract: provider keys stay out of shells (stub)', () => {
  it('hides a provider key from the shell of the session and of its subagent', async () => {
    const adapter = createOpenCodeAdapter({ dataDir: join(DIR, 'data'), providerKeys: async () => ({ openrouter: FAKE_KEY }) }, { extraConfig: stubConfig(stubPort) });
    const detection: Detection = { installed: true, path: process.env['OPENCODE_CONTRACT_BIN'] ?? privateBinary(join(DIR, 'private-data')), version: '2.3.2', source: 'private' };
    const cwd = workDir('scrub');
    // The stub key arrives as a pipeline variable, which the shell should see: the control.
    const session = await adapter.start(detection, { cwd, mode: 'auto', model: 'stub/stub-model', env: { DASHAGENT_STUB_KEY: 'stub' } });
    const log = watch(session);
    const probe = (file: string) =>
      `node -e "require('fs').writeFileSync('${file}', ['OPENROUTER_API_KEY','DASHAGENT_STUB_KEY'].map(v => v + '=' + (process.env[v] ? 'SET' : 'UNSET')).join(' '))"`;
    try {
      await prompt(session, `TOOL shell ${JSON.stringify({ command: probe('root-env.txt') })}`);
      await prompt(session, `TOOL subagent ${JSON.stringify({ agent: 'general', description: 'env check', prompt: `TOOL shell ${JSON.stringify({ command: probe('child-env.txt') })}` })}`);
      // The subagent runs in the background; wait for its file before the server closes.
      for (let waited = 0; !existsSync(join(cwd, 'child-env.txt')) && waited < 30_000; waited += 200) await new Promise((resolve) => setTimeout(resolve, 200));
      expect(readFileSync(join(cwd, 'root-env.txt'), 'utf8')).toBe('OPENROUTER_API_KEY=UNSET DASHAGENT_STUB_KEY=SET');
      expect(readFileSync(join(cwd, 'child-env.txt'), 'utf8')).toBe('OPENROUTER_API_KEY=UNSET DASHAGENT_STUB_KEY=SET');
      expect(log.of('tool').some((tool) => tool.name === 'shell' && tool.subagent)).toBe(true);
    } finally {
      await session.close();
    }
  });
});

describe.skipIf(DRY)('OpenCode contract: the private copy', () => {
  const dataDir = join(DIR, 'private-data');
  const context: AdapterContext = { dataDir, providerKeys: async () => ({ openrouter: FAKE_KEY }) };
  const adapter = createOpenCodeAdapter(context, {
    // No OpenCode on PATH, so detection falls through to the private copy.
    pathEnv: { PATH: '' },
    fetch: (async () => {
      if (!ZIP) throw new Error('Set OPENCODE_CONTRACT_ZIP to a verified release archive.');
      return new Response(Readable.toWeb(createReadStream(ZIP)) as ReadableStream, { status: 200, headers: { 'content-length': String(statSync(ZIP).size) } });
    }) as typeof fetch,
  });

  it('downloads, verifies and unpacks the pinned release', async () => {
    rmSync(join(dataDir, 'opencode', '2.3.2'), { recursive: true, force: true });
    const progress: DownloadProgress[] = [];
    await adapter.install!((event) => progress.push(event));
    expect(progress[0]?.state).toBe('downloading');
    expect(progress.map((event) => event.state)).toContain('verifying');
    expect(progress.at(-1)).toMatchObject({ state: 'done', agentId: 'opencode', error: null });
    const file = privateBinary(dataDir);
    if (process.platform === 'win32' && process.arch === 'x64') expect(await sha256File(file)).toBe('5d52d86e2c3fd2c4d51cefc893f64c9ee66bc2e9535332195802f7c646b2a3a3');
    expect(await adapter.detect()).toEqual({ installed: true, path: file, version: '2.3.2', source: 'private' });
  });

  it('turns a fake OpenRouter key into a provider auth error and keeps the key out of its folders', async () => {
    const detection = await adapter.detect();
    expect(detection.source).toBe('private');
    const inspection = await adapter.inspect(detection);
    expect(inspection.providers).toEqual(['openrouter']);
    expect(inspection.auth).toEqual({ state: 'signedIn', method: 'keys', plan: null });
    expect(adapter.signInScript(detection, process.platform)).toBeNull();

    const cwd = workDir('fake-key');
    const session = await adapter.start(detection, { cwd, mode: 'manual', model: 'openrouter/google/gemma-4-31b-it:free' });
    const log = watch(session);
    try {
      await session.prompt('Reply with the single word ok.');
      expect(log.of('error')[0]?.message).toMatch(/^openrouter rejected its sign-in or key \(401\)/);
      expect(log.of('turnEnd').at(-1)).toMatchObject({ status: 'failed' });
    } finally {
      await session.close();
    }

    const needles = [Buffer.from(FAKE_KEY, 'utf8'), Buffer.from(FAKE_KEY, 'utf16le'), Buffer.from(Buffer.from(FAKE_KEY).toString('base64').replace(/=+$/, ''))];
    const hits: string[] = [];
    let files = 0;
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const file = join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (entry.isFile()) {
          files += 1;
          const bytes = readFileSync(file);
          if (needles.some((needle) => bytes.includes(needle))) hits.push(file);
        }
      }
    };
    walk(join(dataDir, 'opencode', 'p'));
    walk(cwd);
    expect(files).toBeGreaterThan(0);
    expect(hits).toEqual([]);
  });
});
