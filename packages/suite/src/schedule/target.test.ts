import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadSuite, type Suite } from '../load';
import { safetySettings } from '../safety';
import { scheduleTargetHash } from './target';

/** A pre-approved schedule pauses when what it runs changes, and only then (M6). */

const SEO = fileURLToPath(new URL('../../examples/seo', import.meta.url));
const target = { workflow: 'outreach', inputs: { url: 'https://news.example.org/a' }, record: null };

let folder: string;
beforeEach(() => {
  folder = join(mkdtempSync(join(tmpdir(), 'dash-target-')), 'seo');
  cpSync(SEO, folder, { recursive: true });
});
afterEach(() => rmSync(join(folder, '..'), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

async function hash(): Promise<string | null> {
  const loaded = await loadSuite(folder);
  if (!loaded.ok) throw new Error(JSON.stringify(loaded.problems));
  const suite: Suite = loaded.suite;
  return scheduleTargetHash(suite, target, safetySettings(suite));
}

const edit = (path: string, change: (text: string) => string) => writeFileSync(join(folder, path), change(readFileSync(join(folder, path), 'utf8')));

describe('scheduleTargetHash', () => {
  it('stays the same when nothing it runs changed, even if another agent did', async () => {
    const before = await hash();
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    edit('agents/topic-finder.md', (text) => `${text}\nAlso look at seasonal topics.\n`);
    expect(await hash()).toBe(before);
  });

  it("changes when the workflow's agent, its instructions, an action's file or its inputs change", async () => {
    const before = await hash();
    edit('agents/outreach.md', (text) => `${text}\nPitch three sites, not one.\n`);
    const agentChanged = await hash();
    expect(agentChanged).not.toBe(before);

    edit('suite.yaml', (text) => text.replace('Have the outreach agent write a pitch for the page.', 'Have the outreach agent write a short pitch for the page.'));
    const instructionsChanged = await hash();
    expect(instructionsChanged).not.toBe(agentChanged);

    // An agent may call any action, so a rewritten action file changes what the schedule runs.
    edit('scripts/send.mjs', (text) => `${text}\n// changed\n`);
    expect(await hash()).not.toBe(instructionsChanged);

    const loaded = await loadSuite(folder);
    if (!loaded.ok) throw new Error('load');
    const other = scheduleTargetHash(loaded.suite, { ...target, inputs: { url: 'https://other.example.org/' } }, safetySettings(loaded.suite));
    expect(other).not.toBe(await hash());
  });

  it('is null when the workflow is gone', async () => {
    const loaded = await loadSuite(folder);
    if (!loaded.ok) throw new Error('load');
    expect(scheduleTargetHash(loaded.suite, { ...target, workflow: 'nope' }, safetySettings(loaded.suite))).toBeNull();
  });

  it("on an action (M6d), changes with the action's file and its inputs, and is null when it's gone", async () => {
    const action = { kind: 'action' as const, name: 'rank-check', inputs: { day: 2 }, record: null };
    const of = async (on = action) => {
      const loaded = await loadSuite(folder);
      if (!loaded.ok) throw new Error(JSON.stringify(loaded.problems));
      return scheduleTargetHash(loaded.suite, on, safetySettings(loaded.suite));
    };
    const before = await of();
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    expect(await of()).toBe(before);
    expect(await of({ ...action, inputs: { day: 3 } })).not.toBe(before);
    edit('scripts/rank-check.mjs', (text) => `${text}\n// changed\n`);
    expect(await of()).not.toBe(before);
    expect(await of({ ...action, name: 'nope' })).toBeNull();
  });
});
