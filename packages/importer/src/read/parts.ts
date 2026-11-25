import { posix } from 'node:path';
import type { InputField } from '@dashagent/types';
import { asString, asStrings, isRecord, readText } from '../files';
import { parseMarkdown } from '../frontmatter';
import { fieldId, slug, tierFromModel, titleOf } from '../names';
import { parse as parseTomlText } from 'smol-toml';
import type { Harness, SourceAgent } from '../summary';
import { keep, note, type Bag } from './collect';

/** Readers for the pieces every agent format shares: agent files, skills, commands and rules. */

const CLAUDE_TOOLS = ['Read', 'Write', 'Edit', 'MultiEdit', 'Bash', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'NotebookEdit', 'TodoWrite', 'Task'];

/** A Markdown agent (Claude, OpenCode, Antigravity): frontmatter plus instructions. */
export async function readMarkdownAgent(bag: Bag, path: string, harness: Harness): Promise<SourceAgent | null> {
  const text = await readText(bag.root, path);
  if (text === null) return null;
  const { data, body, error } = parseMarkdown(text);
  if (error) note(bag, `${path}: the frontmatter didn't parse (${error}); only its text was read.`);
  const name = slug(asString(data.name) ?? posix.basename(path).replace(/\.md$/i, ''));
  const model = asString(data.model);
  const tools = Array.isArray(data.tools) || typeof data.tools === 'string' ? claudeTools(asStrings(data.tools)) : null;
  return addAgent(bag, {
    name,
    description: asString(data.description),
    tier: tierOf(data.tier) ?? tierFromModel(model, asString(data.effort)),
    tools,
    maxTurns: typeof data.maxTurns === 'number' ? data.maxTurns : typeof data.steps === 'number' ? data.steps : null,
    model,
    body,
    file: path,
    harness,
  });
}

/** A Codex agent: `.codex/agents/*.toml` with `developer_instructions`. */
export async function readCodexAgent(bag: Bag, path: string): Promise<SourceAgent | null> {
  let data: Record<string, unknown>;
  try {
    data = parseTomlText((await readText(bag.root, path)) ?? '') as Record<string, unknown>;
  } catch (error) {
    note(bag, `${path} could not be read (${(error as Error).message}).`);
    return null;
  }
  const model = asString(data.model);
  const readOnly = data.sandbox_mode === 'read-only';
  if (isRecord(data.mcp_servers)) note(bag, `${path} names its own MCP servers; they aren't kept.`);
  return addAgent(bag, {
    name: slug(asString(data.name) ?? posix.basename(path).replace(/\.toml$/i, '')),
    description: asString(data.description),
    tier: tierFromModel(model, asString(data.model_reasoning_effort)),
    tools: readOnly ? ['Read', 'Grep', 'Glob'] : null,
    maxTurns: null,
    model,
    body: asString(data.developer_instructions) ?? '',
    file: path,
    harness: 'codex',
  });
}

function addAgent(bag: Bag, agent: SourceAgent): SourceAgent | null {
  const clash = bag.agents.find((item) => item.name === agent.name);
  if (clash) {
    note(bag, `Two agents are called "${agent.name}" (${clash.file} and ${agent.file}); the first was kept.`);
    return null;
  }
  bag.agents.push(agent);
  return agent;
}

function tierOf(value: unknown) {
  return value === 'fast' || value === 'standard' || value === 'strong' ? value : null;
}

