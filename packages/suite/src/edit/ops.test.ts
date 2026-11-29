import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { EditOp } from '@dashagent/types';
import { afterAll, describe, expect, it } from 'vitest';
import { loadSuite, type Suite } from '../load';
import { applyOps, pathsToRead, withAgentFields, type EditSource, type TaskSource } from './ops';
import { setTopLevelBlock } from './yaml';

const MANIFEST = [
  '# Hand-written: comments and flow style must survive.',
  'name: Notes   # the title',
  'description: Short notes.',
  'inputs:',
  '  topic: { type: text, default: Green tea }',
  '# Named workflows below.',
  'workflows:',
  '  quick:',
  '    title: Quick note',
  '    instructions: Have the draft subagent write one note.',
  '    agents: [draft]',
  '  research:',
  '    instructions: Research the topic with the subagents.',
  '    agents: [ideas, draft]',
  'agents:',
  '  publish:',
  '    gate: { kind: publish, label: Publish the note }',
  '  spare:',
  '    gate: { kind: send, label: Send it }',
  'collections:',
  '  notes:',
  '    fields:',
  '      title: { type: text }',
  '',
].join('\n');

const AGENTS: Record<string, string> = {
  'AGENTS.md': '# Notes\n\nThe SOP: ideas, then draft, then publish.\n',
  'agents/ideas.md': '---\ndescription: Finds ideas.\ncolor: blue   # Claude keeps this\nmodel: haiku\n---\n\nList three ideas.\n',
  'agents/draft.md': '---\ndescription: Drafts.\n---\n\nWrite a draft.\n',
  'agents/publish.md': 'Publish the note.\n',
  'agents/spare.md': '---\ndescription: Not used by any workflow.\n---\n\nWait.\n',
};

const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** Applies the ops to the sample, with the agent files as the texts the ops read. */
function apply(ops: EditOp[], tasks?: Map<string, TaskSource>, manifest = MANIFEST) {
  const files = new Map<string, string | null>(pathsToRead(ops).map((path) => [path, AGENTS[path] ?? null]));
  const source: EditSource = { manifestText: manifest, files, tasks };
  return applyOps(source, ops);
}

function applied(ops: EditOp[], tasks?: Map<string, TaskSource>) {
  const result = apply(ops, tasks);
  if (!result.ok) throw new Error(result.problems.map((problem) => problem.message).join(' '));
  return result;
}

/** Writes the sample with the result over it, and loads it. */
async function load(result: { manifestText: string | null; writes: Map<string, string | null> }): Promise<Suite> {
  const root = mkdtempSync(join(tmpdir(), 'dash-ops-'));
  roots.push(root);
  const files: Record<string, string | null> = { ...AGENTS, 'suite.yaml': result.manifestText, ...Object.fromEntries(result.writes) };
  for (const [path, text] of Object.entries(files)) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const loaded = await loadSuite(root);
  if (!loaded.ok) throw new Error(loaded.problems.map((problem) => `${problem.file}:${problem.line}: ${problem.message}`).join('\n'));
  return loaded.suite;
}

/** The text without one top-level block: equal for two texts when only that block differs. */
const without = (text: string | null, ...keys: string[]) => keys.reduce((rest, key) => setTopLevelBlock(rest, key, undefined), text ?? '');

