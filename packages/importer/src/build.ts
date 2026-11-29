import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import { loadSuite, type Suite } from '@dashagent/suite';
import type { ReviewFile } from '@dashagent/types';
import { parseDocument, stringify } from 'yaml';
import { rewriteActionRuns, scriptActions, type ScriptAction } from './action-runs';
import { toManifest, type Draft, type DraftAgent } from './draft';
import { fileHashes, toPosix } from './files';
import { parseMarkdown } from './frontmatter';
import { writeNativeFiles } from './native';
import { pathMap, rewriteCommand, rewriteOutside, rewritePaths, type PathMap, type SourceFolder } from './paths';
import { REPLACED } from './read/keep';
import type { LeftOut, OutsideCandidate, SourceSummary } from './summary';

/**
 * The build: summary + checked draft + the safe copy → a suite folder in an empty stage. Code writes every file:
 * `suite.yaml`, `AGENTS.md`, `agents/*.md`, the kept source files, `hooks/hooks.json` and `.mcp.json` in Claude's
 * format, each agent's native files (rulesync) and `CLAUDE.md`. The stage must then load with `loadSuite`.
 */

export interface BuildInput {
  summary: SourceSummary;
  /** A draft that passed `checkDraft`. */
  draft: Draft;
  /** The folder the summary was read from (inside the safe copy). */
  source: string;
  /** An empty folder for the suite. A sibling `<stage>.rs` folder is used, then removed, for rulesync's source tree. */
  stage: string;
  /** Outside candidates to copy in, by `to` (or `from`); every one when unset. */
  include?: string[];
}

export type BuildResult =
  | {
      ok: true;
      suite: Suite;
      /** Every file in the stage, with where it came from. */
      files: ReviewFile[];
      notes: string[];
      /** Kept and outside files the build didn't copy, and why (a clash with the suite's own file, switched off). */
      leftOut: LeftOut[];
      /**
       * M6d: wording that pointed outside the suite, rewritten to the suite folder, and direct runs of an action's
       * script, rewritten to the action, by file (the review lists each).
       */
      rewrites: TextRewrite[];
    }
  | { ok: false; problems: string[] };

/** One rewrite in an instructions file; `why` says why when it isn't that agents run in the suite folder. */
export interface TextRewrite {
  file: string;
  from: string;
  to: string;
  why?: string;
}

const ACTION_WHY = "so it runs with the suite's keys and its gate";

/** Text files whose moved paths the build rewrites. Code is never changed. */
const REWRITTEN = /\.(md|txt|ya?ml)$/i;
/** Kept files that are instructions, where outside wording is rewritten (M6d). */
const INSTRUCTIONS = /^(?:agents|skills|commands|prompts|instructions)\/.+\.md$/i;
export const SWITCHED_OFF = 'outside file switched off';

/** True when the review's `include` list takes the candidate (by its suite path or its source path). */
export function included(candidate: OutsideCandidate, include: string[] | undefined): boolean {
  return include === undefined || include.includes(candidate.to) || include.includes(candidate.from);
}

export async function buildSuite(input: BuildInput): Promise<BuildResult> {
  const stage = resolve(input.stage);
  if (existsSync(stage) && (await readdir(stage)).length > 0) return { ok: false, problems: [`${stage} is not empty.`] };
  await mkdir(stage, { recursive: true });
  const result = await build(input, stage);
  // A failed build leaves an empty stage, so the next submit can build into it again.
  if (!result.ok) {
    await rm(stage, { recursive: true, force: true });
    await mkdir(stage, { recursive: true });
  }
  return result;
}

