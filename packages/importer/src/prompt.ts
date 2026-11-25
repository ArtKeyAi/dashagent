import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { CopyReport } from './copy';
import { listFiles, looksLikeText, staysInside, toPosix, unsafePath } from './files';
import type { SourceSummary } from './summary';

/**
 * The import agent's prompt, and the pure helpers behind its bridge tools (`source_list`, `source_read`).
 * The agent only reads the safe copy and submits a draft; code writes every file.
 */

const TOTAL_BUDGET = 60_000;
const FILE_CAP = 8_000;
const READ_LIMIT = 20_000;

const INSTRUCTIONS = `You are importing an agent workflow into Dashagent, an app that runs pipelines of agent steps on the user's own agents.
Code has already read the source (a safe copy: secrets, keys and symlinks were removed) and written a baseline draft.
Your job: read the source and submit a better draft. You can't run anything, and you never write files yourself.

## Tools
- source_list: every file in the copy, with sizes.
- source_read: a file's text (pass offset to read on). Read whatever the summary and the files below leave unclear.
- import_submit: submit the draft (JSON). It answers with problems to fix, or that the draft was accepted.

## What to infer
- Steps: which agents run, in which order, and what each writes (outputs, relative paths such as out/notes.md). A run fails when a listed output is missing, so list only files a step writes on every run, whatever the user asks; a step driven by a free-form request has no outputs.
- Gates: a step that spends money, publishes, posts, sends a message or deletes gets a gate (kind money, publish, send or delete; approval for "ask before going on"). Give its price in cost when the text says one.
- paidActions: every such action, with its kind, the step that does it and the price if the text says one.
- Inputs (asked for each run, such as a topic) versus setup fields (asked once, such as a brand name or a style).
- Keys: secrets a step or server needs (API tokens), as environment variable names in capitals. Keys code already found are in the baseline; keep them.
- Domains: hosts the pipeline reaches, with why.
- Tiers: fast for simple, mechanical steps; standard by default; strong only for hard reasoning. minTier is the lowest tier you expect to work.
- requirements: programs it needs (node, python, git…), gpu (none, helps, required) and a short note.
- rules: AGENTS.md, rules for every step (keep the source's own rules text when it has one).
- notes: what the user should know (anything you couldn't map, assumptions you made).

## Rules
- Never invent scripts, hooks, MCP servers or commands: code found every one, and the review lists them. Mention the ones that matter in notes.
- Everything code found (hooks, bin/, scripts, MCP servers) is kept in the pipeline and can run when its steps run; hooks run without asking. Never write that any of it is left out, disabled or won't run.
- Each agent has either "from" (a source path, kept verbatim as its instructions: an agent, command or skill file) or "instructions" (text you write). Prefer "from" when a source file already holds the instructions.
- Names: letters, digits, - and _. Field ids start with a letter. A choice field needs options.
- Don't put secret values anywhere. Keys are names only.
- Keep it simple: no more steps than the source has work for.

When import_submit accepts the draft, reply DONE. If it lists problems, fix them and submit again.`;

export interface PromptOptions {
  copy?: CopyReport;
  /** Total size of the prompt's file section, in characters. */
  budget?: number;
}

export async function importPrompt(root: string, summary: SourceSummary, options: PromptOptions = {}): Promise<string> {
  const sections = [INSTRUCTIONS];
  sections.push(`## What code found\n\n\`\`\`json\n${JSON.stringify(summaryView(summary), null, 1)}\n\`\`\``);
  sections.push(`## Baseline draft\n\n\`\`\`json\n${JSON.stringify(summary.baseline, null, 1)}\n\`\`\``);

  const listing = await listSource(root);
  const tree = listing.map((file) => `${file.path} (${file.bytes} B)`);
  const skipped = (options.copy?.skipped ?? []).map((item) => `${item.path} (left out: ${item.reason})`);
  sections.push(`## Files\n\n${[...tree, ...skipped].slice(0, 400).join('\n')}${tree.length + skipped.length > 400 ? '\n…' : ''}`);

  let budget = options.budget ?? TOTAL_BUDGET;
  const texts: string[] = [];
  for (const path of mainFiles(summary, listing.map((file) => file.path))) {
    if (budget <= 500) break;
    const read = await readSourceFile(root, path, 0, Math.min(FILE_CAP, budget));
    if (!read.ok || read.binary) continue;
    const more = read.nextOffset !== null ? `\n[… ${read.total - read.nextOffset} more characters: source_read with offset ${read.nextOffset}]` : '';
    const block = `### ${path}\n\n\`\`\`\`\n${read.text}${more}\n\`\`\`\``;
    texts.push(block);
    budget -= block.length;
  }
  if (texts.length > 0) sections.push(`## Main files\n\n${texts.join('\n\n')}`);
  sections.push('Now read anything else you need, then call import_submit.');
  return sections.join('\n\n');
}

