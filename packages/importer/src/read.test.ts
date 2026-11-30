import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { copySource } from './copy';
import { detectSource } from './detect';
import { listFiles } from './files';
import { finishImport } from './finish';
import { readSource } from './read';
import { REGENERATED, REPLACED } from './read/keep';
import { cleanTemps, tempDir } from './test-helpers';

afterAll(cleanTemps);

const EXAMPLES = join(import.meta.dirname, '..', '..', 'suite', 'examples');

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

it('imports a suite with no subagents as it is: the SOP, run by the orchestrator alone', async () => {
  const { summary, result } = await importFiles({
    'suite.yaml': 'name: Solo\n',
    'AGENTS.md': '# Solo\n\nDo the request yourself.\n',
  });
  expect(summary.kind).toBe('suite');
  if (!result.ok) throw new Error(result.problems.join('\n'));
  expect(result.review.workflows).toEqual([expect.objectContaining({ id: 'default', instructions: null, agents: [] })]);
});

it('imports a suite with actions and saved tasks as it is, with no agent', async () => {
  const { summary, result } = await importFiles({
    'suite.yaml': 'name: Ranks\nactions:\n  check: { run: helpers/check.mjs, quick: true }\nworkflows:\n  rank:\n    instructions: Check the ranks.\n',
    'helpers/check.mjs': "console.log('ok');\n",
    'AGENTS.md': '# Ranks\n',
  });
  expect(summary.kind).toBe('suite');
  if (!result.ok) throw new Error(result.problems.join('\n'));
  expect(result.review.actions).toEqual([expect.objectContaining({ name: 'check', kind: 'script', quick: true, gate: null })]);
  expect(result.review.workflows.map((workflow) => workflow.id)).toEqual(['default', 'rank']);
});

it("lists a bundled MCP server's own program once, with its server: not as a script without an action, and every server declared", async () => {
  const dir = await tempDir();
  const copy = await copySource({ type: 'folder', path: join(EXAMPLES, 'sales') }, join(dir, 'src'));
  const detected = await detectSource(join(dir, 'src'));
  if (!detected.ok) throw new Error(detected.message);
  const summary = await readSource(join(dir, 'src'), detected.detection, { name: 'sales', copy });
  const result = await finishImport({ summary, draft: summary.baseline, copy, source: join(dir, 'src'), stage: join(dir, 'stage') });
  if (!result.ok) throw new Error(result.problems.join('\n'));
  const { scripts } = result.review;
  // Four servers run bin/fake-mcp.mjs; the file is in their command lines, not a row of its own.
  expect(scripts.filter((script) => script.path === 'bin/fake-mcp.mjs')).toEqual([]);
  const servers = scripts.filter((script) => script.kind === 'mcpCommand');
  expect(servers).toHaveLength(4);
  expect(servers.every((script) => script.declared && script.kept)).toBe(true);
  expect(scripts.filter((script) => script.newAction)).toEqual([]);
});

it("names the source file the SOP comes from, and none when the source has no instructions file", async () => {
  const claude = await importFiles({ 'CLAUDE.md': '# Notes\n\nKeep short notes.\n', '.claude/agents/writer.md': '---\nname: writer\n---\nWrite.\n' });
  if (!claude.result.ok) throw new Error(claude.result.problems.join('\n'));
  expect(claude.result.review.sopFrom).toBe('CLAUDE.md');
  const skill = await importFiles({ 'SKILL.md': '---\nname: word-count\ndescription: Counts words.\n---\nCount the words.\n' });
  if (!skill.result.ok) throw new Error(skill.result.problems.join('\n'));
  expect(skill.result.review.sopFrom).toBeNull();
});

describe('the keep rule for a folder', () => {
  it('keeps every file, leaves out what the suite owns, and keeps a hook written with a quoted project dir', async () => {
    const { summary, result, dir } = await importFiles({
      'AGENTS.md': '# Docs\n\nThe writer reads docs/style.md.\n',
      'docs/style.md': '# Style\n',
      'rules.md': '# Learned rules from somewhere else\n',
      'dashboard/App.tsx': 'export default () => null;\n',
      'agents/writer.md': '---\nname: writer\n---\nWrite.\n',
      '.claude/hooks/check.sh': 'echo ok\n',
      '.claude/settings.json': JSON.stringify({
        hooks: {
          Stop: [{ hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/check.sh' }, { type: 'command', command: 'node ../shared/notify.mjs' }] }],
        },
      }),
    });
    if (!result.ok) throw new Error(result.problems.join('\n'));
    const stage = await listFiles(join(dir, 'stage'));
    expect(stage).toEqual(expect.arrayContaining(['docs/style.md', '.claude/hooks/check.sh']));
    expect(stage.some((path) => path.startsWith('dashboard/'))).toBe(false);
    expect(await readFile(join(dir, 'stage', 'agents', 'writer.md'), 'utf8')).toContain('Write.');
    expect(result.review.hasDashboard).toBe(false);
    expect(result.review.skipped).toEqual(
      expect.arrayContaining([
        { path: 'rules.md', reason: REPLACED },
        { path: 'dashboard/App.tsx', reason: REPLACED },
        { path: 'agents/writer.md', reason: REGENERATED },
        { path: '.claude/settings.json', reason: REGENERATED },
      ]),
    );
    expect(summary.outsideRefs).toEqual([{ token: '../shared/notify.mjs', foundIn: '.claude/settings.json' }]);
  });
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