async function build(input: BuildInput, stage: string): Promise<BuildResult> {
  const { summary, draft } = input;
  const source = resolve(input.source);
  const notes: string[] = [];
  const origin = new Map<string, ReviewFile['kind']>();
  const write = async (path: string, text: string, kind: ReviewFile['kind']) => {
    await mkdir(dirname(join(stage, path)), { recursive: true });
    await writeFile(join(stage, path), text);
    origin.set(path, kind);
  };

  const imported = summary.kind !== 'suite';
  const map = pathMap(summary, draft);
  // Only an agent project's instructions mean its own repo by "the repo root"; a plugin's mean the user's.
  const edits: Edits = {
    source: summary.kind === 'agentProject' ? (summary.sourceFolder ?? null) : null,
    actions: imported ? scriptActions(draft.actions) : [],
    rewrites: [],
    notes,
  };
  const outside = (file: string, text: string) => fixInstructions(file, text, edits);
  const owned = suiteOwned(summary, draft);
  const leftOut: LeftOut[] = [];
  const copiedFrom = new Map<string, string>();
  try {
    // Kept source files first. A file where the suite writes its own is left out, never overwritten.
    for (const { from, to } of summary.keep) {
      const files = summary.files.filter((path) => path === from || from === '' || path.startsWith(`${from}/`));
      for (const path of files) {
        const target = from === path ? to : toPosix(`${to}/${from === '' ? path : path.slice(from.length + 1)}`);
        if (copiedFrom.get(target) === path) continue;
        if (owned(target) || origin.has(target)) {
          leftOut.push({ path, reason: REPLACED });
          continue;
        }
        await copyKept(join(source, path), path, stage, target, imported ? map : null, edits);
        origin.set(target, 'copied');
        copiedFrom.set(target, path);
      }
    }
    for (const candidate of summary.outside?.files ?? []) {
      if (!included(candidate, input.include)) {
        leftOut.push({ path: candidate.from, reason: SWITCHED_OFF });
        continue;
      }
      for (const target of summary.outside!.copied.filter((path) => path === candidate.to || path.startsWith(`${candidate.to}/`))) {
        if (owned(target) || origin.has(target)) continue;
        const sourcePath = posix.join(candidate.from, posix.relative(candidate.to, target));
        await copyKept(join(summary.outside!.dir, ...target.split('/')), sourcePath, stage, target, map, edits);
        origin.set(target, 'copied');
      }
    }

    if (imported) {
      await write('suite.yaml', `# Imported by Dashagent from ${summary.detectedBy}.\n${stringify(toManifest(draft, summary))}`, 'suite');
      await write('AGENTS.md', `${outside('AGENTS.md', rewritePaths(draft.rules ?? `# ${draft.name}\n\n${draft.description ?? ''}`, map)).trim()}\n`, 'suite');
      for (const agent of draft.agents) {
        await write(`agents/${agent.name}.md`, await agentFile(agent, summary, source, map, (text) => outside(`agents/${agent.name}.md`, text)), 'agent');
      }
      if (summary.hooks.length > 0) await write('hooks/hooks.json', `${JSON.stringify(hooksFile(summary, map), null, 2)}\n`, 'copied');
      if (summary.mcpServers.length > 0) await write('.mcp.json', `${JSON.stringify(mcpFile(summary, map), null, 2)}\n`, 'copied');
    }
    if (summary.kind !== 'suite') notes.push(...(await userConfigNotes(stage, [...origin.keys()])));

    const before = await fileHashes(stage);
    await writeNativeFiles(stage, `${stage}.rs`);
    if (existsSync(join(stage, 'AGENTS.md'))) await writeFile(join(stage, 'CLAUDE.md'), '@AGENTS.md\n');
    const after = await fileHashes(stage);
    const changed = Object.keys(before).filter((path) => after[path] !== before[path]);
    if (changed.length > 0) return { ok: false, problems: changed.map((path) => `Generating the agents' files changed ${path}.`) };
    for (const path of Object.keys(after)) if (!(path in before)) origin.set(path, 'generated');

    const loaded = await loadSuite(stage);
    if (!loaded.ok) {
      return { ok: false, problems: loaded.problems.map((problem) => `${problem.file}${problem.line ? `:${problem.line}` : ''}: ${problem.message}`) };
    }
    // What would stop a step at launch. The importer's own output must never do that; a suite copied as it is
    // gets notes instead, since no agent can fix it.
    const launch = launchProblems(loaded.suite);
    if (launch.length > 0 && summary.kind !== 'suite') return { ok: false, problems: launch };
    notes.push(...launch.map((problem) => `Steps will fail until this is fixed: ${problem}`));
    const files: ReviewFile[] = [];
    for (const path of Object.keys(after).sort()) {
      files.push({ path, kind: origin.get(path) ?? 'copied', bytes: (await stat(join(stage, path))).size });
    }
    return { ok: true, suite: loaded.suite, files, notes, leftOut, rewrites: edits.rewrites };
  } catch (error) {
    return { ok: false, problems: [`The build failed: ${(error as Error).message}`] };
  }
}

/** Paths the suite writes itself or owns at run time (an imported suite only; a Dashagent suite is copied as it is). */
function suiteOwned(summary: SourceSummary, draft: Draft): (path: string) => boolean {
  if (summary.kind === 'suite') return () => false;
  const paths = new Set(['suite.yaml', 'agents.md', 'claude.md', 'rules.md', 'preferences.md', ...draft.agents.map((agent) => `agents/${agent.name}.md`.toLowerCase())]);
  if (summary.hooks.length > 0) paths.add('hooks/hooks.json');
  if (summary.mcpServers.length > 0) paths.add('.mcp.json');
  return (path) => paths.has(path.toLowerCase()) || /^dashboard\//i.test(path);
}

/** What the build changes in imported texts, collected for the review. */
interface Edits {
  /** Where an agent project was; null for other kinds, whose outside wording is never rewritten. */
  source: SourceFolder | null;
  /** The draft's script actions (an imported suite only): instructions run them through the action. */
  actions: ScriptAction[];
  rewrites: TextRewrite[];
  notes: string[];
}

/**
 * M6d: an instructions text with its outside wording pointed at the suite folder and its direct runs of an action's
 * script pointed at the action, each rewrite listed.
 */
function fixInstructions(file: string, text: string, edits: Edits): string {
  if (edits.source) {
    const fixed = rewriteOutside(text, edits.source);
    for (const item of fixed.rewrites) edits.rewrites.push({ file, ...item });
    text = fixed.text;
  }
  const runs = rewriteActionRuns(text, edits.actions);
  for (const item of runs.rewrites) edits.rewrites.push({ file, ...item, why: ACTION_WHY });
  return runs.text;
}

/**
 * Copies one kept or outside file (`from` on disk; `path` is its source path, for paths relative to it). With a path
 * map, text files get the suite's paths and wording that points outside the suite gets the suite folder; Markdown that
 * refers to the plugin's own folder gets suite-relative paths (steps run in the suite folder, and agents don't expand
 * these variables in skill text), and frontmatter hooks and MCP servers are taken out (they would run code the review
 * lists as not kept). Frontmatter that parses only with its values quoted (an unquoted colon) is written quoted, so
 * the suite loads. Unchanged files are copied byte for byte.
 */
async function copyKept(from: string, path: string, stage: string, target: string, map: PathMap | null, edits: Edits): Promise<void> {
  const to = join(stage, target);
  await mkdir(dirname(to), { recursive: true });
  if (map === null || !REWRITTEN.test(path)) return copyFile(from, to);
  const original = await readFile(from, 'utf8');
  let text = original;
  if (/\.md$/i.test(path)) {
    const skill = /^skills\/([^/]+)\//.exec(target)?.[1];
    text = text.replace(/\$\{CLAUDE_PLUGIN_ROOT\}\//g, './').replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, '.');
    if (skill) text = text.replace(/\$\{CLAUDE_SKILL_DIR\}/g, `skills/${skill}`);
    const { data, body, loose } = parseMarkdown(text);
    if (loose) edits.notes.push(`${target}: its frontmatter had an unquoted colon, so its values were quoted.`);
    if (data.hooks !== undefined || data.mcpServers !== undefined || loose) {
      const { hooks: _hooks, mcpServers: _servers, ...rest } = data;
      text = `---\n${stringify(rest).trimEnd()}\n---\n${body}\n`;
    }
  }
  text = rewritePaths(text, map, path);
  // Instructions only: a kept post or report keeps its own words.
  if (INSTRUCTIONS.test(target)) text = fixInstructions(target, text, edits);
  if (text === original) return copyFile(from, to);
  await writeFile(to, text);
}

/** An agent file: Claude's subagent format with `name`, `description` and `tier`; the body from the source or the draft. */
async function agentFile(agent: DraftAgent, summary: SourceSummary, source: string, map: PathMap, outside: (text: string) => string): Promise<string> {
  const known = agent.from ? summary.agents.find((item) => item.file === agent.from) : undefined;
  let body = agent.instructions ?? known?.body;
  if (body === undefined && agent.from) body = parseMarkdown(await readFile(join(source, agent.from), 'utf8')).body;
  if (body !== undefined) body = outside(rewritePaths(body, map, agent.from));
  const frontmatter: Record<string, unknown> = {
    name: agent.name,
    description: agent.description ?? known?.description ?? `The ${agent.name} step.`,
  };
  const tier = agent.tier ?? known?.tier;
  if (tier) frontmatter.tier = tier;
  const tools = agent.tools ?? known?.tools;
  if (tools && tools.length > 0) frontmatter.tools = tools.join(', ');
  if (known?.maxTurns) frontmatter.maxTurns = known.maxTurns;
  return `---\n${stringify(frontmatter).trimEnd()}\n---\n${(body ?? '').trim()}\n`;
}

/**
 * Each agent's native files again, from the canonical files a folder holds now (after an update's merge): the
 * previous ones go, rulesync writes new ones, and `CLAUDE.md` is `@AGENTS.md`. Returns the files it wrote.
 */
export async function regenerateNativeFiles(folder: string, work: string, previous: readonly string[]): Promise<string[]> {
  for (const path of previous) await rm(join(folder, ...path.split('/')), { force: true });
  const before = new Set(Object.keys(await fileHashes(folder)));
  await writeNativeFiles(folder, work);
  if (existsSync(join(folder, 'AGENTS.md'))) await writeFile(join(folder, 'CLAUDE.md'), '@AGENTS.md\n');
  const after = Object.keys(await fileHashes(folder));
  return after.filter((path) => !before.has(path) || path === 'CLAUDE.md').sort();
}

/** Renames a suite in its `suite.yaml`, keeping the file's comments and layout. */
export async function setSuiteName(folder: string, name: string): Promise<void> {
  const file = join(folder, 'suite.yaml');
  if (!existsSync(file)) return;
  const doc = parseDocument(await readFile(file, 'utf8'));
  doc.set('name', name);
  await writeFile(file, doc.toString());
}

/** The run-time MCP rules (task 6): only `${CLAUDE_PLUGIN_ROOT}` in a command line or URL; env and headers use declared keys. */
export function launchProblems(suite: Suite): string[] {
  const declared = new Set(suite.declares.keys.map((key) => key.name));
  const refs = (texts: string[]) =>
    [...new Set(texts.flatMap((text) => [...text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((match) => match[1]!)))].filter(
      (name) => name !== 'CLAUDE_PLUGIN_ROOT',
    );
  const problems: string[] = [];
  for (const server of suite.declares.mcpServers) {
    if (server.name.toLowerCase() === 'dashagent') problems.push(`.mcp.json: the name "${server.name}" is reserved for the app's own tools.`);
    const line = server.type === 'stdio' ? [server.command, ...server.args] : [server.url];
    const values = Object.values(server.type === 'stdio' ? server.env : server.headers);
    for (const name of refs(line)) problems.push(`.mcp.json: "${server.name}" puts \${${name}} in its command or URL.`);
    for (const name of refs(values).filter((item) => !declared.has(item))) {
      problems.push(`.mcp.json: "${server.name}" uses \${${name}}, which suite.yaml doesn't declare under keys.`);
    }
  }
  return problems;
}

function hooksFile(summary: SourceSummary, map: PathMap): { hooks: Record<string, unknown[]> } {
  const hooks: Record<string, Array<{ matcher?: string; hooks: unknown[] }>> = {};
  for (const hook of summary.hooks) {
    const groups = (hooks[hook.event] ??= []);
    let group = groups.find((item) => (item.matcher ?? null) === hook.matcher);
    if (!group) groups.push((group = { ...(hook.matcher ? { matcher: hook.matcher } : {}), hooks: [] }));
    group.hooks.push({ type: 'command', command: rewriteCommand(hook.command, map), ...(hook.timeout ? { timeout: hook.timeout } : {}) });
  }
  return { hooks };
}

function mcpFile(summary: SourceSummary, map: PathMap): { mcpServers: Record<string, unknown> } {
  const servers: Record<string, unknown> = {};
  for (const { server } of summary.mcpServers) {
    servers[server.name] =
      server.type === 'stdio'
        ? { command: rewriteCommand(server.command, map), ...(server.args.length > 0 ? { args: server.args.map((arg) => rewriteCommand(arg, map)) } : {}), ...(Object.keys(server.env).length > 0 ? { env: server.env } : {}) }
        : { type: 'http', url: server.url, ...(Object.keys(server.headers).length > 0 ? { headers: server.headers } : {}) };
  }
  return { mcpServers: servers };
}

async function userConfigNotes(stage: string, paths: string[]): Promise<string[]> {
  const notes: string[] = [];
  for (const path of paths.filter((item) => /\.md$/i.test(item))) {
    const text = await readFile(join(stage, path), 'utf8');
    for (const match of new Set([...text.matchAll(/\$\{user_config\.([A-Za-z0-9_]+)\}/g)].map((item) => item[1]!))) {
      notes.push(`\${user_config.${match}} in ${path} stands for the setup value "${match}".`);
    }
  }
  return notes;
}

