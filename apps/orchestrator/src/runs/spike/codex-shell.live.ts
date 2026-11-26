import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createCodexAdapter } from '@dashagent/agents';
import { fileCommandRefusal } from '../../../../../packages/agents/src/codex/powershell';
import type { AgentEvent } from '@dashagent/types';
import { expect, it } from 'vitest';

/**
 * M5b open item 7: in the done-check, a Codex writer in Accept edits ran a PowerShell command with no card. This
 * reruns that kind of turn once (one cheap prompt, `persist: false`) in a scratch folder and records every tool
 * event and every permission request. Each command that ran with no request is then checked against M4's classifier
 * (`fileCommandRefusal`): a command it would refuse, run without a card, is the bug to fix. Run by hand only:
 *   $env:SPIKE_PROMPT='1'; pnpm --filter @dashagent/orchestrator exec vitest run --config src/runs/spike/vitest.config.ts codex-shell
 */

const ROOT = join(homedir(), 'dashagent-m5b-test', 'item7');
const WORK = join(ROOT, 'work');
const LOG = join(ROOT, 'events.jsonl');
const CONFIGS = [join(homedir(), '.codex', 'config.toml'), join(homedir(), '.claude', 'settings.json')];
const hash = (file: string) => (existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null);

it('records what a Codex writer runs in Accept edits, and checks it against the classifier', async () => {
  mkdirSync(join(WORK, 'posts'), { recursive: true });
  writeFileSync(join(WORK, 'AGENTS.md'), '# Scratch\n');
  const before = CONFIGS.map(hash);
  const adapter = createCodexAdapter({ dataDir: join(ROOT, 'data'), providerKeys: async () => ({}) });
  const detection = await adapter.detect();
  expect(detection.installed).toBe(true);
  if (process.env['SPIKE_PROMPT'] !== '1') return;

  const inspection = await adapter.inspect(detection);
  const model = adapter.defaultTiers(inspection.models)?.fast ?? null;
  const session = await adapter.start(detection, { cwd: WORK, mode: 'acceptEdits', model, persist: false, noSubagents: true });
  const events: AgentEvent[] = [];
  session.onEvent((event) => {
    events.push(event);
    appendFileSync(LOG, `${JSON.stringify({ at: Date.now(), event })}\n`);
    // Anything that still asks is denied: this check spends no clicks and changes nothing outside the folder.
    if (event.type === 'permission') void session.answer(event.requestId, { type: 'permission', decision: 'deny' }).catch(() => {});
  });
  try {
    await session.prompt(
      'Write a two-line Markdown note about cold brew coffee to posts/cold-brew.md, then read the file back and reply with its first line. End with: RESULT: ok - done',
    );
  } finally {
    await session.close();
  }

  const asked = events.filter((event): event is Extract<AgentEvent, { type: 'permission' }> => event.type === 'permission');
  const ran = events.filter((event): event is Extract<AgentEvent, { type: 'tool' }> => event.type === 'tool' && event.kind === 'execute');
  const commands = [...new Map(ran.map((event) => [event.id, event])).values()].map((event) => {
    const command = event.title;
    const refusal = fileCommandRefusal(command, { folder: WORK, cwd: WORK, platform: process.platform });
    const askedFor = asked.some((request) => (request.detail ?? request.title) === command);
    return { command, askedFor, classifier: refusal ?? 'allowed' };
  });
  writeFileSync(join(ROOT, 'result.json'), `${JSON.stringify({ model, commands, asked: asked.map((a) => a.detail ?? a.title) }, null, 2)}\n`);
  expect(CONFIGS.map(hash)).toEqual(before);
}, 600_000);
