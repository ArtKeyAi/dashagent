import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copySource } from './copy';
import { detectSource } from './detect';
import { checkDraft, draftJsonSchema, type Draft } from './draft';
import { readSource } from './read';
import type { SourceSummary } from './summary';
import { cleanTemps, FIXTURES, tempDir } from './test-helpers';

let summary: SourceSummary;

beforeAll(async () => {
  const dir = await tempDir();
  const copy = await copySource({ type: 'folder', path: join(FIXTURES, 'claude-plugin', 'changelog-kit') }, join(dir, 'src'));
  const detected = await detectSource(join(dir, 'src'));
  if (!detected.ok) throw new Error(detected.message);
  summary = await readSource(join(dir, 'src'), detected.detection, { copy });
});
afterAll(cleanTemps);

const base = (): Draft => ({
  name: 'Changelog',
  agents: [
    { name: 'drafter', from: 'agents/drafter.md' },
    { name: 'publisher', instructions: 'Publish the changelog.' },
  ],
  steps: [{ agent: 'drafter' }, { agent: 'publisher' }],
});

describe('checkDraft', () => {
  it('accepts a good draft and adds the keys and domains code found', () => {
    const check = checkDraft({ ...base(), keys: null, notes: null }, summary);
    if (!check.ok) throw new Error(check.problems.join('\n'));
    expect(check.undeclared.keys).toEqual(['TRACKER_TOKEN']);
    expect(check.draft.keys?.map((key) => key.name)).toEqual(['TRACKER_TOKEN']);
    expect(check.undeclared.domains).toEqual(['api.tracker.example.com']);
  });

  it('gives a step that pays, publishes, sends or deletes a gate', () => {
    const check = checkDraft({ ...base(), paidActions: [{ label: 'Post the changelog', kind: 'publish', step: 'publisher', cost: { amount: 0.1, currency: 'USD' } }] }, summary);
    if (!check.ok) throw new Error(check.problems.join('\n'));
    expect(check.draft.steps?.[1]?.gate).toEqual({ kind: 'publish', label: 'Post the changelog', cost: { amount: 0.1, currency: 'USD' } });
    expect(check.warnings).toHaveLength(1);
  });

  it('leaves out an output whose path changes from run to run, and says so', () => {
    const draft = { ...base(), steps: [{ agent: 'drafter', outputs: ['out/notes.md', 'issues/<date>/issue.md', 'posts/{slug}/post.md'] }, { agent: 'publisher' }] };
    const check = checkDraft(draft, summary);
    if (!check.ok) throw new Error(check.problems.join('\n'));
    expect(check.draft.steps?.[0]?.outputs).toEqual(['out/notes.md']);
    expect(check.warnings.join(' ')).toContain('issues/<date>/issue.md');
  });

  it('keeps tools as program names, and turns an optional one into a note', () => {
    const check = checkDraft({ ...base(), requirements: { tools: ['node', 'npm (for helpers)', 'aws (optional S3/R2 fallback)'] } }, summary);
    if (!check.ok) throw new Error(check.problems.join(' '));
    expect(check.draft.requirements?.tools).toEqual(['node', 'npm']);
    expect(check.warnings.join(' ')).toContain('aws (optional S3/R2 fallback)');
  });

  it('lists problems the agent can fix', () => {
    const check = checkDraft(
      {
        name: 'Broken',
        agents: [
          { name: 'bad name!', instructions: 'x' },
          { name: 'ghost', from: 'agents/ghost.md' },
          { name: 'both', from: 'agents/drafter.md', instructions: 'x' },
          { name: 'script', from: 'scripts/hello.mjs' },
          { name: 'Con', instructions: 'x' },
        ],
        steps: [{ agent: 'missing' }, { agent: 'ghost', id: 'nul', gate: { kind: 'maybe' } }],
        setup: [{ id: 'style', type: 'choice' }, { id: '9lives', type: 'text' }],
        keys: [{ name: 'PATH' }],
        paidActions: [{ label: 'Pay', kind: 'money', step: 'nowhere' }],
      },
      summary,
    );
    if (check.ok) throw new Error('expected problems');
    // The schema runs first: one wrong gate kind and the "from or instructions" rule stop it there.
    expect(check.problems.join('\n')).toMatch(/steps\.1\.gate\.kind/);
    expect(check.problems.join('\n')).toMatch(/either "from"/);

    const second = checkDraft(
      {
        name: 'Broken',
        agents: [
          { name: 'bad name!', instructions: 'x' },
          { name: 'ghost', from: 'agents/ghost.md' },
          { name: 'script', from: 'scripts/hello.mjs' },
          { name: 'Con', instructions: 'x' },
        ],
        steps: [{ agent: 'missing' }, { agent: 'ghost', id: 'nul' }],
        setup: [{ id: 'style', type: 'choice' }, { id: '9lives', type: 'text' }],
        keys: [{ name: 'PATH' }],
        paidActions: [{ label: 'Pay', kind: 'money', step: 'nowhere' }],
      },
      summary,
    );
    if (second.ok) throw new Error('expected problems');
    const text = second.problems.join('\n');
    for (const expected of [
      /agents\.0 \(bad name!\): use letters/,
      /agents\.1 \(ghost\): "from" names agents\/ghost\.md, which isn't in the source/,
      /agents\.2 \(script\): "from" must be a Markdown/,
      /agents\.3 \(Con\): Windows reserves/,
      /steps\.0: there is no agent "missing"/,
      /steps\.1: Windows reserves "nul"/,
      /paidActions\.0: there is no step "nowhere"/,
      /setup\.style\.options: A choice needs its options/,
      /setup: .*9lives|setup\.9lives/,
      /keys\.PATH: The system uses this name/,
    ]) {
      expect(text).toMatch(expected);
    }
  });

  it('has a JSON Schema for the import_submit tool', () => {
    const schema = draftJsonSchema();
    expect(schema.type).toBe('object');
    expect(Object.keys(schema.properties as object)).toContain('agents');
  });
});