/** Claude tool names from a frontmatter list, `Bash(git:*)` kept as `Bash`. Null when none are Claude tools. */
function claudeTools(list: string[]): string[] | null {
  const names = [...new Set(list.map((item) => item.replace(/\(.*$/, '').trim()).filter((item) => CLAUDE_TOOLS.includes(item) || item.startsWith('mcp__')))];
  return names.length > 0 ? names : null;
}

/** A skill folder (`<folder>/SKILL.md`), kept as `skills/<name>/`. `folder` is empty for a source that is the skill. */
export async function readSkill(bag: Bag, folder: string): Promise<void> {
  const file = folder ? `${folder}/SKILL.md` : 'SKILL.md';
  const text = await readText(bag.root, file);
  if (text === null) return;
  const { data, error } = parseMarkdown(text);
  if (error) note(bag, `${file}: the frontmatter didn't parse (${error}).`);
  const name = slug(folder ? posix.basename(folder) : asString(data.name) ?? 'skill', 'skill');
  if (bag.skills.some((skill) => skill.name === name)) {
    note(bag, `Two skills are called "${name}"; ${file} was left out.`);
    return;
  }
  bag.skills.push({ name, description: asString(data.description), folder, file });
  keep(bag, folder, `skills/${name}`);
}

/** A command file, kept as `commands/<name>.md`. */
export async function readCommand(bag: Bag, path: string): Promise<void> {
  const text = await readText(bag.root, path);
  if (text === null) return;
  const { data } = parseMarkdown(text);
  const name = slug(posix.basename(path).replace(/\.md$/i, ''), 'command');
  if (bag.commands.some((command) => command.name === name)) {
    note(bag, `Two commands are called "${name}"; ${path} was left out.`);
    return;
  }
  bag.commands.push({ name, description: asString(data.description), file: path, argumentHint: asString(data['argument-hint']) });
  keep(bag, path, `commands/${name}.md`);
}

/** `AGENTS.md`, else a `CLAUDE.md` that is more than `@AGENTS.md`. */
export async function readRules(bag: Bag): Promise<{ file: string; text: string } | null> {
  const agents = await readText(bag.root, 'AGENTS.md');
  if (agents?.trim()) return { file: 'AGENTS.md', text: agents.trim() };
  const claude = await readText(bag.root, 'CLAUDE.md');
  const text = claude?.replace(/^@\S+\s*$/gm, '').trim();
  return text ? { file: 'CLAUDE.md', text } : null;
}

/** Skill folders directly under `dir` (each with a SKILL.md). */
export function skillFolders(bag: Bag, dir: string): string[] {
  const prefix = dir ? `${dir}/` : '';
  return [...bag.files]
    .filter((path) => path.startsWith(prefix) && /^[^/]+\/SKILL\.md$/i.test(path.slice(prefix.length)))
    .map((path) => path.slice(0, -'/SKILL.md'.length))
    .sort();
}

/** Files directly under `dir` with one of the extensions. */
export function filesIn(bag: Bag, dir: string, ext: RegExp, recursive = false): string[] {
  const prefix = `${dir}/`;
  return [...bag.files].filter((path) => path.startsWith(prefix) && ext.test(path) && (recursive || !path.slice(prefix.length).includes('/'))).sort();
}

/** Keeps whole folders that hold a source's code and data, when they exist. */
export function keepFolders(bag: Bag, folders: string[]): void {
  for (const folder of folders) if ([...bag.files].some((path) => path.startsWith(`${folder}/`))) keep(bag, folder);
}

/** An input or setup field from a loose description (Goose parameters, plugin userConfig, Archon inputs). */
export function field(options: {
  id: string;
  type: InputField['type'];
  title?: string | null;
  description?: string | null;
  required?: boolean;
  default?: unknown;
  options?: string[];
}): InputField {
  const id = fieldId(options.id);
  const choices = options.type === 'choice' ? (options.options ?? []).map(String) : [];
  let value: InputField['default'] = null;
  const raw = options.default;
  if (options.type === 'number' && typeof raw === 'number') value = raw;
  else if (options.type === 'toggle' && typeof raw === 'boolean') value = raw;
  else if (options.type !== 'number' && options.type !== 'toggle' && (typeof raw === 'string' || typeof raw === 'number')) {
    value = String(raw);
    if (options.type === 'choice' && !choices.includes(value)) value = null;
  }
  return {
    id,
    type: options.type,
    title: options.title?.slice(0, 100) || titleOf(id),
    description: options.description?.slice(0, 500) ?? null,
    required: options.required ?? false,
    default: value,
    options: choices,
  };
}
