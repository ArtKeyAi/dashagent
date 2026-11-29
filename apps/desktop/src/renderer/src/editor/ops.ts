import { DEFAULT_WORKFLOW, type EditableFile, type InputField, type Tier, type WorkflowInfo, type WorkflowInput } from '@dashagent/types';

/**
 * The editor's pure parts: a draft's ops for `suites.edit`, `preferences.md`'s front matter, the file tree and a
 * file's language. No React, no CodeMirror.
 */

// ---- Lists ------------------------------------------------------------------------------------

/** Moves the item at `from` to `to`, for Alt+↑/↓. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

// ---- Workflows ---------------------------------------------------------------------------------

/** A workflow as the editor edits it: a saved task's fields. */
export interface WorkflowFields {
  title: string;
  description: string;
  inputs: InputField[];
  /** What the orchestrator does. Empty for the default workflow, which follows the SOP (AGENTS.md). */
  instructions: string;
  /** The subagents it may use; null or empty for every one. */
  agents: string[] | null;
  /** Null while the field is blank. */
  maxTurns: number | null;
  tier: Tier | null;
}

export function workflowFields(workflow: WorkflowInfo): WorkflowFields {
  return {
    title: workflow.title,
    description: workflow.description ?? '',
    inputs: workflow.inputs,
    instructions: workflow.instructions ?? '',
    agents: workflow.agents,
    maxTurns: workflow.maxTurns,
    tier: workflow.tier ?? null,
  };
}

/**
 * Only the fields that changed, so the service rewrites nothing else. Null when nothing did. The default workflow is
 * the SOP: only its title (the suite's name), description and inputs change here.
 */
export function workflowChanges(id: string, before: WorkflowFields | null, after: WorkflowFields): WorkflowInput | null {
  const input: WorkflowInput = {};
  const isNew = before === null;
  if (isNew || before.title !== after.title) input.title = after.title.trim() || null;
  if (isNew || before.description !== after.description) input.description = after.description.trim() || null;
  if (isNew ? after.inputs.length > 0 : JSON.stringify(before.inputs) !== JSON.stringify(after.inputs)) input.inputs = after.inputs;
  if (id !== DEFAULT_WORKFLOW) {
    if (isNew || before.instructions !== after.instructions) input.instructions = after.instructions;
    if (isNew || JSON.stringify(before.agents) !== JSON.stringify(after.agents)) input.agents = after.agents;
    if (isNew || before.maxTurns !== after.maxTurns) input.maxTurns = after.maxTurns;
    if (isNew || before.tier !== after.tier) input.tier = after.tier;
  }
  return Object.keys(input).length > 0 ? input : null;
}

/** A workflow id from its title: lowercase letters, digits and -, starting with a letter, at most 40. */
export function workflowId(title: string, taken: string[] = []): string {
  const base =
    title
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^[^a-z]+/, '')
      .slice(0, 36)
      .replace(/-+$/, '') || 'workflow';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

export const WORKFLOW_ID = /^[a-z][a-z0-9-]{0,39}$/;
export const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

// ---- Rules -------------------------------------------------------------------------------------

/** What's wrong with one rule, as the service checks it: one line, at most 300 characters. */
export function ruleProblem(rule: string): string | null {
  if (!rule.trim()) return 'Write the rule, or remove it.';
  if (/[\r\n]/.test(rule)) return 'Keep each rule to one line.';
  if (rule.length > 300) return `Keep it under 300 characters (it has ${rule.length}).`;
  return null;
}

export const countWords = (lines: string[]) => lines.join(' ').split(/\s+/).filter(Boolean).length;

// ---- preferences.md ----------------------------------------------------------------------------

/**
 * Splits a Markdown file's front matter from its body. `head` keeps every byte of the front matter, its closing line
 * and that line's newline, so `head + body` is the file again.
 */
export function splitFrontMatter(text: string): { head: string; body: string } {
  const open = /^---\r?\n/.exec(text);
  if (!open) return { head: '', body: text };
  const close = /^---[ \t]*(\r?\n|$)/m;
  const rest = text.slice(open[0].length);
  const match = close.exec(rest);
  if (!match) return { head: '', body: text };
  const end = open[0].length + match.index + match[0].length;
  return { head: text.slice(0, end), body: text.slice(end) };
}

// ---- Files -------------------------------------------------------------------------------------

export type TreeNode =
  | { kind: 'folder'; name: string; path: string; children: TreeNode[] }
  | { kind: 'file'; name: string; path: string; file: EditableFile };

/** The flat file list as a tree: folders first, then files, each alphabetical. */
export function fileTree(files: EditableFile[]): TreeNode[] {
  const root: TreeNode[] = [];
  const folders = new Map<string, TreeNode[]>([['', root]]);
  const folderOf = (path: string): TreeNode[] => {
    const found = folders.get(path);
    if (found) return found;
    const cut = path.lastIndexOf('/');
    const parent = folderOf(cut < 0 ? '' : path.slice(0, cut));
    const children: TreeNode[] = [];
    parent.push({ kind: 'folder', name: path.slice(cut + 1), path, children });
    folders.set(path, children);
    return children;
  };
  for (const file of files) {
    const cut = file.path.lastIndexOf('/');
    folderOf(cut < 0 ? '' : file.path.slice(0, cut)).push({ kind: 'file', name: file.path.slice(cut + 1), path: file.path, file });
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.kind !== b.kind ? (a.kind === 'folder' ? -1 : 1) : a.name.localeCompare(b.name)));
    for (const node of nodes) if (node.kind === 'folder') sort(node.children);
  };
  sort(root);
  return root;
}

export type LanguageId = 'yaml' | 'markdown' | 'json' | 'javascript' | 'typescript' | 'jsx' | 'tsx' | 'python' | 'shell';

const extensions: Record<string, LanguageId> = {
  yaml: 'yaml',
  yml: 'yaml',
  md: 'markdown',
  markdown: 'markdown',
  json: 'json',
  jsonc: 'json',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  py: 'python',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
};

/** The mode a file opens in, by its extension (or a shell script's name under `bin/`). Null: plain text. */
export function languageOf(path: string): LanguageId | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  if (dot > 0) return extensions[name.slice(dot + 1).toLowerCase()] ?? null;
  return path.startsWith('bin/') ? 'shell' : null;
}

/** A path the user typed: forward slashes, no leading `./` or `/`. */
export function cleanPath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
}
