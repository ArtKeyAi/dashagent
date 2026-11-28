import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import { loadPipeline, type Pipeline } from '@dashagent/pipeline';
import type { ReviewFile } from '@dashagent/types';
import { parseDocument, stringify } from 'yaml';
import { toManifest, type Draft, type DraftAgent } from './draft';
import { fileHashes, toPosix } from './files';
import { parseMarkdown } from './frontmatter';
import { writeNativeFiles } from './native';
import { pathMap, rewriteCommand, rewritePaths, type PathMap } from './paths';
import { REPLACED } from './read/keep';
import type { LeftOut, OutsideCandidate, SourceSummary } from './summary';

/**
 * The build: summary + checked draft + the safe copy → a pipeline folder in an empty stage. Code writes every file:
 * `pipeline.yaml`, `AGENTS.md`, `agents/*.md`, the kept source files, `hooks/hooks.json` and `.mcp.json` in Claude's
 * format, each agent's native files (rulesync) and `CLAUDE.md`. The stage must then load with `loadPipeline`.
 */

export interface BuildInput {
  summary: SourceSummary;
  /** A draft that passed `checkDraft`. */
  draft: Draft;
  /** The folder the summary was read from (inside the safe copy). */
  source: string;
  /** An empty folder for the pipeline. A sibling `<stage>.rs` folder is used, then removed, for rulesync's source tree. */
  stage: string;
  /** Outside candidates to copy in, by `to` (or `from`); every one when unset. */
  include?: string[];
}

export type BuildResult =
  | {
      ok: true;
      pipeline: Pipeline;
      /** Every file in the stage, with where it came from. */
      files: ReviewFile[];
      notes: string[];
      /** Kept and outside files the build didn't copy, and why (a clash with the pipeline's own file, switched off). */
      leftOut: LeftOut[];
    }
  | { ok: false; problems: string[] };

/** Text files whose moved paths the build rewrites. Code is never changed. */
const REWRITTEN = /\.(md|txt|ya?ml)$/i;
export const SWITCHED_OFF = 'outside file switched off';

/** True when the review's `include` list takes the candidate (by its pipeline path or its source path). */
export function included(candidate: OutsideCandidate, include: string[] | undefined): boolean {
  return include === undefined || include.includes(candidate.to) || include.includes(candidate.from);
}

