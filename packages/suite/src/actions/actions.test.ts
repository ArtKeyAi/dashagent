import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InputField } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { loadSuite } from '../load';
import { inputsSchema, parseActionOutput, renderArgs, renderValue } from './index';

const field = (id: string, type: InputField['type'], extra: Partial<InputField> = {}): InputField => ({
  id,
  type,
  title: id,
  description: null,
  required: false,
  default: null,
  options: [],
  ...extra,
});

describe('action templates', () => {
  it('fills inputs and record fields in one pass, one argument each, with no re-expansion', () => {
    const args = renderArgs(['posts/{{inputs.slug}}', '--status', '{{ inputs.status }}', '{{record.title}}', '{{inputs.missing}}'], { slug: 'a b; rm -rf /', status: '{{record.title}}' }, { title: '$(whoami) & x' });
    expect(args).toEqual(['posts/a b; rm -rf /', '--status', '{{record.title}}', '$(whoami) & x', '']);
  });

  it("keeps a lone template's type in MCP args, at any depth", () => {
    expect(renderValue({ path: '/v3/keywords', keyword: '{{inputs.keyword}}', limit: '{{inputs.limit}}', nested: ['k: {{inputs.keyword}}'] }, { keyword: 'shoes', limit: 5 }, null)).toEqual({
      path: '/v3/keywords',
      keyword: 'shoes',
      limit: 5,
      nested: ['k: shoes'],
    });
  });
});

describe('inputsSchema', () => {
  it('maps field types, choices, descriptions and what is required', () => {
    const schema = inputsSchema([
      field('slug', 'text', { required: true, description: 'The post' }),
      field('status', 'choice', { required: true, default: 'draft', options: ['draft', 'published'] }),
      field('count', 'number'),
      field('dry', 'toggle'),
    ]);
    expect(schema).toEqual({
      type: 'object',
      properties: {
        slug: { type: 'string', title: 'slug', description: 'The post' },
        status: { type: 'string', title: 'status', enum: ['draft', 'published'], default: 'draft' },
        count: { type: 'number', title: 'count' },
        dry: { type: 'boolean', title: 'dry' },
      },
      required: ['slug'],
      additionalProperties: false,
    });
  });
});

describe('parseActionOutput', () => {
  it('prefers the output file, else stdout that is all JSON; the summary is the last RESULT line, else the last line', () => {
    expect(parseActionOutput('checking\nRESULT: ok - 2 problems\nbye\n', '{"problems":2}')).toEqual({ output: { problems: 2 }, summary: '2 problems', ok: true });
    expect(parseActionOutput('{"a": [1, 2]}\n')).toEqual({ output: { a: [1, 2] }, summary: null, ok: null });
    expect(parseActionOutput('line one\nlast line\n', '')).toEqual({ output: null, summary: 'last line', ok: null });
    expect(parseActionOutput('RESULT: failed - no post\n')).toMatchObject({ summary: 'no post', ok: false });
    expect(parseActionOutput('{broken\n', 'not json')).toEqual({ output: null, summary: '{broken', ok: null });
  });
});

describe('the loader and actions', () => {
  it('refuses a quick action with a gate', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'dash-actions-'));
    try {
      mkdirSync(join(folder, 'helpers'));
      writeFileSync(join(folder, 'helpers', 'go.mjs'), "console.log('hi')\n");
      writeFileSync(join(folder, 'AGENTS.md'), '# SOP\n');
      writeFileSync(join(folder, 'suite.yaml'), 'name: Quick gate\nactions:\n  go:\n    run: helpers/go.mjs\n    quick: true\n    gate: { kind: send }\n');
      const loaded = await loadSuite(folder);
      expect(loaded.ok).toBe(false);
      expect(!loaded.ok && loaded.problems.map((problem) => problem.message).join(' ')).toContain("A quick action can't be gated.");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
