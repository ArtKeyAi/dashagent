import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadPipeline, type Pipeline } from '../load';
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
  const loaded = await loadPipeline(folder);
  if (!loaded.ok) throw new Error(JSON.stringify(loaded.problems));
  const pipeline: Pipeline = loaded.pipeline;
  return scheduleTargetHash(pipeline, target, safetySettings(pipeline));
}

const edit = (path: string, change: (text: string) => string) => writeFileSync(join(folder, path), change(readFileSync(join(folder, path), 'utf8')));

describe('scheduleTargetHash', () => {
  it('stays the same when nothing it runs changed, even if another agent did', async () => {
    const before = await hash();
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    edit('agents/topic-finder.md', (text) => `${text}\nAlso look at seasonal topics.\n`);
    expect(await hash()).toBe(before);
  });

  it("changes when the workflow's agent, its steps or its inputs change", async () => {
    const before = await hash();
    edit('agents/outreach.md', (text) => `${text}\nPitch three sites, not one.\n`);
    const agentChanged = await hash();
    expect(agentChanged).not.toBe(before);

    edit('pipeline.yaml', (text) => text.replace('      - agent: outreach\n', '      - agent: outreach\n        enabled: false\n'));
    expect(await hash()).not.toBe(agentChanged);

    const loaded = await loadPipeline(folder);
    if (!loaded.ok) throw new Error('load');
    const other = scheduleTargetHash(loaded.pipeline, { ...target, inputs: { url: 'https://other.example.org/' } }, safetySettings(loaded.pipeline));
    expect(other).not.toBe(await hash());
  });

  it('is null when the workflow is gone', async () => {
    const loaded = await loadPipeline(folder);
    if (!loaded.ok) throw new Error('load');
    expect(scheduleTargetHash(loaded.pipeline, { ...target, workflow: 'nope' }, safetySettings(loaded.pipeline))).toBeNull();
  });
});