export async function buildPipeline(input: BuildInput): Promise<BuildResult> {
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

  const imported = summary.kind !== 'pipeline';
  const map = pathMap(summary, draft);
  const owned = pipelineOwned(summary, draft);
  const leftOut: LeftOut[] = [];
  const copiedFrom = new Map<string, string>();
  try {
    // Kept source files first. A file where the pipeline writes its own is left out, never overwritten.
    for (const { from, to } of summary.keep) {
      const files = summary.files.filter((path) => path === from || from === '' || path.startsWith(`${from}/`));
      for (const path of files) {
        const target = from === path ? to : toPosix(`${to}/${from === '' ? path : path.slice(from.length + 1)}`);
        if (copiedFrom.get(target) === path) continue;
        if (owned(target) || origin.has(target)) {
          leftOut.push({ path, reason: REPLACED });
          continue;
        }
        await copyKept(join(source, path), path, stage, target, imported ? map : null);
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
        await copyKept(join(summary.outside!.dir, ...target.split('/')), sourcePath, stage, target, map);
        origin.set(target, 'copied');
      }
    }

    if (imported) {
      await write('pipeline.yaml', `# Imported by Dashagent from ${summary.detectedBy}.\n${stringify(toManifest(draft, summary))}`, 'pipeline');
      await write('AGENTS.md', `${rewritePaths(draft.rules ?? `# ${draft.name}\n\n${draft.description ?? ''}`, map).trim()}\n`, 'pipeline');
      for (const agent of draft.agents) {
        await write(`agents/${agent.name}.md`, await agentFile(agent, summary, source, map), 'agent');
      }
      if (summary.hooks.length > 0) await write('hooks/hooks.json', `${JSON.stringify(hooksFile(summary, map), null, 2)}\n`, 'copied');
      if (summary.mcpServers.length > 0) await write('.mcp.json', `${JSON.stringify(mcpFile(summary, map), null, 2)}\n`, 'copied');
    }
    if (summary.kind !== 'pipeline') notes.push(...(await userConfigNotes(stage, [...origin.keys()])));

    const before = await fileHashes(stage);
    await writeNativeFiles(stage, `${stage}.rs`);
    if (existsSync(join(stage, 'AGENTS.md'))) await writeFile(join(stage, 'CLAUDE.md'), '@AGENTS.md\n');
    const after = await fileHashes(stage);
    const changed = Object.keys(before).filter((path) => after[path] !== before[path]);
    if (changed.length > 0) return { ok: false, problems: changed.map((path) => `Generating the agents' files changed ${path}.`) };
    for (const path of Object.keys(after)) if (!(path in before)) origin.set(path, 'generated');

    const loaded = await loadPipeline(stage);
    if (!loaded.ok) {
      return { ok: false, problems: loaded.problems.map((problem) => `${problem.file}${problem.line ? `:${problem.line}` : ''}: ${problem.message}`) };
    }
    // What would stop a step at launch. The importer's own output must never do that; a pipeline copied as it is
    // gets notes instead, since no agent can fix it.
    const launch = launchProblems(loaded.pipeline);
    if (launch.length > 0 && summary.kind !== 'pipeline') return { ok: false, problems: launch };
    notes.push(...launch.map((problem) => `Steps will fail until this is fixed: ${problem}`));
    const files: ReviewFile[] = [];
    for (const path of Object.keys(after).sort()) {
      files.push({ path, kind: origin.get(path) ?? 'copied', bytes: (await stat(join(stage, path))).size });
    }
    return { ok: true, pipeline: loaded.pipeline, files, notes, leftOut };
  } catch (error) {
    return { ok: false, problems: [`The build failed: ${(error as Error).message}`] };
  }
}

/** Paths the pipeline writes itself or owns at run time (an imported pipeline only; a Dashagent pipeline is copied as it is). */
function pipelineOwned(summary: SourceSummary, draft: Draft): (path: string) => boolean {
  if (summary.kind === 'pipeline') return () => false;
  const paths = new Set(['pipeline.yaml', 'agents.md', 'claude.md', 'rules.md', 'preferences.md', ...draft.agents.map((agent) => `agents/${agent.name}.md`.toLowerCase())]);
  if (summary.hooks.length > 0) paths.add('hooks/hooks.json');
  if (summary.mcpServers.length > 0) paths.add('.mcp.json');
  return (path) => paths.has(path.toLowerCase()) || /^dashboard\//i.test(path);
}

/**
 * Copies one kept or outside file (`from` on disk; `path` is its source path, for paths relative to it). With a path
 * map, text files get the pipeline's paths; Markdown that refers to the plugin's own folder gets pipeline-relative
 * paths (steps run in the pipeline folder, and agents don't expand these variables in skill text), and frontmatter
 * hooks and MCP servers are taken out (they would run code the review lists as not kept). Unchanged files are copied
 * byte for byte.
 */
async function copyKept(from: string, path: string, stage: string, target: string, map: PathMap | null): Promise<void> {
  const to = join(stage, target);
  await mkdir(dirname(to), { recursive: true });
  if (map === null || !REWRITTEN.test(path)) return copyFile(from, to);
  const original = await readFile(from, 'utf8');
  let text = original;
  if (/\.md$/i.test(path)) {
    const skill = /^skills\/([^/]+)\//.exec(target)?.[1];
    text = text.replace(/\$\{CLAUDE_PLUGIN_ROOT\}\//g, './').replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, '.');
    if (skill) text = text.replace(/\$\{CLAUDE_SKILL_DIR\}/g, `skills/${skill}`);
    const { data, body } = parseMarkdown(text);
    if (data.hooks !== undefined || data.mcpServers !== undefined) {
      const { hooks: _hooks, mcpServers: _servers, ...rest } = data;
      text = `---\n${stringify(rest).trimEnd()}\n---\n${body}\n`;
    }
  }
  text = rewritePaths(text, map, path);
  if (text === original) return copyFile(from, to);
  await writeFile(to, text);
}

/** An agent file: Claude's subagent format with `name`, `description` and `tier`; the body from the source or the draft. */
async function agentFile(agent: DraftAgent, summary: SourceSummary, source: string, map: PathMap): Promise<string> {
  const known = agent.from ? summary.agents.find((item) => item.file === agent.from) : undefined;
  let body = agent.instructions ?? known?.body;
  if (body === undefined && agent.from) body = parseMarkdown(await readFile(join(source, agent.from), 'utf8')).body;
  if (body !== undefined) body = rewritePaths(body, map, agent.from);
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

/** Renames a pipeline in its `pipeline.yaml`, keeping the file's comments and layout. */
export async function setPipelineName(folder: string, name: string): Promise<void> {
  const file = join(folder, 'pipeline.yaml');
  if (!existsSync(file)) return;
  const doc = parseDocument(await readFile(file, 'utf8'));
  doc.set('name', name);
  await writeFile(file, doc.toString());
}

/** The run-time MCP rules (task 6): only `${CLAUDE_PLUGIN_ROOT}` in a command line or URL; env and headers use declared keys. */
export function launchProblems(pipeline: Pipeline): string[] {
  const declared = new Set(pipeline.declares.keys.map((key) => key.name));
  const refs = (texts: string[]) =>
    [...new Set(texts.flatMap((text) => [...text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((match) => match[1]!)))].filter(
      (name) => name !== 'CLAUDE_PLUGIN_ROOT',
    );
  const problems: string[] = [];
  for (const server of pipeline.declares.mcpServers) {
    if (server.name.toLowerCase() === 'dashagent') problems.push(`.mcp.json: the name "${server.name}" is reserved for the app's own tools.`);
    const line = server.type === 'stdio' ? [server.command, ...server.args] : [server.url];
    const values = Object.values(server.type === 'stdio' ? server.env : server.headers);
    for (const name of refs(line)) problems.push(`.mcp.json: "${server.name}" puts \${${name}} in its command or URL.`);
    for (const name of refs(values).filter((item) => !declared.has(item))) {
      problems.push(`.mcp.json: "${server.name}" uses \${${name}}, which pipeline.yaml doesn't declare under keys.`);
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

