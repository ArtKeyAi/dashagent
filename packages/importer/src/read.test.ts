import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { copySource } from './copy';
import { detectSource } from './detect';
import { finishImport } from './finish';
import { readSource } from './read';
import { cleanTemps, tempDir } from './test-helpers';

afterAll(cleanTemps);

/** Writes files into a fresh folder, copies it, reads it and builds it with the baseline draft. */
async function importFiles(files: Record<string, string>) {
  const dir = await tempDir();
  const source = join(dir, 'source');
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(source, path, '..'), { recursive: true });
    await writeFile(join(source, path), text);
  }
  const copy = await copySource({ type: 'folder', path: source }, join(dir, 'src'));
  const detected = await detectSource(join(dir, 'src'));
  if (!detected.ok) throw new Error(detected.message);
  const summary = await readSource(join(dir, 'src'), detected.detection, { name: 'source', copy });
  const result = await finishImport({ summary, draft: summary.baseline, copy, source: join(dir, 'src'), stage: join(dir, 'stage') });
  return { dir, copy, summary, result };
}

describe('MCP servers follow the run-time rules', () => {
  it('keeps keys in env and headers only, under the names steps get, and leaves out what would fail at launch', async () => {
    const { summary, result, dir, copy } = await importFiles({
      'AGENTS.md': '# Tools\n',
      '.mcp.json': JSON.stringify({
        mcpServers: {
          camel: { type: 'http', url: 'https://camel.example.com/mcp', headers: { Authorization: 'Bearer ${apiKey}' } },
          fallback: { command: 'node', args: ['server.js'], env: { REGION: '${REGION:-eu}' } },
          inArgs: { command: 'node', args: ['server.js', '--token', '${TOKEN}'] },
          inUrl: { type: 'http', url: 'https://${TENANT}.example.com/mcp' },
          home: { command: 'node', args: ['server.js'], env: { DIR: '${HOME}/x' } },
          dashagent: { command: 'node', args: ['server.js'] },
          emptyUrl: { type: 'http', url: '' },
        },
      }),
      '.codex/config.toml': [
        '[mcp_servers.codex]',
        'url = "https://codex.example.com/mcp"',
        'bearer_token = "literal-token-1234567890"',
        '',
        '[mcp_servers.pass]',
        'command = "node"',
        'args = ["server.js"]',
        'env_vars = ["PATH", "LABELS_REGION"]',
      ].join('\n'),
    });
    if (!result.ok) throw new Error(result.problems.join('\n'));
    expect(summary.mcpServers.map((item) => item.server.name).sort()).toEqual(['camel', 'codex', 'fallback', 'pass']);
    const mcp = JSON.parse(await readFile(join(dir, 'stage', '.mcp.json'), 'utf8')).mcpServers;
    expect(mcp.camel.headers.Authorization).toBe('Bearer ${API_KEY}');
    expect(mcp.fallback.env.REGION).toBe('${REGION}');
    expect(mcp.pass.env).toEqual({ LABELS_REGION: '${LABELS_REGION}' });
    // The copy's scan turned the literal token into a reference before any reader saw it.
    expect(copy.secretsRemoved.map((item) => item.name)).toEqual(['BEARER_TOKEN']);
    expect(mcp.codex.headers.Authorization).toBe('Bearer ${BEARER_TOKEN}');
    expect(result.review.keys.map((key) => key.name).sort()).toEqual(['API_KEY', 'BEARER_TOKEN', 'LABELS_REGION', 'REGION']);
    const notes = summary.notes.join('\n');
    for (const name of ['inArgs', 'inUrl', 'home', 'dashagent', 'emptyUrl']) expect(notes).toContain(`"${name}"`);
  });
});

it('imports a coordinator pipeline with no agents and no steps as it is', async () => {
  const { summary, result } = await importFiles({
    'pipeline.yaml': 'name: Solo\nrunner: coordinator\n',
    'AGENTS.md': '# Solo\n\nDo the request yourself.\n',
  });
  expect(summary.kind).toBe('pipeline');
  if (!result.ok) throw new Error(result.problems.join('\n'));
  expect(result.review.runner).toBe('coordinator');
  expect(result.review.steps).toEqual([]);
});

it('imports a pipeline with only named workflows (no top-level steps) as it is, with no agent', async () => {
  const { summary, result } = await importFiles({
    'pipeline.yaml': 'name: Ranks\nscripts:\n  check: { run: scripts/check.mjs }\nworkflows:\n  check:\n    steps:\n      - script: check\n',
    'scripts/check.mjs': "console.log('ok');\n",
    'AGENTS.md': '# Ranks\n',
  });
  expect(summary.kind).toBe('pipeline');
  if (!result.ok) throw new Error(result.problems.join('\n'));
});

describe('removed secrets', () => {
  it("are listed, but don't become keys when they sit in code or tests rather than in a run-time config", async () => {
    const token = ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_');
    const { summary, copy } = await importFiles({
      'AGENTS.md': '# Reviewer\n',
      'test/fixtures.ts': `export const sampleToken = '${token}';\n`,
    });
    expect(copy.secretsRemoved.map((secret) => secret.path)).toEqual(['test/fixtures.ts']);
    expect(summary.keys).toEqual([]);
  });
});
