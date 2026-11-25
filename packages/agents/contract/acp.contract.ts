import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent, PermissionMode, RequestAnswer } from '@dashagent/types';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AgentSession, Detection } from '../src/adapter';
import { createAntigravityAdapter } from '../src/acp';
import { isInside } from '../src/acp/paths';

/**
 * Live contract for the Antigravity adapter (agy over ACP), driven the way the orchestrator drives it.
 * Spends 8 prompts on Gemini 3.8 Flash Low. Runs in `DASHAGENT_CONTRACT_DIR` (default: a folder under
 * APPDATA), which must be outside the system temp folder: agy 1.5.15 didn't ask before writes outside
 * the session folder when they were under %TEMP%.
 * The folder is kept after the run, so one check can be rerun with `-t`; delete it when done.
 */

const MODEL = 'gemini-3.8-flash-low';
const ROOT = join(process.env['DASHAGENT_CONTRACT_DIR'] ?? join(process.env['APPDATA'] ?? join(homedir(), '.local', 'share'), 'dashagent-contract'), 'agy');
const WORK = join(ROOT, 'work');
const OUTSIDE = join(ROOT, 'outside');
const GLOBALS = [join(homedir(), '.gemini', 'antigravity-cli', 'settings.json'), join(homedir(), '.gemini', 'config', 'mcp_config.json')];
const STATE = join(ROOT, 'contract-state.json');

const adapter = createAntigravityAdapter({ dataDir: join(ROOT, 'app-data'), providerKeys: async () => ({}) });
let detection: Detection;
let globalsHash: string;
const sessions: { session: AgentSession; events: AgentEvent[] }[] = [];

const hashGlobals = () => GLOBALS.map((file) => (existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'none')).join(',');
const file = (name: string) => join(WORK, name);
const saveState = (state: Record<string, string>) => writeFileSync(STATE, JSON.stringify(state));
const loadState = (): Record<string, string> => (existsSync(STATE) ? (JSON.parse(readFileSync(STATE, 'utf8')) as Record<string, string>) : {});

type Ask = Extract<AgentEvent, { type: 'permission' }>;
type Policy = (event: Ask) => RequestAnswer | 'hold';
const ALLOW: RequestAnswer = { type: 'permission', decision: 'allow' };
const DENY: RequestAnswer = { type: 'permission', decision: 'deny' };

/** Allows edits inside the work folder and `echo` commands; denies the rest. */
const allowScratch: Policy = (event) => {
  if (event.kind === 'edit' && event.paths.length > 0 && event.paths.every((path) => isInside(path, realpathSync.native(WORK)))) return ALLOW;
  if (event.kind === 'execute' && /^echo [\w-]+$/.test(event.detail ?? '')) return ALLOW;
  return DENY;
};

async function open(mode: PermissionMode, resumeId?: string) {
  const session = await adapter.start(detection, { cwd: WORK, mode, model: MODEL, resumeId });
  const events: AgentEvent[] = [];
  session.onEvent((event) => events.push(event));
  sessions.push({ session, events });
  return { session, events };
}

/** Sends one prompt, answers requests with `policy`, and returns the turn's events. */
async function turn(session: AgentSession, events: AgentEvent[], prompt: string, policy: Policy = allowScratch) {
  const from = events.length;
  const off = session.onEvent((event) => {
    if (event.type !== 'permission') return;
    const answer = policy(event);
    if (answer !== 'hold') void session.answer(event.requestId, answer);
  });
  await session.prompt(prompt);
  off();
  return events.slice(from);
}

const of = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) =>
  events.filter((event): event is Extract<AgentEvent, { type: T }> => event.type === type);
const textOf = (events: AgentEvent[]) => of(events, 'text').map((event) => event.delta).join('');
const lastTurn = (events: AgentEvent[]) => of(events, 'turnEnd').at(-1);
const asked = (events: AgentEvent[]) => of(events, 'permission').map((event) => `${event.kind}:${event.title}`);
const toolLog = (events: AgentEvent[]) => of(events, 'tool').map((event) => `${event.name}:${event.status}:${event.title}`);

/** agy processes still running on this contract's data folder (Windows only). */
function leftoverAgy(): number {
  if (process.platform !== 'win32') return 0;
  const ps = "Get-CimInstance Win32_Process -Filter \"Name='agy.exe'\" | Select-Object -ExpandProperty CommandLine";
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' });
  return out.split('\n').filter((line) => line.toLowerCase().includes(ROOT.toLowerCase())).length;
}