/** The summary without file bodies, for the prompt. */
function summaryView(summary: SourceSummary) {
  return {
    kind: summary.kind,
    detectedBy: summary.detectedBy,
    name: summary.name,
    title: summary.title,
    description: summary.description,
    agents: summary.agents.map(({ body: _body, ...agent }) => agent),
    skills: summary.skills,
    commands: summary.commands,
    mcpServers: summary.mcpServers.map(({ server, file }) => ({
      name: server.name,
      type: server.type,
      target: server.type === 'stdio' ? [server.command, ...server.args].join(' ') : server.url,
      file,
    })),
    hooks: summary.hooks,
    scripts: summary.scripts,
    keys: summary.keys,
    domains: summary.domains,
    inputs: summary.inputs,
    setup: summary.setup,
    requirements: summary.requirements,
    notes: summary.notes,
  };
}

/** The files worth showing first: manifests, rules, agents, commands, skills, the entry file, configs, then other Markdown. */
function mainFiles(summary: SourceSummary, files: string[]): string[] {
  const ordered = [
    '.claude-plugin/plugin.json',
    '.codex-plugin/plugin.json',
    'plugin.json',
    'pipeline.yaml',
    ...files.filter((path) => /^readme(\.md)?$/i.test(path)),
    'AGENTS.md',
    'CLAUDE.md',
    ...summary.agents.map((agent) => agent.file),
    ...summary.commands.map((command) => command.file),
    ...summary.skills.map((skill) => skill.file),
    ...files.filter((path) => /\.(ya?ml)$/i.test(path) && !path.includes('/')),
    ...files.filter((path) => /^\.archon\/workflows\//.test(path)),
    ...summary.mcpServers.map((server) => server.file),
    ...summary.hooks.map((hook) => hook.file),
    'server.json',
    '.mcp.json',
    ...files.filter((path) => /\.md$/i.test(path)),
  ];
  const present = new Set(files);
  return [...new Set(ordered)].filter((path) => present.has(path));
}

/** `source_list`: every file in the copy, with its size. */
export async function listSource(root: string): Promise<Array<{ path: string; bytes: number }>> {
  const files = await listFiles(root);
  return Promise.all(files.map(async (path) => ({ path, bytes: (await stat(join(root, path))).size })));
}

export type SourceRead =
  | { ok: true; path: string; text: string; binary: boolean; offset: number; nextOffset: number | null; total: number }
  | { ok: false; error: string };

/** `source_read`: a file's text from `offset`, refusing anything outside the copy. */
export async function readSourceFile(root: string, path: string, offset = 0, limit = READ_LIMIT): Promise<SourceRead> {
  const normal = toPosix(String(path ?? ''));
  if (!normal || unsafePath(normal) || !staysInside(normal)) return { ok: false, error: `"${path}" is not a path inside the source.` };
  const files = await listFiles(root);
  if (!files.includes(normal)) return { ok: false, error: `There is no file "${normal}" in the source. Call source_list.` };
  const data = await readFile(join(root, normal));
  if (!looksLikeText(data)) return { ok: true, path: normal, text: '', binary: true, offset: 0, nextOffset: null, total: data.length };
  const text = data.toString('utf8');
  const start = Math.max(0, Math.min(Math.floor(Number(offset) || 0), text.length));
  const end = Math.min(text.length, start + Math.max(1, Math.min(limit, READ_LIMIT)));
  return { ok: true, path: normal, text: text.slice(start, end), binary: false, offset: start, nextOffset: end < text.length ? end : null, total: text.length };
}