describe('applyOps on suite.yaml', () => {
  it('creates, changes and removes workflows; a new one needs instructions', async () => {
    const result = applied([
      { op: 'workflow.set', id: 'summary', workflow: { title: 'Summary', instructions: 'Sum it up.', agents: ['draft'], maxTurns: 5, tier: 'fast' } },
      { op: 'workflow.set', id: 'quick', workflow: { description: 'One draft.' } },
      { op: 'workflow.remove', id: 'research' },
    ]);
    expect(without(result.manifestText, 'workflows')).toBe(without(MANIFEST, 'workflows'));
    const suite = await load(result);
    expect(suite.workflows.map((workflow) => workflow.id)).toEqual(['default', 'quick', 'summary']);
    expect(suite.workflows.find((workflow) => workflow.id === 'summary')).toMatchObject({ instructions: 'Sum it up.', agents: ['draft'], maxTurns: 5, tier: 'fast' });
    expect(suite.workflows.find((workflow) => workflow.id === 'quick')).toMatchObject({ title: 'Quick note', description: 'One draft.' });
    expect(apply([{ op: 'workflow.set', id: 'other', workflow: { title: 'Other' } }])).toMatchObject({ ok: false, problems: [{ message: 'A new workflow needs instructions.' }] });
    expect(apply([{ op: 'workflow.set', id: 'default', workflow: { instructions: 'Do it.' } }])).toMatchObject({ ok: false, problems: [{ message: expect.stringContaining('its instructions are AGENTS.md') }] });
  });

  it("changes the default workflow's title and inputs only in their own blocks", async () => {
    const result = applied([
      { op: 'workflow.set', id: 'default', workflow: { title: 'Better notes', inputs: [{ id: 'topic', type: 'longText', title: 'Topic', description: null, required: true, default: null, options: [] }] } },
    ]);
    expect(without(result.manifestText, 'name', 'inputs')).toBe(without(MANIFEST, 'name', 'inputs'));
    expect(result.manifestText).toContain('description: Short notes.\n');
    const suite = await load(result);
    expect(suite.name).toBe('Better notes');
    expect(suite.inputs).toEqual([{ id: 'topic', type: 'longText', title: 'Topic', description: null, required: true, default: null, options: [] }]);
  });

  it('saves a task as a workflow, with its inputs as fields', async () => {
    const tasks = new Map<string, TaskSource>([['abcd1234', { title: 'Pitch a backlink', instruction: 'Pitch {{inputs.site}}.', agents: ['draft'], tier: 'fast', maxTurns: 8, inputs: { site: 'example.com', count: 3 } }]]);
    const result = applied([{ op: 'workflow.fromTask', runId: 'abcd1234', id: 'pitch' }], tasks);
    expect(without(result.manifestText, 'workflows')).toBe(without(MANIFEST, 'workflows'));
    const pitch = (await load(result)).workflows.find((workflow) => workflow.id === 'pitch');
    expect(pitch).toMatchObject({ title: 'Pitch a backlink', instructions: 'Pitch {{inputs.site}}.', agents: ['draft'], tier: 'fast', maxTurns: 8 });
    expect(pitch?.inputs.map((field) => [field.id, field.type, field.default])).toEqual([['site', 'text', 'example.com'], ['count', 'number', 3]]);
    expect(apply([{ op: 'workflow.fromTask', runId: 'abcd1234', id: 'quick' }], tasks)).toMatchObject({ ok: false, problems: [{ message: expect.stringContaining('already a workflow') }] });
  });

  it('writes rules.md with one bullet per rule, keeping lines written by hand', () => {
    const existing = '# Rules\n\n- Old rule.\nA note written by hand.\n';
    const result = applyOps({ manifestText: MANIFEST, files: new Map([['rules.md', existing]]) }, [{ op: 'rules.set', rules: ['Keep notes short.', '  Cite  sources. '] }]);
    expect(result.ok && result.writes.get('rules.md')).toBe(
      '# Rules\n\nRules learned from your feedback land here, one per line. Every step follows them.\n\n- Keep notes short.\n- Cite sources.\n\nA note written by hand.\n',
    );
    expect(apply([{ op: 'rules.set', rules: ['x'.repeat(301)] }])).toMatchObject({ ok: false, problems: [{ file: 'rules.md' }] });
  });
});

describe('agents', () => {
  it('changes one front matter key and keeps the others byte for byte', () => {
    const text = AGENTS['agents/ideas.md']!;
    expect(withAgentFields(text, { description: 'Finds good ideas.' })).toBe(text.replace('Finds ideas.', 'Finds good ideas.'));
    expect(withAgentFields(text, { instructions: 'List five ideas.' })).toBe(text.replace('List three ideas.', 'List five ideas.'));
    expect(withAgentFields(text, { tier: 'strong' })).toBe(text.replace('model: haiku\n', 'model: haiku\ntier: strong\n'));
    expect(withAgentFields(AGENTS['agents/publish.md']!, { tier: 'fast' })).toBe('---\ntier: fast\n---\n\nPublish the note.\n');
    expect(withAgentFields('---\r\ndescription: A\r\n---\r\n\r\nDo it.\r\n', { description: null })).toBe('Do it.\r\n');
  });

  it('refuses to remove an agent a workflow uses, and removes an unused one with its policy', async () => {
    expect(apply([{ op: 'agent.remove', name: 'draft' }])).toMatchObject({
      ok: false,
      problems: [{ file: 'agents/draft.md', message: 'draft is used by quick, research. Take it out of those workflows first.' }],
    });
    const result = applied([{ op: 'agent.remove', name: 'spare' }]);
    expect(result.writes.get('agents/spare.md')).toBeNull();
    expect(without(result.manifestText, 'agents')).toBe(without(MANIFEST, 'agents'));
    expect((await load(result)).agents.map((agent) => agent.name)).not.toContain('spare');
  });
});

describe('files', () => {
  it('refuses generated paths, .git, .., absolute paths and record logs', () => {
    for (const path of ['CLAUDE.md', '.claude/settings.json', '.git/config', '../outside.txt', 'C:/x.txt', '/etc/x', 'data/notes/run-1-abcd1234.jsonl', 'data/notes/edits-2026-11-26.jsonl', 'data/notes/other.jsonl', 'data/outcomes/x.jsonl']) {
      const result = apply([{ op: 'file.write', path, text: 'x' }]);
      expect(result.ok, path).toBe(false);
    }
    expect(apply([{ op: 'file.write', path: 'data/topics.json', text: '[]' }]).ok).toBe(true);
  });

  it('writes, renames and deletes, and a raw suite.yaml write replaces the manifest', () => {
    const result = applied([
      { op: 'file.write', path: 'scripts/check.mjs', text: 'console.log(1)\n' },
      { op: 'file.rename', from: 'scripts/check.mjs', to: 'scripts/verify.mjs' },
      { op: 'file.delete', path: 'agents/spare.md' },
      { op: 'file.write', path: 'suite.yaml', text: 'name: Raw\n' },
    ]);
    expect(Object.fromEntries(result.writes)).toEqual({ 'scripts/check.mjs': null, 'scripts/verify.mjs': 'console.log(1)\n', 'agents/spare.md': null });
    expect(result.manifestText).toBe('name: Raw\n');
    expect(apply([{ op: 'file.delete', path: 'nothing.txt' }])).toMatchObject({ ok: false, problems: [{ file: 'nothing.txt', message: 'There is no nothing.txt.' }] });
  });
});
