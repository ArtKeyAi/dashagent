import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copySource } from './copy';
import { detectSource } from './detect';
import { checkDraft, draftJsonSchema, toManifest, type Draft } from './draft';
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
});

describe('checkDraft', () => {
  it('accepts a good draft and adds the keys and domains code found', () => {
    const check = checkDraft({ ...base(), keys: null, notes: null }, summary);
    if (!check.ok) throw new Error(check.problems.join('\n'));
    expect(check.undeclared.keys).toEqual(['TRACKER_TOKEN']);
    expect(check.draft.keys?.map((key) => key.name)).toEqual(['TRACKER_TOKEN']);
    expect(check.undeclared.domains).toEqual(['api.tracker.example.com']);
  });

  it("writes a v2 suite.yaml: a gated subagent's gate under agents:, MCP needs under mcp:, and no steps", () => {
    const gate = { kind: 'publish' as const, label: 'Post the changelog', cost: { amount: 0.1, currency: 'USD' } };
    const draft: Draft = {
      ...base(),
      agents: [base().agents[0]!, { name: 'publisher', instructions: 'Publish the changelog.', gate }],
      requirements: { tools: ['node'], mcp: [{ name: 'tracker', why: 'Files issues.', tools: ['create_issue'] }] },
    };
    const check = checkDraft(draft, summary);
    if (!check.ok) throw new Error(check.problems.join('\n'));
    const manifest = toManifest(check.draft, summary);
    expect(manifest.agents).toEqual({ publisher: { gate } });
    expect(manifest.mcp).toEqual({ tracker: { why: 'Files issues.' } });
    expect(manifest.requirements).toEqual({ tools: ['node'] });
    expect(Object.keys(manifest)).not.toContain('steps');
  });

  it('keeps tools as program names, and turns an optional one into a note', () => {
    const check = checkDraft({ ...base(), requirements: { tools: ['node', 'npm (for helpers)', 'aws (optional S3/R2 fallback)'] } }, summary);
    if (!check.ok) throw new Error(check.problems.join(' '));
    expect(check.draft.requirements?.tools).toEqual(['node', 'npm']);
    expect(check.warnings.join(' ')).toContain('aws (optional S3/R2 fallback)');
  });

  it("points a required file named relative to a skill's folder at where the suite keeps it", () => {
    const check = checkDraft({ ...base(), requirements: { files: ['scripts/check-headings.mjs', 'scripts/hello.mjs'] } }, summary);
    if (!check.ok) throw new Error(check.problems.join('\n'));
    expect(check.draft.requirements?.files).toEqual(['skills/house-style/scripts/check-headings.mjs', 'scripts/hello.mjs']);
  });

  it('lists problems the agent can fix', () => {
    const check = checkDraft(
      {
        name: 'Broken',
        agents: [
          { name: 'bad name!', instructions: 'x' },
          { name: 'ghost', from: 'agents/ghost.md', gate: { kind: 'maybe' } },
          { name: 'both', from: 'agents/drafter.md', instructions: 'x' },
          { name: 'script', from: 'scripts/hello.mjs' },
          { name: 'Con', instructions: 'x' },
        ],
        setup: [{ id: 'style', type: 'choice' }, { id: '9lives', type: 'text' }],
        keys: [{ name: 'PATH' }],
      },
      summary,
    );
    if (check.ok) throw new Error('expected problems');
    // The schema runs first: one wrong gate kind and the "from or instructions" rule stop it there.
    expect(check.problems.join('\n')).toMatch(/agents\.1\.gate\.kind/);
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
        setup: [{ id: 'style', type: 'choice' }, { id: '9lives', type: 'text' }],
        keys: [{ name: 'PATH' }],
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