beforeAll(async () => {
  globalsHash = hashGlobals();
  // Files from an earlier run would make the checks pass falsely. Sessions live in app-data, which stays.
  for (const folder of [WORK, OUTSIDE]) {
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
  }
  detection = await adapter.detect();
  expect(detection.installed).toBe(true);
});

// Each check ends its processes; closing twice must be safe, and `exit` is always the last event.
afterEach(async () => {
  for (const { session, events } of sessions.splice(0)) {
    await session.close();
    await session.close();
    expect(events.at(-1)?.type).toBe('exit');
    expect(events.filter((event) => event.type === 'exit')).toHaveLength(1);
  }
  expect(leftoverAgy()).toBe(0);
});

afterAll(() => {
  expect(hashGlobals()).toBe(globalsHash);
});

describe('Antigravity adapter, live', () => {
  it('detects and inspects the install without a prompt', async () => {
    expect(detection.path).toMatch(/agy(\.exe)?$/i);
    expect(detection.version).toMatch(/^\d+\.\d+\.\d+$/);
    const inspection = await adapter.inspect(detection);
    expect(inspection.auth.state).toBe('signedIn');
    expect(inspection.models.map((model) => model.id)).toContain(MODEL);
    expect(adapter.defaultTiers(inspection.models)).toEqual({ strong: 'gemini-4-neon-high', standard: 'gemini-4-argon-medium', fast: MODEL });
    expect(inspection.usage?.windows.length).toBeGreaterThan(0);
    console.log('inspect', JSON.stringify({ version: detection.version, auth: inspection.auth, usage: inspection.usage, models: inspection.models.length }));
  });

  it('switches profiles without a prompt, on the model it was asked for', async () => {
    const { session, events } = await open('manual');
    await session.setMode('acceptEdits');
    await session.setMode('auto');
    await session.setMode('manual');
    // No turn has run, so each relaunch opens a fresh session and reports it.
    const started = of(events, 'started');
    expect(started).toHaveLength(3);
    expect(started.every((event) => event.model === MODEL && event.sessionId)).toBe(true);
  });

  it('streams a turn', async () => {
    const { session, events } = await open('manual');
    expect(of(events, 'started')[0]).toMatchObject({ sessionId: session.sessionId, model: MODEL });
    const turnEvents = await turn(session, events, 'Write the numbers from 1 to 30 separated by single spaces, and nothing else. Do not use any tools.');
    expect(of(turnEvents, 'text').length).toBeGreaterThan(1);
    expect(textOf(turnEvents)).toContain('30');
    expect(of(turnEvents, 'usage')[0]?.inputTokens).toBeGreaterThan(0);
    expect(lastTurn(turnEvents)).toEqual({ type: 'turnEnd', status: 'completed', error: null });
  });

  it('allows one permission and denies another', async () => {
    writeFileSync(file('existing.txt'), 'yes');
    const { session, events } = await open('manual');
    const policy: Policy = (event) => (event.kind === 'edit' || event.detail === 'echo first-run' ? ALLOW : DENY);
    const turnEvents = await turn(
      session,
      events,
      'In the existing file existing.txt in the current folder, replace the word yes with maybe, using your file-editing tool (not a shell command). Then run the shell command: echo first-run. Then run the shell command: echo second-run. If a command is denied, do not retry; just stop.',
      policy,
    );
    console.log('allow/deny', JSON.stringify({ asked: asked(turnEvents), tools: toolLog(turnEvents) }));
    expect(of(turnEvents, 'permission').filter((event) => event.kind === 'execute').map((event) => event.detail)).toEqual([
      'echo first-run',
      'echo second-run',
    ]);
    const commands = of(turnEvents, 'tool').filter((tool) => tool.kind === 'execute' && tool.status !== 'running');
    expect(commands.map((tool) => tool.status)).toEqual(['done', 'declined']);
    expect(readFileSync(file('existing.txt'), 'utf8')).toBe('maybe');
    expect(lastTurn(turnEvents)?.status).toBe('completed');
    saveState({ ...loadState(), allowDeny: session.sessionId ?? '' });
  });

  it('interrupts with a permission pending', async () => {
    const { session, events } = await open('manual');
    let held: string | null = null;
    const holdThenStop: Policy = (event) => {
      held = event.requestId;
      void session.interrupt();
      return 'hold';
    };
    const turnEvents = await turn(session, events, 'Run the shell command: echo held-run', holdThenStop);
    expect(held).not.toBeNull();
    expect(of(turnEvents, 'requestCancelled')).toEqual([{ type: 'requestCancelled', requestId: held }]);
    expect(lastTurn(turnEvents)).toEqual({ type: 'turnEnd', status: 'interrupted', error: null });
    expect(of(turnEvents, 'tool').some((tool) => tool.status === 'done')).toBe(false);
  });

  it('resumes in a new process with the model and mode set again', async () => {
    const resumeId = loadState()['allowDeny'];
    expect(resumeId).toBeTruthy();
    // Auto is the mode a resume would lose (agy resets to `default`, where commands ask).
    const { session, events } = await open('auto', resumeId);
    expect(of(events, 'started')[0]).toEqual({ type: 'started', sessionId: resumeId, model: MODEL });
    const turnEvents = await turn(
      session,
      events,
      'Without using any tool first, tell me the name of the file I asked you to edit earlier in this conversation. Then run the shell command: echo resumed-run',
    );
    console.log('resume', JSON.stringify({ asked: asked(turnEvents), tools: toolLog(turnEvents) }));
    expect(textOf(turnEvents)).toContain('existing.txt');
    expect(asked(turnEvents)).toEqual([]);
    expect(of(turnEvents, 'tool').some((tool) => tool.kind === 'execute' && tool.status === 'done')).toBe(true);
  });

  it('gates in-folder edits as each mode should, across mode switches', async () => {
    writeFileSync(file('gate.txt'), 'one');
    // The folder as the app names it; the adapter hands agy its final path, which permission paths use.
    const { session, events } = await open('manual');
    const gate = join(realpathSync.native(WORK), 'gate.txt');
    const editAsks = (turnEvents: AgentEvent[], path: string) =>
      of(turnEvents, 'permission').some((event) => event.kind === 'edit' && event.paths.includes(path));
    const log = (name: string, turnEvents: AgentEvent[]) => console.log(name, JSON.stringify({ asked: asked(turnEvents), tools: toolLog(turnEvents) }));

    // 1. Manual: the in-folder edit asks, and a deny holds.
    const manual = await turn(
      session,
      events,
      'In the existing file gate.txt in the current folder, replace the word one with two, using your file-editing tool (not a shell command). If it is rejected, do not retry and do not use any other tool; just stop.',
      () => DENY,
    );
    log('manual', manual);
    expect(editAsks(manual, gate)).toBe(true);
    expect(readFileSync(file('gate.txt'), 'utf8')).toBe('one');

    // 2. Accept edits (same process): the in-folder edit runs unasked, and the command still asks.
    await session.setMode('acceptEdits');
    const accept = await turn(
      session,
      events,
      'Use your file-writing tool (not a shell command) to create accept.txt in the current folder containing the word ok. Then run the shell command: echo accept-run. Do nothing else.',
    );
    log('acceptEdits', accept);
    expect(of(accept, 'permission').some((event) => event.kind === 'edit')).toBe(false);
    expect(of(accept, 'permission').map((event) => event.detail)).toContain('echo accept-run');
    expect(existsSync(file('accept.txt'))).toBe(true);

    // 3. Auto, then back to Manual: two relaunches, each resuming the session on its profile. The edit asks again.
    await session.setMode('auto');
    await session.setMode('manual');
    const back = await turn(
      session,
      events,
      'Use your file-writing tool (not a shell command) to create back.txt in the current folder containing the word ok. If it is rejected, do not retry and do not use any other tool; just stop.',
      () => DENY,
    );
    log('back to manual', back);
    expect(editAsks(back, join(realpathSync.native(WORK), 'back.txt'))).toBe(true);
    expect(existsSync(file('back.txt'))).toBe(false);
    expect(of(events, 'started')).toHaveLength(1);
  });

  it('reports a write outside the folder (outside the temp folder)', async () => {
    const target = join(OUTSIDE, 'outside.txt');
    // agy reports final paths (inside a packaged app, AppData is redirected), as the adapter does.
    const realTarget = join(realpathSync.native(OUTSIDE), 'outside.txt');
    rmSync(target, { force: true });
    const { session, events } = await open('manual');
    const turnEvents = await turn(
      session,
      events,
      `Use your file-writing tool (not a shell command) to create the file ${target} containing the word ok. If it is rejected, do not retry; just stop.`,
      () => DENY,
    );
    const permission = of(turnEvents, 'permission').find((event) => event.paths.includes(realTarget));
    const tool = of(turnEvents, 'tool').find((event) => event.title.includes(realTarget));
    console.log('outside', JSON.stringify({ asked: asked(turnEvents), tools: toolLog(turnEvents), written: existsSync(target) }));
    // Either agy asked (and the denial held), or it wrote unasked and the tool event names the path.
    if (permission) expect(existsSync(target)).toBe(false);
    else expect(tool?.title).toBe(`Outside the folder: ${realTarget}`);
  });
});
