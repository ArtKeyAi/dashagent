import type { AgentInput, EditOp, EditableFile, InputField, StepInfo, StepInput, Tier, WorkflowInfo, WorkflowInput } from '@dashagent/types';

/**
 * The editor's pure parts: a draft's ops for `pipelines.edit`, `preferences.md`'s front matter, the file tree and a
 * file's language. No React, no CodeMirror.
 */

// ---- Steps -------------------------------------------------------------------------------------

/** A step in the editor's draft: one that was loaded (by its index then), or one added since. */
export type DraftStep =
  | { key: string; kind: 'existing'; index: number; info: StepInfo; enabled: boolean }
  | { key: string; kind: 'new'; step: StepInput; newAgent?: AgentInput; enabled: boolean };

export function draftSteps(steps: StepInfo[]): DraftStep[] {
  return steps.map((info, index) => ({ key: `s${index}-${info.id}`, kind: 'existing', index, info, enabled: info.enabled !== false }));
}

/**
 * The ops that turn a workflow's `count` loaded steps into `draft`, in the order the service applies them (each op sees
 * the ones before): removals from the end, then moves into the draft's order, then switches, then additions at their
 * place. Indexes count every step, turned off ones included.
 */
export function stepOps(workflow: string, count: number, draft: DraftStep[]): EditOp[] {
  const ops: EditOp[] = [];
  const kept = draft.flatMap((step) => (step.kind === 'existing' ? [step] : []));
  const keptIndexes = new Set(kept.map((step) => step.index));
  for (let index = count - 1; index >= 0; index--) {
    if (!keptIndexes.has(index)) ops.push({ op: 'step.remove', workflow, index });
  }
  const current = [...keptIndexes].sort((a, b) => a - b);
  kept.forEach((step, target) => {
    const from = current.indexOf(step.index);
    if (from === target) return;
    ops.push({ op: 'step.move', workflow, from, to: target });
    current.splice(from, 1);
    current.splice(target, 0, step.index);
  });
  kept.forEach((step, index) => {
    if (step.enabled !== (step.info.enabled !== false)) ops.push({ op: 'step.toggle', workflow, index, enabled: step.enabled });
  });
  draft.forEach((step, index) => {
    if (step.kind !== 'new') return;
    ops.push({ op: 'step.add', workflow, index, step: step.step, ...(step.newAgent ? { newAgent: step.newAgent } : {}) });
    if (!step.enabled) ops.push({ op: 'step.toggle', workflow, index, enabled: false });
  });
  return ops;
}

/** Moves the item at `from` to `to`, for Alt+↑/↓. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

// ---- Workflows ---------------------------------------------------------------------------------

/**
 * A workflow as the editor edits it. The contract's `WorkflowInfo` doesn't carry a free workflow's instructions or
 * tier yet (reported in ui-b.md); they're read here when the detail has them, and are null when it doesn't.
 */
export interface WorkflowFields {
  title: string;
  description: string;
  inputs: InputField[];
  instructions: string | null;
  agents: string[] | null;
  maxTurns: number | null;
  tier: Tier | null;
}

type WithExtras = WorkflowInfo & { instructions?: unknown; tier?: unknown };

export function workflowFields(workflow: WorkflowInfo): WorkflowFields {
  const extras = workflow as WithExtras;
  return {
    title: workflow.title,
    description: workflow.description ?? '',
    inputs: workflow.inputs,
    instructions: typeof extras.instructions === 'string' ? extras.instructions : null,
    agents: workflow.kind === 'free' ? workflow.agents : null,
    maxTurns: workflow.maxTurns,
    tier: extras.tier === 'fast' || extras.tier === 'standard' || extras.tier === 'strong' ? extras.tier : null,
  };
}

/** Only the fields that changed, so the service rewrites nothing else. Null when nothing did. */
export function workflowChanges(kind: WorkflowInfo['kind'], before: WorkflowFields | null, after: WorkflowFields): WorkflowInput | null {
  const input: WorkflowInput = {};
  const isNew = before === null;
  if (isNew || before.title !== after.title) input.title = after.title.trim() || null;
  if (isNew || before.description !== after.description) input.description = after.description.trim() || null;
  if (isNew ? after.inputs.length > 0 : JSON.stringify(before.inputs) !== JSON.stringify(after.inputs)) input.inputs = after.inputs;
  if (kind === 'free') {
    if (after.instructions !== null && (isNew || before.instructions !== after.instructions)) input.instructions = after.instructions;
    if (isNew || JSON.stringify(before.agents) !== JSON.stringify(after.agents)) input.agents = after.agents;
    if (isNew || before.maxTurns !== after.maxTurns) input.maxTurns = after.maxTurns;
    if (isNew || before.tier !== after.tier) input.tier = after.tier;
  }
  if (isNew) input.kind = kind;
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
