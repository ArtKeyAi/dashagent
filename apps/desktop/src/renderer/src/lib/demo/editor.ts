import type {
  ActionSpec,
  AgentDetail,
  AgentInput,
  BundleSpecInfo,
  CapabilityInfo,
  EditOp,
  EditResult,
  EditableFile,
  FileDiff,
  GateKind,
  GateSpec,
  InputField,
  InputValues,
  McpServerSpec,
  McpToolOverride,
  SuiteChange,
  SuiteDefinition,
  SuiteDetail,
  SuiteProblem,
  SuiteSummary,
  RulesInfo,
  RunInfo,
  SafetyChange,
  Schedule,
  Tier,
  WorkflowInfo,
  WorkflowInput,
} from '@dashagent/types';
import type { DemoContext, Handler } from './backend';

/**
 * Development only: the suite editor's service (M6 task 8b), in memory. Each suite gets a folder of text files
 * the first time the editor asks: `suite.yaml` printed from its workflows, `AGENTS.md`, its agent files, scripts,
 * and a few read-only ones (generated files, a record log, a binary). Typed ops change the workflows and reprint
 * `suite.yaml`; raw writes change the files. Every save is a change with before and after, and any change can be
 * undone unless a later one touched the same file.
 * - Refused saves: a tab or an unknown key in `suite.yaml`, an unclosed `{`, a bad `tier:` in an agent file, a
 *   workflow without instructions, a subagent whose agent file is gone, removing an agent a workflow uses.
 * - Safety: a workflow that gains or loses a gated subagent asks to confirm. Pre-approved schedules (Skip approval
 *   on, not paused) whose workflow changes are listed too.
 * - Worst case: SEO studio for Fitzgerald-Montgomery gains a 40-market workflow, a 5,000-line file, a binary, a file
 *   over 1 MB, a whole rewrite in its history and 30 changes; "J" is an empty suite.
 * - Demo limits: a raw `suite.yaml` save keeps the workflows as they were (the editor doesn't parse YAML here), and
 *   runs don't follow edits.
 * - M6d: each folder also holds its definition (actions, bundles, outputs, MCP servers with tool overrides) and the
 *   tools its servers listed, for `suites.definition` and `suites.capabilities`. AGENTS.md carries a generated section
 *   the demo rewrites after every save. Every action change and every tool class is a safety change.
 */

type Workflow = WorkflowInfo;
type Definition = Pick<SuiteDefinition, 'actions' | 'bundles' | 'outputs' | 'mcp'>;

/** An MCP tool with the server's own hints (none: the spec treats it as possibly destructive). */
interface DemoTool {
  name: string;
  readOnly?: boolean;
  destructive?: boolean;
}

interface FileRec {
  text: string;
  modifiedAt: number;
  binary?: boolean;
  /** A size other than the text's (a binary, or a file too big to open). */
  size?: number;
}

interface Folder {
  name: string;
  description: string | null;
  workflows: Workflow[];
  files: Map<string, FileRec>;
  /** The gated subagents (`agents:` policies), by name. */
  gates: Record<string, GateSpec>;
  collections: string[];
  /** M6d: what `suites.definition` reads besides AGENTS.md. */
  definition: Definition;
  /** M6d: each server's tools as its last tools/list gave them; a server missing here hasn't been used yet. */
  listed: Record<string, DemoTool[]>;
  /** Keys only a gated subagent gets, by subagent. */
  agentKeys: Record<string, string[]>;
}

interface Change {
  suiteId: string;
  record: SuiteChange;
  files: Array<{ path: string; before: FileRec | null; after: FileRec | null }>;
}

class Refusal extends Error {
  constructor(
    message: string,
    readonly file = 'suite.yaml',
    readonly line: number | null = null,
  ) {
    super(message);
  }
}

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const MANIFEST = 'suite.yaml';
const LIMIT = 1024 * 1024;
const TOP_KEYS = new Set(['name', 'description', 'author', 'license', 'minTier', 'inputs', 'workflows', 'actions', 'agents', 'keys', 'domains', 'requires', 'mcp', 'setup', 'parameters', 'collections', 'outcomes', 'bundles', 'outputs']);
const GENERATED = [/^CLAUDE\.md$/, /^\.claude\//, /^\.codex\//, /^\.opencode\//, /^opencode\.jsonc$/, /^\.agents\//];
const gateKinds: Record<GateSpec['kind'], string> = { approval: 'Needs your approval', money: 'Spends money', publish: 'Publishes', send: 'Sends a message', delete: 'Deletes' };

export function editorDemo(context: DemoContext, previous: Record<string, Handler>): Record<string, Handler> {
  const { emit, sleep, fixture } = context;
  const worst = fixture === 'worst';
  const now = Date.now();
  const folders = new Map<string, Folder>();
  /** `suite.yaml` texts the demo printed, with the workflows they hold, so an undo brings the workflows back too. */
  const printed = new Map<string, Pick<Folder, 'name' | 'description' | 'workflows' | 'definition'>>();
  const changes: Change[] = [];
  let ids = 0;
  const nextId = () => `edt${String(++ids).padStart(5, '0')}`;

  const base = <T>(method: string, params: unknown) => (previous[method] as (params: unknown) => Promise<T>)(params);

  async function folderOf(suiteId: string): Promise<Folder> {
    const found = folders.get(suiteId);
    if (found) return found;
    const detail = await base<SuiteDetail>('suites.get', { suiteId });
    const again = folders.get(suiteId);
    if (again) return again;
    const folder = seedFolder(detail, worst, now);
    folders.set(suiteId, folder);
    reprint(folder);
    for (const change of seedChanges(suiteId, folder, worst, now)) changes.push(change);
    return folder;
  }

  function reprint(folder: Folder) {
    // No suite.yaml for a folder without one, while it has nothing but its SOP (the default workflow).
    if (!folder.files.has(MANIFEST) && folder.workflows.every((w) => w.id === 'default')) return;
    const text = printManifest(folder).text;
    const current = folder.files.get(MANIFEST);
    if (current?.text !== text) folder.files.set(MANIFEST, { text, modifiedAt: Date.now() });
    printed.set(text, structuredClone({ name: folder.name, description: folder.description, workflows: folder.workflows, definition: folder.definition }));
  }

  /** The workflows a `suite.yaml` text holds, when the demo printed it. */
  function readManifest(folder: Folder) {
    const text = folder.files.get(MANIFEST)?.text;
    const known = text === undefined ? null : printed.get(text);
    if (known) Object.assign(folder, structuredClone(known));
  }

  const agentsOf = (folder: Folder) =>
    [...folder.files.keys()]
      .filter((path) => /^agents\/[^/]+\.md$/.test(path))
      .map((path) => ({ name: path.slice(7, -3), ...parseAgent(folder.files.get(path)!.text) }))
      .sort((a, b) => a.name.localeCompare(b.name));

  /** The detail as the other demo modules built it, with this folder's workflows and agents. */
  function withFolder<T extends SuiteSummary>(summary: T, folder: Folder): T {
    const next = { ...summary, name: folder.name, description: folder.description };
    if (!('workflows' in summary)) return next;
    const agents = agentsOf(folder);
    const workflows = structuredClone(folder.workflows);
    const fallback = workflows.find((w) => w.id === 'default');
    return {
      ...next,
      workflows,
      inputs: fallback?.inputs ?? [],
      agents: agents.map(({ name, description, tier }) => ({ name, description, tier })),
    } as T;
  }

  // ---- Ops ----

  async function applyOp(suiteId: string, folder: Folder, op: EditOp): Promise<string> {
    switch (op.op) {
      case 'workflow.set':
        return setWorkflow(folder, op.id, op.workflow);
      case 'workflow.remove': {
        if (op.id === 'default') throw new Refusal('The default workflow is the suite’s SOP (AGENTS.md), so it stays.');
        if (!folder.workflows.some((w) => w.id === op.id)) throw new Refusal(`There is no workflow "${op.id}".`);
        folder.workflows = folder.workflows.filter((w) => w.id !== op.id);
        return `Removed the workflow ${op.id}`;
      }
      case 'workflow.fromTask': {
        const run = (await context.request('runs.get', { runId: op.runId }).catch(() => null)) as RunInfo | null;
        if (!run || run.suiteId !== suiteId || run.kind !== 'task' || !run.task) throw new Refusal(`Run ${op.runId} isn't a task of this suite.`);
        if (op.id === 'default' || folder.workflows.some((w) => w.id === op.id)) throw new Refusal(`There is already a workflow "${op.id}". Pick another name.`);
        return `${setWorkflow(folder, op.id, {
          title: (op.title ?? run.task.title).trim().slice(0, 100) || null,
          inputs: fieldsFrom(run.inputs),
          instructions: run.task.instruction,
          agents: run.task.agents && run.task.agents.length > 0 ? run.task.agents : null,
          tier: run.task.tier,
          maxTurns: run.task.maxTurns,
        })} from a task`;
      }
      case 'agent.set': {
        const path = `agents/${op.name}.md`;
        const current = folder.files.get(path);
        folder.files.set(path, { text: current ? withAgentFields(current.text, op.agent) : newAgentText(op.agent), modifiedAt: Date.now() });
        return `${current ? 'Changed' : 'Added'} the agent ${op.name}`;
      }
      case 'agent.remove': {
        const path = `agents/${op.name}.md`;
        if (!folder.files.has(path)) throw new Refusal(`There is no ${path}.`, path);
        const uses = usesOf(folder, op.name);
        if (uses.length > 0) {
          throw new Refusal(`${op.name} is used by ${listOf(uses.map((w) => `“${w.title}”`))}. Take it out of their subagents first.`, MANIFEST, lineOf(folder, uses[0]!.id));
        }
        folder.files.delete(path);
        return `Removed the agent ${op.name}`;
      }
      case 'file.write': {
        const path = checkedPath(folder, op.path);
        const current = folder.files.get(path);
        if (current?.binary) throw new Refusal('A binary file can’t be written from the editor.', path);
        folder.files.set(path, { text: op.text, modifiedAt: Date.now() });
        if (path === MANIFEST) readManifest(folder);
        return `${current ? 'Changed' : 'Added'} ${path}`;
      }
      case 'file.delete': {
        const path = checkedPath(folder, op.path);
        if (!folder.files.has(path)) throw new Refusal(`There is no ${path}.`, path);
        if (path === MANIFEST) throw new Refusal('suite.yaml can’t be deleted here: the folder would stop being this suite.', path);
        folder.files.delete(path);
        return `Deleted ${path}`;
      }
      case 'file.rename': {
        const from = checkedPath(folder, op.from);
        const to = checkedPath(folder, op.to);
        const file = folder.files.get(from);
        if (!file) throw new Refusal(`There is no ${from}.`, from);
        if (from !== to && folder.files.has(to)) throw new Refusal(`There is already a ${to}.`, to);
        if (from === MANIFEST) throw new Refusal('suite.yaml keeps its name.', from);
        folder.files.delete(from);
        folder.files.set(to, { ...file, modifiedAt: Date.now() });
        return `Renamed ${from} to ${to}`;
      }
      case 'rules.set':
        throw new Refusal('Save the rules on their own.', 'rules.md');
      default:
        return applyDefinitionOp(folder, op);
    }
  }

  function checkedPath(folder: Folder, given: string): string {
    const path = given.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!path || path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').some((part) => part === '..' || part === '.' || part === '')) {
      throw new Refusal('Use a path inside the suite folder, such as scripts/check.mjs.', given);
    }
    if (path === '.git' || path.startsWith('.git/')) throw new Refusal('.git belongs to the app’s version history.', path);
    if (GENERATED.some((pattern) => pattern.test(path))) throw new Refusal('The app generates this file for each agent: edit AGENTS.md or agents/ instead.', path);
    if (isRecordLog(folder, path)) throw new Refusal('A record log: records change through the records, not the file editor.', path);
    if (/[<>:"|?*]/.test(path)) throw new Refusal('Windows doesn’t allow < > : " | ? * in file names.', path);
    if (path === 'rules.md') throw new Refusal('Edit the rules in Rules: they’re saved as a list.', path);
    return path;
  }

  /** What the loader would say about the staged folder: file and line. */
  function problemsOf(folder: Folder): SuiteProblem[] {
    const problems: SuiteProblem[] = [];
    const manifest = folder.files.get(MANIFEST);
    if (manifest && !printed.has(manifest.text)) problems.push(...yamlProblems(manifest.text));
    const agentFiles = new Set(agentsOf(folder).map((a) => a.name));
    for (const [path, file] of folder.files) {
      if (!/^agents\/[^/]+\.md$/.test(path)) continue;
      const problem = agentProblem(file.text);
      if (problem) problems.push({ file: path, ...problem });
    }
    if (problems.length > 0 || (manifest && !printed.has(manifest.text))) return problems;
    const { lines } = printManifest(folder);
    for (const workflow of folder.workflows) {
      for (const agent of workflow.agents) {
        if (!agentFiles.has(agent)) problems.push({ file: MANIFEST, line: lines.get(workflow.id) ?? null, message: `There is no agents/${agent}.md for “${workflow.title}”.` });
      }
    }
    return problems;
  }

  async function edit({ suiteId, ops, confirmSafety, summary }: { suiteId: string; ops: EditOp[]; confirmSafety?: boolean; summary?: string }): Promise<EditResult> {
    await sleep(worst ? 700 : 300);
    const folder = await folderOf(suiteId);
    if (ops.every((op) => op.op === 'rules.set')) {
      const rules = (ops.at(-1) as Extract<EditOp, { op: 'rules.set' }>).rules;
      const problem = rules.map((rule, i) => ({ rule, i })).find(({ rule }) => /[\r\n]/.test(rule) || rule.length > 300);
      if (problem) return { status: 'refused', problems: [{ file: 'rules.md', line: problem.i + 3, message: `Rule ${problem.i + 1} must be one line of at most 300 characters.` }] };
      const change = (await context.request('demo.rules.set', { suiteId, rules, summary })) as SuiteChange | null;
      if (!change) return { status: 'refused', problems: [{ file: 'rules.md', line: null, message: 'This edit changes nothing.' }] };
      return { status: 'applied', change };
    }
    const staged: Folder = { ...structuredClone({ ...folder, files: null }), files: new Map([...folder.files].map(([path, file]) => [path, { ...file }])) };
    const lines: string[] = [];
    for (const [i, op] of ops.entries()) {
      try {
        const shape = () => JSON.stringify([staged.workflows, staged.definition]) + staged.name + staged.description;
        const before = shape();
        lines.push(await applyOp(suiteId, staged, op));
        if (op.op !== 'file.write' && shape() !== before) reprint(staged);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        return { status: 'refused', problems: [{ file: error.file, line: error.line, message: `${ops.length > 1 ? `Edit ${i + 1} (${op.op}): ` : ''}${error.message}` }] };
      }
    }
    const problems = problemsOf(staged);
    if (problems.length > 0) return { status: 'refused', problems };
    // M6d: every edit rewrites AGENTS.md's generated section.
    regenerate(staged);
    const touched = [...new Set([...folder.files.keys(), ...staged.files.keys()])].filter((path) => folder.files.get(path)?.text !== staged.files.get(path)?.text).sort();
    if (touched.length === 0) return { status: 'refused', problems: [{ file: MANIFEST, line: null, message: 'This edit changes nothing.' }] };

    const safety = [...safetyChanges(folder, staged), ...definitionSafety(folder, staged)];
    const schedules = await pausedSchedules(suiteId, folder, staged);
    if ((safety.length > 0 || schedules.length > 0) && !confirmSafety) return { status: 'needsConfirm', safety, schedules };

    const record: SuiteChange = {
      id: nextId(),
      kind: 'edit',
      by: 'you',
      summary: summary ?? lines.join('; '),
      request: null,
      files: touched.map((path) => ({ path, change: !folder.files.has(path) ? 'added' : !staged.files.has(path) ? 'deleted' : 'modified' })),
      at: Date.now(),
      agentId: null,
      tier: null,
      usage: null,
      undone: false,
      canUndo: true,
    };
    changes.unshift({ suiteId, record, files: touched.map((path) => ({ path, before: folder.files.get(path) ?? null, after: staged.files.get(path) ?? null })) });
    const renamed = staged.name !== folder.name || staged.description !== folder.description;
    Object.assign(folder, staged);
    emit({ name: 'history.changed', payload: { suiteId } });
    if (renamed) void context.request('suites.list', {}).then((list) => emit({ name: 'suites.changed', payload: list as SuiteSummary[] }));
    return { status: 'applied', change: structuredClone(record) };
  }

  /** Pre-approved schedules (Skip approval on, not paused) whose workflow this edit changes. */
  async function pausedSchedules(suiteId: string, before: Folder, after: Folder): Promise<string[]> {
    const list = ((await context.request('schedules.list', { suiteId }).catch(() => [])) as Schedule[]).filter((s) => s.preApproved && !s.preApprovalPaused);
    if (list.length === 0) return [];
    const changedAgents = new Set(
      [...new Set([...before.files.keys(), ...after.files.keys()])]
        .filter((path) => /^agents\/[^/]+\.md$/.test(path) && before.files.get(path)?.text !== after.files.get(path)?.text)
        .map((path) => path.slice(7, -3)),
    );
    const changed = (id: string) => {
      const a = before.workflows.find((w) => w.id === id);
      const b = after.workflows.find((w) => w.id === id);
      if (JSON.stringify(a) !== JSON.stringify(b)) return true;
      const workflow = b ?? a;
      if (!workflow) return false;
      const agents = workflow.agents.length > 0 ? workflow.agents : [...changedAgents];
      return agents.some((agent) => changedAgents.has(agent));
    };
    return list.filter((s) => s.target.kind !== 'action' && changed(s.target.workflow)).map((s) => s.title);
  }

  async function undo(suiteId: string, changeId: string): Promise<SuiteChange> {
    await sleep(worst ? 800 : 400);
    const change = changes.find((c) => c.record.id === changeId && c.suiteId === suiteId)!;
    if (change.record.undone) throw new Error('That change was already undone.');
    const folder = await folderOf(suiteId);
    for (const file of change.files) {
      if (folder.files.get(file.path)?.text === file.after?.text) continue;
      const later = changes.find((c) => c.suiteId === suiteId && c.record.at > change.record.at && !c.record.undone && c.files.some((f) => f.path === file.path));
      throw new Error(
        `${file.path} changed after this edit${later ? ` (${later.record.summary.slice(0, 80)})` : ''}, so undoing it would clash. Undo the later change first, or edit the file by hand.`,
      );
    }
    for (const file of change.files) {
      if (file.before) folder.files.set(file.path, { ...file.before });
      else folder.files.delete(file.path);
    }
    if (change.files.some((f) => f.path === MANIFEST)) readManifest(folder);
    change.record = { ...change.record, undone: true, canUndo: false };
    emit({ name: 'history.changed', payload: { suiteId } });
    void context.request('suites.list', {}).then((list) => emit({ name: 'suites.changed', payload: list as SuiteSummary[] }));
    return structuredClone(change.record);
  }

  const readOnlyOf = (folder: Folder, path: string, file: FileRec): string | null => {
    if (GENERATED.some((pattern) => pattern.test(path))) return 'The app generates this file for each agent.';
    if (isRecordLog(folder, path)) return 'A record log: records change through the records, not the file editor.';
    if ((file.size ?? file.text.length) > LIMIT) return 'Over 1 MB, too big to edit here.';
    if (file.binary) return 'A binary file.';
    return null;
  };

  const rulesText = async (suiteId: string) => {
    const info = (await context.request('rules.list', { suiteId }).catch(() => null)) as RulesInfo | null;
    return info ? printRules(info.rules, info.notes) : null;
  };

  return {
    'suites.get': async (params: { suiteId: string }) => {
      const detail = await base<SuiteDetail>('suites.get', params);
      return withFolder(detail, await folderOf(params.suiteId));
    },
    'suites.list': async (params: unknown) => {
      const list = await base<SuiteSummary[]>('suites.list', params);
      return list.map((summary) => {
        const folder = folders.get(summary.id);
        return folder ? withFolder(summary, folder) : summary;
      });
    },
    'suites.edit': edit,
    'suites.definition': async ({ suiteId }: { suiteId: string }): Promise<SuiteDefinition> => {
      await sleep(worst ? 450 : 150);
      const folder = await folderOf(suiteId);
      const agents = folder.files.get(AGENTS);
      const split = agents ? splitSop(agents.text) : null;
      return structuredClone({ sop: split?.prose ?? null, generated: split?.generated ?? null, ...folder.definition });
    },
    'suites.capabilities': async ({ suiteId }: { suiteId: string }): Promise<CapabilityInfo[]> => {
      await sleep(worst ? 500 : 180);
      const folder = await folderOf(suiteId);
      const detail = await base<SuiteDetail>('suites.get', { suiteId });
      return structuredClone(capabilitiesOf(folder, detail.settings.mode === 'manual'));
    },
    'suites.files': async ({ suiteId }: { suiteId: string }) => {
      await sleep(worst ? 500 : 200);
      const folder = await folderOf(suiteId);
      const list: EditableFile[] = [...folder.files].map(([path, file]) => ({ path, size: file.size ?? new Blob([file.text]).size, modifiedAt: file.modifiedAt, readOnly: readOnlyOf(folder, path, file) }));
      const rules = await rulesText(suiteId);
      if (rules !== null && rules.trim()) list.push({ path: 'rules.md', size: new Blob([rules]).size, modifiedAt: now - 2 * day, readOnly: 'Edit the rules in Rules: they’re saved as a list.' });
      return list.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    },
    'suites.readFile': async ({ suiteId, path }: { suiteId: string; path: string }) => {
      await sleep(worst ? 450 : 150);
      const folder = await folderOf(suiteId);
      if (path === 'rules.md') {
        const text = (await rulesText(suiteId)) ?? '';
        return { path, text, size: new Blob([text]).size, readOnly: 'Edit the rules in Rules: they’re saved as a list.' };
      }
      const file = folder.files.get(path);
      if (!file) throw new Error(`There is no ${path}.`);
      const readOnly = readOnlyOf(folder, path, file);
      const unreadable = file.binary || (file.size ?? 0) > LIMIT;
      return { path, text: unreadable ? '' : file.text, size: file.size ?? new Blob([file.text]).size, readOnly };
    },
    'suites.agent': async ({ suiteId, name }: { suiteId: string; name: string }): Promise<AgentDetail> => {
      await sleep(worst ? 400 : 120);
      const folder = await folderOf(suiteId);
      const file = `agents/${name}.md`;
      const found = folder.files.get(file);
      if (!found) throw new Error(`There is no ${file}.`);
      const parsed = parseAgent(found.text);
      return { name, file, description: parsed.description, tier: parsed.tier, instructions: parsed.body, usedBy: usesOf(folder, name).map((w) => w.id) };
    },
    'suites.changes': async (params: { suiteId: string }) => {
      await folderOf(params.suiteId);
      const earlier = ((await base<SuiteChange[]>('suites.changes', params).catch(() => [])) ?? []) as SuiteChange[];
      const mine = changes.filter((c) => c.suiteId === params.suiteId).map((c) => structuredClone(c.record));
      return [...mine, ...earlier].sort((a, b) => b.at - a.at);
    },
    'suites.undoChange': async (params: { suiteId: string; changeId?: string }) => {
      if (params.changeId && changes.some((c) => c.record.id === params.changeId)) return undo(params.suiteId, params.changeId);
      const listed = ((await base<SuiteChange[]>('suites.changes', { suiteId: params.suiteId }).catch(() => [])) ?? []) as SuiteChange[];
      const target = listed.find((c) => c.id === params.changeId);
      // The M5 demo undoes only its latest change; an older one clashes with what came after it.
      if (target && target.kind !== 'rule' && target.kind !== 'consolidate' && target.kind !== 'rules' && target.kind !== 'chat' && !target.canUndo) {
        await sleep(400);
        throw new Error('A later change touched the same files, so undoing this one would clash. Undo the later change first.');
      }
      return base('suites.undoChange', params);
    },
    'suites.changeDiff': async ({ suiteId, changeId }: { suiteId: string; changeId: string }): Promise<FileDiff[]> => {
      const change = changes.find((c) => c.record.id === changeId);
      if (!change) return previous['suites.changeDiff'] ? base<FileDiff[]>('suites.changeDiff', { suiteId, changeId }) : [];
      await sleep(worst ? 900 : 300);
      return change.files.map(({ path, before, after }) => {
        const binary = Boolean(before?.binary || after?.binary);
        const cut = (file: FileRec | null) => (file === null || binary ? null : file.text.slice(0, 200 * 1024));
        return {
          path,
          change: before === null ? 'added' : after === null ? 'deleted' : 'modified',
          before: cut(before),
          after: cut(after),
          binary,
          truncated: !binary && Math.max(before?.text.length ?? 0, after?.text.length ?? 0) > 200 * 1024,
        };
      });
    },
  };
}

// ---- The folder ----

function setWorkflow(folder: Folder, id: string, input: WorkflowInput): string {
  if (id === 'default') {
    if (input.instructions !== undefined || input.agents != null || input.maxTurns != null || input.tier != null) {
      throw new Refusal("The default workflow is the SOP: its instructions are AGENTS.md. Only the suite's name, description and inputs change here.");
    }
    if (input.title === null || input.title === '') throw new Refusal('The suite needs a name.');
    let workflow = folder.workflows.find((w) => w.id === 'default');
    if (!workflow) {
      workflow = blankWorkflow('default', DEFAULT_TITLE);
      folder.workflows.unshift(workflow);
    }
    // As the orchestrator: its title and description are the suite's name and description; it stays "Run the SOP".
    if (input.title !== undefined) folder.name = input.title;
    if (input.description !== undefined) folder.description = input.description || null;
    if (input.inputs !== undefined) workflow.inputs = input.inputs;
    return 'Changed the default workflow';
  }
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(id)) throw new Refusal(`"${id}" can't name a workflow: use lowercase letters, digits and -, starting with a letter.`);
  const existing = folder.workflows.find((w) => w.id === id);
  if (!(input.instructions ?? existing?.instructions)?.trim()) {
    throw new Refusal(`${existing ? 'A workflow' : 'A new workflow'} needs instructions: say what the orchestrator should do.`);
  }
  const workflow = existing ?? blankWorkflow(id, input.title ?? id);
  if (!existing) folder.workflows.push(workflow);
  if (input.title !== undefined) workflow.title = input.title || id;
  if (input.description !== undefined) workflow.description = input.description || null;
  if (input.inputs !== undefined) workflow.inputs = input.inputs;
  if (input.instructions !== undefined) workflow.instructions = input.instructions;
  if (input.agents !== undefined) workflow.agents = input.agents ?? [];
  if (input.tier !== undefined) workflow.tier = input.tier;
  if (input.maxTurns !== undefined) workflow.maxTurns = input.maxTurns ?? 20;
  return `${existing ? 'Changed' : 'Added'} the workflow ${id}`;
}

// ---- M6d: the SOP, actions, bundles, outputs and tool overrides ----

const GEN_START = '<!-- dashagent:generated -->';
const GEN_END = '<!-- /dashagent:generated -->';
const AGENTS = 'AGENTS.md';

/** AGENTS.md split around its generated section (the last start marker counts, as in the app). */
function splitSop(text: string): { prose: string; block: string | null; generated: string | null } {
  const start = text.lastIndexOf(GEN_START);
  const close = start < 0 ? -1 : text.indexOf(GEN_END, start);
  if (close < 0) return { prose: text, block: null, generated: null };
  const end = close + GEN_END.length;
  const head = text.slice(0, start).replace(/\n\n$/, '\n');
  const tail = text.slice(end).replace(/^\n/, '');
  return { prose: head + tail, block: text.slice(start, end), generated: text.slice(start + GEN_START.length, close).replace(/^\n/, '').replace(/\n$/, '') };
}

const inline = (text: string) => `\`${text}\``;

/** The generated section from the folder, as the app writes it (deterministic, the manifest's order). */
function generatedSection(folder: Folder): string {
  const { bundles, outputs, actions } = folder.definition;
  const lines = ['## This suite, from suite.yaml', 'Dashagent writes this section from `suite.yaml` and rewrites it when the suite changes: change `suite.yaml`, not this section.'];
  if (bundles.length > 0 || outputs.length > 0) {
    lines.push('', '### Where files go');
    for (const bundle of bundles) {
      lines.push(`- **${bundle.title}**: one folder per item at ${inline(`${bundle.path}/`)}${bundle.primary ? `; shown first: ${inline(bundle.primary)}` : ''}.`);
      bundle.parts.forEach((part, index) => lines.push(`  ${index + 1}. ${inline(part.file)}${part.optional ? ': optional' : ''}`));
    }
    if (outputs.length > 0) lines.push(`- **Other outputs**: ${outputs.map(inline).join(', ')}.`);
  }
  if (folder.collections.length > 0) lines.push('', '### Collections', ...folder.collections.map((name) => `- ${inline(name)}`));
  if (actions.length > 0) {
    lines.push('', '### Actions', ...actions.map((action) => `- ${inline(action.name)} (${action.title}): ${action.quick ? 'quick' : 'tracked'}${action.gate ? `; asks you first: ${gateKinds[action.gate.kind].toLowerCase()}` : ''}.`));
  }
  const saved = folder.workflows.filter((workflow) => workflow.id !== 'default');
  if (saved.length > 0) lines.push('', '### Workflows', ...saved.map((workflow) => `- ${inline(workflow.id)} (${workflow.title}): ${workflow.description ?? 'A saved task.'}`));
  return lines.join('\n');
}

/** Rewrites AGENTS.md's generated section when the folder has an AGENTS.md (the app does it after every edit). */
function regenerate(folder: Folder): void {
  const file = folder.files.get(AGENTS);
  if (!file) return;
  const block = `${GEN_START}\n${generatedSection(folder)}\n${GEN_END}`;
  const { prose, block: current } = splitSop(file.text);
  const text = current ? file.text.replace(current, block) : `${prose}${prose.endsWith('\n') ? '\n' : '\n\n'}${block}\n`;
  if (text !== file.text) folder.files.set(AGENTS, { text, modifiedAt: Date.now() });
}

const gatePer = (kind: GateKind): 'run' | 'call' => (kind === 'send' || kind === 'publish' || kind === 'delete' ? 'call' : 'run');

/** A tool's class, as the proxy classes it: the override, else the server's hints, else an approval gate. */
function classOf(tool: DemoTool, override: McpToolOverride | undefined): Pick<CapabilityInfo, 'gate' | 'per' | 'source'> {
  if (override === 'read') return { gate: null, per: null, source: 'manifest' };
  if (override) return { gate: override.gate, per: gatePer(override.gate.kind), source: 'manifest' };
  const hinted = tool.readOnly !== undefined || tool.destructive !== undefined;
  if (tool.readOnly) return { gate: null, per: null, source: 'hint' };
  const kind: GateKind = tool.destructive ? 'delete' : 'approval';
  return { gate: { kind, label: null, cost: null }, per: gatePer(kind), source: hinted ? 'hint' : 'default' };
}

function capabilitiesOf(folder: Folder, manual: boolean): CapabilityInfo[] {
  const list: CapabilityInfo[] = [];
  for (const path of [...folder.files.keys()].filter((p) => /^agents\/[^/]+\.md$/.test(p)).sort()) {
    const name = path.slice(7, -3);
    const gate = folder.gates[name] ?? null;
    list.push({ id: `agent:${name}`, kind: 'agent', title: name, gate, per: gate ? 'run' : null, source: 'manifest', reservedKeys: folder.agentKeys[name] ?? [] });
  }
  for (const action of folder.definition.actions) {
    list.push({ id: `action:${action.name}`, kind: 'action', title: action.title, gate: action.gate, per: action.gate ? 'call' : null, source: 'manifest', reservedKeys: action.gate ? action.keys : [], quick: action.quick });
  }
  for (const server of folder.definition.mcp) {
    const listed = folder.listed[server.name] ?? [];
    const named = [...listed, ...Object.keys(server.tools).filter((name) => !listed.some((tool) => tool.name === name)).map((name) => ({ name }))];
    for (const tool of named) {
      const cls = classOf(tool, server.tools[tool.name]);
      list.push({ id: `mcp:${server.name}/${tool.name}`, kind: 'tool', title: `${server.name}: ${tool.name}`, ...cls, per: manual && cls.gate ? 'call' : cls.per, reservedKeys: [] });
    }
  }
  return list;
}

const ACTION_NAME = /^[a-z][a-z0-9-]{0,39}$/;
const KEY_SEGMENT = /^\{[A-Za-z][A-Za-z0-9_]{0,39}\}$/;

/** M6d's ops on the folder, with the refusals the loader would give. */
function applyDefinitionOp(folder: Folder, op: EditOp): string {
  const definition = folder.definition;
  if (op.op !== 'sop.set' && !folder.files.has(MANIFEST)) throw new Refusal('This suite has no suite.yaml. Add one in the file editor first.');
  switch (op.op) {
    case 'sop.set': {
      if (op.text.includes(GEN_START) || op.text.includes(GEN_END)) throw new Refusal("The SOP can't hold the generated section's markers: the app writes that section itself.", AGENTS);
      const current = folder.files.get(AGENTS);
      const { block } = current ? splitSop(current.text) : { block: null };
      folder.files.set(AGENTS, { text: block ? `${op.text}${op.text.endsWith('\n') ? '\n' : '\n\n'}${block}\n` : op.text, modifiedAt: Date.now() });
      return current ? 'Changed the SOP (AGENTS.md)' : 'Wrote the SOP (AGENTS.md)';
    }
    case 'action.set': {
      if (!ACTION_NAME.test(op.name)) throw new Refusal(`"${op.name}" can't name an action: use lowercase letters, digits and -, starting with a letter.`);
      const input = op.action;
      if (input.run && input.mcp) throw new Refusal('An action runs either a file (run) or an MCP tool (mcp), not both.');
      const existing = definition.actions.find((action) => action.name === op.name);
      const action: ActionSpec = existing
        ? structuredClone(existing)
        : { name: op.name, title: op.name, description: null, kind: 'script', run: null, args: [], mcp: null, inputs: [], quick: false, gate: null, keys: [], timeoutSeconds: 600 };
      if (input.title !== undefined) action.title = input.title || op.name;
      if (input.description !== undefined) action.description = input.description || null;
      if (input.run !== undefined) {
        action.run = input.run || null;
        if (input.run) Object.assign(action, { kind: 'script', mcp: null });
      }
      if (input.args !== undefined) action.args = input.args ?? [];
      if (input.mcp !== undefined) {
        action.mcp = input.mcp ? { server: input.mcp.server, tool: input.mcp.tool, args: input.mcp.args ?? {} } : null;
        if (input.mcp) Object.assign(action, { kind: 'mcp', run: null, args: [] });
      }
      if (input.inputs !== undefined) action.inputs = input.inputs;
      if (input.quick !== undefined) action.quick = Boolean(input.quick);
      if (input.gate !== undefined) action.gate = input.gate ? { kind: input.gate.kind, label: input.gate.label ?? null, cost: input.gate.cost ?? null } : null;
      if (input.keys !== undefined) action.keys = input.keys ?? [];
      if (input.timeout !== undefined) action.timeoutSeconds = input.timeout ?? 600;
      if (!action.run && !action.mcp) throw new Refusal(existing ? 'An action needs a file to run (run) or an MCP tool (mcp).' : 'A new action needs a file to run (run) or an MCP tool (mcp).');
      if (action.quick && action.gate) throw new Refusal("A quick action can't be gated.", MANIFEST, lineOf(folder, 'actions'));
      if (action.run && !folder.files.has(action.run)) throw new Refusal(`There is no ${action.run} in the suite folder.`, MANIFEST, lineOf(folder, 'actions'));
      if (action.mcp && !definition.mcp.some((server) => server.name === action.mcp!.server)) throw new Refusal(`"${action.mcp.server}" isn't an MCP server of this suite.`, MANIFEST, lineOf(folder, 'actions'));
      definition.actions = existing ? definition.actions.map((each) => (each.name === op.name ? action : each)) : [...definition.actions, action];
      return `${existing ? 'Changed' : 'Added'} the action ${op.name}`;
    }
    case 'action.remove':
    case 'bundle.remove': {
      const list: Array<{ name: string }> = op.op === 'action.remove' ? definition.actions : definition.bundles;
      const what = op.op === 'action.remove' ? 'action' : 'bundle';
      if (!list.some((item) => item.name === op.name)) throw new Refusal(`There is no ${what} "${op.name}".`);
      if (op.op === 'action.remove') definition.actions = definition.actions.filter((item) => item.name !== op.name);
      else definition.bundles = definition.bundles.filter((item) => item.name !== op.name);
      return `Removed the ${what} ${op.name}`;
    }
    case 'bundle.set': {
      const input = op.bundle;
      const existing = definition.bundles.find((bundle) => bundle.name === op.name);
      const bundle: BundleSpecInfo = existing
        ? structuredClone(existing)
        : { name: op.name, title: op.name, description: null, path: '', key: '', primary: null, meta: null, collection: null, parts: [] };
      if (input.title !== undefined) bundle.title = input.title || op.name;
      if (input.description !== undefined) bundle.description = input.description || null;
      if (input.path !== undefined) bundle.path = input.path.replace(/\/+$/, '');
      if (input.primary !== undefined) bundle.primary = input.primary || null;
      if (input.meta !== undefined) bundle.meta = input.meta || null;
      if (input.collection !== undefined) bundle.collection = input.collection || null;
      if (input.parts !== undefined) bundle.parts = input.parts.map((part) => ({ file: part.file, title: part.title || part.file, optional: Boolean(part.optional), by: part.by ?? null }));
      if (!bundle.path) throw new Refusal('A new bundle needs its folder pattern (path), such as posts/{slug}.');
      const segments = bundle.path.split('/');
      const keys = segments.filter((segment) => KEY_SEGMENT.test(segment));
      if (keys.length !== 1 || segments.some((segment) => !KEY_SEGMENT.test(segment) && /[{}*]/.test(segment))) {
        throw new Refusal('Use a folder pattern with exactly one {key} segment, such as posts/{slug}.', MANIFEST, lineOf(folder, 'bundles'));
      }
      bundle.key = keys[0]!.slice(1, -1);
      if (bundle.collection && !folder.collections.includes(bundle.collection)) throw new Refusal(`There is no collection "${bundle.collection}".`, MANIFEST, lineOf(folder, 'bundles'));
      definition.bundles = existing ? definition.bundles.map((each) => (each.name === op.name ? bundle : each)) : [...definition.bundles, bundle];
      return `${existing ? 'Changed' : 'Added'} the bundle ${op.name}`;
    }
    case 'outputs.set': {
      definition.outputs = [...new Set(op.outputs.map((output) => output.trim()).filter(Boolean))];
      return definition.outputs.length > 0 ? `Set the outputs (${definition.outputs.join(', ')})` : 'Removed the outputs';
    }
    case 'tool.set': {
      const server = definition.mcp.find((each) => each.name === op.server);
      if (!server) throw new Refusal(`"${op.server}" isn't an MCP server of this suite: declare it under mcp: or in .mcp.json first.`);
      if (op.override === null) {
        if (!(op.tool in server.tools)) throw new Refusal(`${op.tool} on ${op.server} has no override: it already follows the server's hints.`);
        delete server.tools[op.tool];
        return `${op.tool} on ${op.server} follows the server's hints again`;
      }
      server.tools[op.tool] = op.override === 'read' ? 'read' : { gate: { kind: op.override.gate.kind, label: op.override.gate.label ?? null, cost: op.override.gate.cost ?? null } };
      server.declared = true;
      return op.override === 'read' ? `${op.tool} on ${op.server} only reads` : `${op.tool} on ${op.server} asks first (${op.override.gate.kind})`;
    }
    default:
      throw new Refusal(`The demo can't apply ${op.op}.`);
  }
}

/** Every action and every tool class is pinned (M6d): a change waits for the save confirm. */
function definitionSafety(before: Folder, after: Folder): SafetyChange[] {
  const out: SafetyChange[] = [];
  const describeAction = (action: ActionSpec | undefined) =>
    action ? [action.kind === 'mcp' && action.mcp ? `${action.mcp.server} · ${action.mcp.tool}` : action.run, action.quick ? 'quick' : null, action.gate ? describeGate(action.gate) : null].filter(Boolean).join(', ') : null;
  for (const name of new Set([...before.definition.actions, ...after.definition.actions].map((action) => action.name))) {
    const a = before.definition.actions.find((action) => action.name === name);
    const b = after.definition.actions.find((action) => action.name === name);
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ what: `The action ${name}`, before: describeAction(a), after: describeAction(b) });
  }
  const overrides = (folder: Folder) => new Map(folder.definition.mcp.flatMap((server) => Object.entries(server.tools).map(([tool, value]) => [`${tool} on ${server.name}`, value === 'read' ? 'Only reads' : describeGate(value.gate)] as const)));
  const a = overrides(before);
  const b = overrides(after);
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    if (a.get(key) !== b.get(key)) out.push({ what: `The MCP tool ${key}`, before: a.get(key) ?? 'The server’s hints', after: b.get(key) ?? 'The server’s hints' });
  }
  return out;
}

// ---- M6d seeds ----

const field = (id: string, type: InputField['type'], title: string, extra: Partial<InputField> = {}): InputField => ({ id, type, title, description: null, required: false, default: null, options: [], ...extra });

/** The demo's definition for a suite: the SEO studio's in full, the worst case's at its limits, the rest from their declared actions. */
function seedDefinition(detail: SuiteDetail, worst: boolean, put: (path: string, text: string) => void): Pick<Folder, 'definition' | 'listed' | 'agentKeys'> {
  const script = (path: string) => put(path, `// ${path}\nconst input = JSON.parse(process.env.DASHAGENT_INPUTS ?? '{}');\nconsole.log(JSON.stringify({ ok: true, input }));\n`);
  const keyNames = detail.declares.keys.map((key) => key.name);
  const actions: ActionSpec[] = (detail.declares.actions ?? []).map((action) => {
    script(`scripts/${action.name}.mjs`);
    return { name: action.name, title: action.title, description: null, kind: 'script', run: `scripts/${action.name}.mjs`, args: [], mcp: null, inputs: [], quick: action.quick, gate: action.gate, keys: action.keys, timeoutSeconds: 600 };
  });
  const agentKeys = Object.fromEntries((detail.declares.agentPolicies ?? []).filter((policy) => policy.keys.length > 0).map((policy) => [policy.agent, policy.keys]));
  if (detail.id === 'seostdo1') {
    script('scripts/check-post.mjs');
    for (const action of actions) {
      if (action.name === 'publish') Object.assign(action, { description: 'Pushes one post to the blog, as a draft or live.', args: ['push', '{{inputs.slug}}'], inputs: [field('slug', 'text', 'Post', { required: true })] });
      if (action.name === 'send') Object.assign(action, { description: 'Sends the pitch for one backlink row.', args: ['{{record.url}}'] });
      if (action.name === 'rank-check') Object.assign(action, { description: 'Checks where each keyword ranks today.', inputs: [field('day', 'number', 'Day', { default: 1 })] });
    }
    actions.unshift({ name: 'check-post', title: 'Check post', description: 'Runs the sanity check on one post: headings, links and the meta description.', kind: 'script', run: 'scripts/check-post.mjs', args: ['posts/{{inputs.slug}}'], mcp: null, inputs: [field('slug', 'text', 'Post', { required: true })], quick: true, gate: null, keys: [], timeoutSeconds: 60 });
    actions.push({ name: 'keyword-volume', title: 'Look up keyword volume', description: 'Monthly searches for one keyword, from DataForSEO.', kind: 'mcp', run: null, args: [], mcp: { server: 'dataforseo', tool: 'api_request', args: { path: '/v3/keywords', keyword: '{{inputs.keyword}}' } }, inputs: [field('keyword', 'text', 'Keyword', { required: true })], quick: true, gate: null, keys: [], timeoutSeconds: 600 });
    return {
      agentKeys,
      definition: {
        actions,
        bundles: [
          {
            name: 'posts',
            title: 'Posts',
            description: 'One folder per post: the request, the research, the draft and its images.',
            path: 'posts/{slug}',
            key: 'slug',
            primary: 'post.md',
            meta: 'meta.json',
            collection: null,
            parts: [
              { file: 'request.json', title: 'request.json', optional: false, by: null },
              { file: 'research.md', title: 'Research', optional: false, by: 'topic-finder' },
              { file: 'post.md', title: 'Draft', optional: false, by: 'writer' },
              { file: 'images/*', title: 'Images', optional: true, by: 'writer' },
              { file: 'published.md', title: 'Published', optional: false, by: 'publisher' },
            ],
          },
        ],
        outputs: ['reports/**', 'tracking.md'],
        mcp: [
          { name: 'blog', title: null, declared: false, inSuite: true, tools: {} },
          { name: 'dataforseo', title: 'DataForSEO', declared: true, inSuite: false, tools: { api_request: 'read' } },
          { name: 'tinyfish', title: 'TinyFish', declared: true, inSuite: false, tools: {} },
        ],
      },
      listed: {
        blog: [{ name: 'list_posts', readOnly: true }, { name: 'get_post', readOnly: true }, { name: 'create_draft', readOnly: false }, { name: 'update_post', readOnly: false }, { name: 'publish_post' }, { name: 'delete_post', readOnly: false, destructive: true }],
        dataforseo: [{ name: 'api_request' }, { name: 'serp_live', readOnly: true }, { name: 'keyword_ideas', readOnly: true }],
      },
    };
  }
  if (worst && detail.id === 'wrst0006') {
    const long = 'fitzgerald-montgomery-logistics-und-praezisionstechnik-crm';
    script('scripts/localize-and-check-every-market-before-the-publish-gate.mjs');
    actions.push({
      name: 'localize-every-market',
      title: 'Localize the post for every one of the forty-one markets, check the hreflang tags, the currency formats and the legal footer, then hand each version to the publish gate with a summary of what changed and why',
      description: 'Localizes the approved post for every market in turn, checks the hreflang tags, currency formats and legal footer, and stops at the publish gate before any market goes live.',
      kind: 'script',
      run: 'scripts/localize-and-check-every-market-before-the-publish-gate.mjs',
      args: Array.from({ length: 12 }, (_, i) => `--market={{inputs.market_${i}}}`),
      mcp: null,
      inputs: [field('market_0', 'text', 'Market')],
      quick: false,
      gate: { kind: 'publish', label: 'Publish the localized post in every market, after the legal footer check', cost: { amount: 0.4, currency: 'EUR', per: 'market' } },
      keys: keyNames.slice(0, 3),
      timeoutSeconds: 86_400,
    });
    actions.push({ name: 'n', title: 'N', description: null, kind: 'mcp', run: null, args: [], mcp: { server: long, tool: 'merge_duplicate_contacts_across_all_markets_and_languages', args: {} }, inputs: [], quick: false, gate: null, keys: [], timeoutSeconds: 600 });
    const verbs = ['list', 'get', 'search', 'create', 'update', 'merge', 'archive', 'delete', 'send', 'export', 'sync'];
    const tools = (prefix: string, count: number): DemoTool[] =>
      Array.from({ length: count }, (_, i) => {
        const verb = verbs[i % verbs.length]!;
        return { name: `${verb}_${prefix}_${i}_with_a_very_long_tool_name_for_every_market`, ...(i % 3 === 0 ? {} : { readOnly: ['list', 'get', 'search', 'export'].includes(verb), destructive: ['delete', 'archive'].includes(verb) }) };
      });
    return {
      agentKeys,
      definition: {
        actions,
        bundles: [
          {
            name: 'localized-posts-for-every-market',
            title: 'Localized posts for every one of the forty-one markets, with research, drafts, legal checks and images',
            description: null,
            path: 'markets/{market}/posts',
            key: 'market',
            primary: 'localized-post-with-the-legal-footer-and-hreflang-tags.md',
            meta: null,
            collection: null,
            parts: Array.from({ length: 20 }, (_, i) => ({ file: i % 4 === 3 ? `images-${i}/**` : `stage-${i}-of-the-localization-workflow.md`, title: i % 2 ? `Stage ${i}` : `stage-${i}-of-the-localization-workflow.md`, optional: i % 4 === 3, by: null })),
          },
        ],
        outputs: Array.from({ length: 10 }, (_, i) => `reports/market-${i}/rankings-export-for-every-device-class-and-search-engine/**`),
        mcp: [
          { name: 'blog', title: null, declared: false, inSuite: true, tools: { publish_post: { gate: { kind: 'publish', label: 'Publish the post on the Fitzgerald-Montgomery blog in every market', cost: null } } } },
          { name: 'dataforseo-labs-keyword-research-and-serp-tracking', title: 'DataForSEO Labs: keyword research, SERP tracking and backlink gap analysis for 41 markets', declared: true, inSuite: false, tools: { api_request: 'read' } },
          { name: long, title: 'The CRM', declared: true, inSuite: false, tools: {} },
          { name: 'tinyfish', title: null, declared: true, inSuite: false, tools: {} },
        ],
      },
      listed: {
        blog: [{ name: 'list_posts', readOnly: true }, { name: 'publish_post' }, { name: 'delete_post', destructive: true }],
        'dataforseo-labs-keyword-research-and-serp-tracking': [{ name: 'api_request' }, ...tools('serp', 14)],
        [long]: tools('contacts', 16),
      },
    };
  }
  return { agentKeys, definition: { actions, bundles: [], outputs: [], mcp: [] }, listed: {} };
}

/** The default workflow's title, whatever the suite is called, as the orchestrator lists it. */
const DEFAULT_TITLE = 'Run the SOP';

function blankWorkflow(id: string, title: string): Workflow {
  return { id, title, description: null, inputs: [], instructions: id === 'default' ? null : '', agents: [], maxTurns: 20, tier: null, model: null };
}

function fieldsFrom(values: InputValues): InputField[] {
  return Object.entries(values).map(([id, value]) => ({
    id,
    type: typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'toggle' : value.length > 80 || value.includes('\n') ? 'longText' : 'text',
    title: id.charAt(0).toUpperCase() + id.slice(1).replace(/[-_]/g, ' '),
    description: null,
    required: false,
    default: value,
    options: [],
  }));
}

function usesOf(folder: Folder, agent: string): Workflow[] {
  return folder.workflows.filter((w) => w.agents.includes(agent));
}

function isRecordLog(folder: Folder, path: string): boolean {
  const match = /^data\/([^/]+)\//.exec(path);
  return match !== null && (folder.collections.includes(match[1]!) || match[1] === 'outcomes');
}

const listOf = (items: string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

function lineOf(folder: Folder, key: string): number | null {
  return printManifest(folder).lines.get(key) ?? null;
}

/** What changed in the gates: a workflow that gains or loses a gated subagent, or a gate that's different. */
function safetyChanges(before: Folder, after: Folder): SafetyChange[] {
  const gates = (folder: Folder) => {
    const map = new Map<string, { what: string; text: string }>();
    for (const workflow of folder.workflows) {
      for (const agent of workflow.agents) {
        const gate = folder.gates[agent];
        if (!gate) continue;
        const what = `Gated subagent ${agent}${workflow.id === 'default' ? '' : ` in “${workflow.title}”`}`;
        map.set(`${workflow.id}/${agent}`, { what, text: describeGate(gate) });
      }
    }
    return map;
  };
  const a = gates(before);
  const b = gates(after);
  const out: SafetyChange[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    if (a.get(key)?.text === b.get(key)?.text) continue;
    out.push({ what: (b.get(key) ?? a.get(key))!.what, before: a.get(key)?.text ?? null, after: b.get(key)?.text ?? null });
  }
  return out;
}

function describeGate(gate: GateSpec): string {
  const cost = gate.cost ? `, ${gate.cost.currency === 'USD' ? '$' : `${gate.cost.currency} `}${gate.cost.amount}` : '';
  return `${gateKinds[gate.kind]}${gate.label ? `: “${gate.label}”` : ''}${cost}`;
}

// ---- Text formats ----

/** `suite.yaml` from the workflows, with the line each workflow (`id`) starts on. */
function printManifest(folder: Folder): { text: string; lines: Map<string, number> } {
  const out: string[] = [];
  const lines = new Map<string, number>();
  const put = (line: string) => out.push(line);
  put(`name: ${scalar(folder.name)}`);
  if (folder.description) put(`description: ${scalar(folder.description)}`);
  const fallback = folder.workflows.find((w) => w.id === 'default');
  const inputs = (fields: InputField[], indent: string) => {
    if (fields.length === 0) return;
    put(`${indent}inputs:`);
    for (const field of fields) {
      const parts = [`type: ${field.type}`, `title: ${scalar(field.title)}`];
      if (field.required) parts.push('required: true');
      if (field.default !== null) parts.push(`default: ${typeof field.default === 'string' ? scalar(field.default) : String(field.default)}`);
      if (field.options.length > 0) parts.push(`options: [${field.options.map(scalar).join(', ')}]`);
      if (field.description) parts.push(`description: ${scalar(field.description)}`);
      put(`${indent}  ${field.id}: { ${parts.join(', ')} }`);
    }
  };
  if (fallback) {
    lines.set('default', out.length + 1);
    inputs(fallback.inputs, '');
  }
  const named = folder.workflows.filter((w) => w.id !== 'default');
  if (named.length > 0) {
    put('');
    put('workflows:');
    for (const workflow of named) {
      lines.set(workflow.id, out.length + 1);
      put(`  ${workflow.id}:`);
      put(`    title: ${scalar(workflow.title)}`);
      if (workflow.description) put(`    description: ${scalar(workflow.description)}`);
      inputs(workflow.inputs, '    ');
      put('    instructions: |');
      for (const line of (workflow.instructions ?? '').replace(/\n$/, '').split('\n')) put(line ? `      ${line}` : '');
      if (workflow.agents.length > 0) put(`    agents: [${workflow.agents.map(scalar).join(', ')}]`);
      put(`    maxTurns: ${workflow.maxTurns}`);
      if (workflow.tier) put(`    tier: ${workflow.tier}`);
    }
  }
  if (folder.collections.length > 0) {
    put('');
    put('collections:');
    for (const name of folder.collections) put(`  ${name}: { title: ${scalar(name.charAt(0).toUpperCase() + name.slice(1))} }`);
  }
  // M6d: the definition, compact.
  const { actions, bundles, outputs, mcp } = folder.definition;
  const flow = (values: string[]) => `[${values.map(scalar).join(', ')}]`;
  if (actions.length > 0) {
    put('');
    lines.set('actions', out.length + 1);
    put('actions:');
    for (const action of actions) {
      put(`  ${action.name}:`);
      put(`    title: ${scalar(action.title)}`);
      if (action.description) put(`    description: ${scalar(action.description)}`);
      if (action.run) put(`    run: ${scalar(action.run)}`);
      if (action.args.length > 0) put(`    args: ${flow(action.args)}`);
      if (action.mcp) put(`    mcp: ${JSON.stringify(action.mcp)}`);
      if (action.inputs.length > 0) put(`    inputs: { ${action.inputs.map((input) => `${input.id}: { type: ${input.type}${input.required ? ', required: true' : ''} }`).join(', ')} }`);
      if (action.quick) put('    quick: true');
      if (action.gate) put(`    gate: { kind: ${action.gate.kind}${action.gate.label ? `, label: ${JSON.stringify(action.gate.label)}` : ''} }`);
      if (action.keys.length > 0) put(`    keys: ${flow(action.keys)}`);
      if (action.timeoutSeconds !== 600) put(`    timeout: ${action.timeoutSeconds}`);
    }
  }
  if (bundles.length > 0) {
    put('');
    lines.set('bundles', out.length + 1);
    put('bundles:');
    for (const bundle of bundles) {
      put(`  ${bundle.name}:`);
      put(`    title: ${scalar(bundle.title)}`);
      if (bundle.description) put(`    description: ${scalar(bundle.description)}`);
      put(`    path: ${scalar(bundle.path)}`);
      if (bundle.primary) put(`    primary: ${scalar(bundle.primary)}`);
      if (bundle.meta) put(`    meta: ${scalar(bundle.meta)}`);
      if (bundle.collection) put(`    collection: ${bundle.collection}`);
      if (bundle.parts.length > 0) {
        put('    parts:');
        for (const part of bundle.parts) {
          const extra = [part.title !== part.file ? `title: ${scalar(part.title)}` : null, part.optional ? 'optional: true' : null, part.by ? `by: ${part.by}` : null].filter(Boolean);
          put(extra.length > 0 ? `      - { file: ${scalar(part.file)}, ${extra.join(', ')} }` : `      - ${scalar(part.file)}`);
        }
      }
    }
  }
  if (outputs.length > 0) {
    put('');
    put(`outputs: ${flow(outputs)}`);
  }
  const declared = mcp.filter((server) => server.declared);
  if (declared.length > 0) {
    put('');
    lines.set('mcp', out.length + 1);
    put('mcp:');
    for (const server of declared) {
      const tools = Object.entries(server.tools).map(([tool, value]) => `${tool}: ${value === 'read' ? 'read' : `{ gate: { kind: ${value.gate.kind} } }`}`);
      const parts = [server.title ? `title: ${scalar(server.title)}` : null, tools.length > 0 ? `tools: { ${tools.join(', ')} }` : null].filter(Boolean);
      put(`  ${server.name}: { ${parts.join(', ')} }`);
    }
  }
  return { text: `${out.join('\n')}\n`, lines };
}

function scalar(value: string): string {
  // Plain only when it can't be misread inside a flow map (no commas, braces or brackets) or as a key (`: `).
  return /^[A-Za-z0-9][\w ./()'’-]*$/.test(value) && !/[:#]\s|\s$/.test(value) ? value : JSON.stringify(value);
}

/** The loader's problems for a hand-written `suite.yaml`, as far as the demo checks: tabs, unclosed maps, unknown keys. */
function yamlProblems(text: string): SuiteProblem[] {
  const problems: SuiteProblem[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (problems.length >= 3) return;
    const at = i + 1;
    if (/^\s*\t/.test(line)) problems.push({ file: MANIFEST, line: at, message: 'Tabs can’t indent YAML: use spaces.' });
    else if ((line.match(/\{/g) ?? []).length !== (line.match(/\}/g) ?? []).length) problems.push({ file: MANIFEST, line: at, message: 'This { … } isn’t closed on its line.' });
    else {
      const key = /^([A-Za-z_][\w-]*)\s*:/.exec(line)?.[1];
      if (key && !TOP_KEYS.has(key)) problems.push({ file: MANIFEST, line: at, message: `Unknown key “${key}”. Unknown keys are an error so typos show up: remove it or fix its spelling.` });
    }
  });
  return problems;
}

function parseAgent(text: string): { description: string | null; tier: Tier | null; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { description: null, tier: null, body: text };
  const fields = new Map<string, string>();
  for (const line of match[1]!.split(/\r?\n/)) {
    const pair = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (pair) fields.set(pair[1]!, unquote(pair[2]!.trim()));
  }
  const tier = fields.get('tier');
  return {
    description: fields.get('description') || null,
    tier: tier === 'fast' || tier === 'standard' || tier === 'strong' ? tier : null,
    body: text.slice(match[0].length).replace(/^\r?\n/, ''),
  };
}

function agentProblem(text: string): { line: number | null; message: string } | null {
  if (!text.startsWith('---')) return null;
  const lines = text.split(/\r?\n/);
  const end = lines.indexOf('---', 1);
  if (end < 0) return { line: 1, message: 'The front matter isn’t closed: add a line with --- after it.' };
  for (let i = 1; i < end; i++) {
    const pair = /^tier:\s*(.*)$/.exec(lines[i]!);
    if (pair && !['fast', 'standard', 'strong'].includes(unquote(pair[1]!.trim()))) {
      return { line: i + 1, message: `tier must be fast, standard or strong, not “${unquote(pair[1]!.trim())}”.` };
    }
  }
  return null;
}

const unquote = (value: string) => (/^(["']).*\1$/.test(value) ? value.slice(1, -1) : value);

function newAgentText(input: AgentInput): string {
  const head = [input.description ? `description: ${scalar(input.description)}` : null, input.tier ? `tier: ${input.tier}` : null].filter(Boolean);
  const body = input.instructions?.trim() ? `${input.instructions.trim()}\n` : '';
  return head.length > 0 ? `---\n${head.join('\n')}\n---\n\n${body}` : body;
}

function withAgentFields(text: string, input: AgentInput): string {
  const current = parseAgent(text);
  return newAgentText({
    description: input.description === undefined ? current.description : input.description,
    tier: input.tier === undefined ? current.tier : input.tier,
    instructions: input.instructions ?? current.body,
  });
}

function printRules(rules: string[], notes: string[]): string {
  return `# Rules\n\nLearned from your feedback. Every agent follows them.\n\n${rules.map((rule) => `- ${rule}`).join('\n')}${notes.length > 0 ? `\n\n${notes.join('\n')}` : ''}\n`;
}

// ---- Seeds ----

const instructionsFor: Record<string, string> = {
  'topic-finder': 'List five topics with search demand that the blog hasn’t covered yet.\n\nFor each one, give the main keyword, its monthly searches and the three posts that rank first. Write the list to topics/next.md.\n',
  writer: 'Write the post on the topic you’re given, in the house style from AGENTS.md.\n\n- Aim for 800 words, with a table where numbers compare.\n- Start with the answer, then the detail.\n- Save the draft to posts/draft.md.\n',
  editor: 'Read posts/draft.md. Fix facts you can check, keep the tone friendly, and cut anything that repeats.\nUse British spelling throughout (colour, organise, flavour), and flag any US form you leave in a quote.\n',
  publisher: 'Publish posts/draft.md to the blog through the blog MCP server, with the title and description from its front matter.\n\nWrite the post’s URL to posts/published.md.\n',
  outreach: 'Write a pitch for the backlink in your input: under 120 words, naming the post in the first line and saying why it helps their readers.\n\nNever pitch a site twice in a month: check data/backlinks first.\n',
};

function seedFolder(detail: SuiteDetail, worst: boolean, now: number): Folder {
  const at = now - 9 * day;
  const files = new Map<string, FileRec>();
  const put = (path: string, text: string, extra: Partial<FileRec> = {}) => files.set(path, { text, modifiedAt: at, ...extra });
  const empty = worst && detail.id === 'wrst0003';
  const workflows: Workflow[] = empty ? [] : structuredClone(detail.workflows);
  for (const workflow of workflows) {
    // The default follows the SOP (AGENTS.md): no instructions or tier of its own.
    if (workflow.id === 'default') Object.assign(workflow, { title: DEFAULT_TITLE, description: null, instructions: null, tier: null });
    else if (!workflow.instructions?.trim()) workflow.instructions = `Work through ${workflow.title.toLowerCase()} with the subagents you need. Report what changed at the end.\n`;
  }
  const agents = new Map<string, { description: string | null; tier: Tier | null }>();
  for (const agent of empty ? [] : detail.agents) agents.set(agent.name, { description: agent.description, tier: agent.tier ?? null });
  for (const workflow of workflows) {
    for (const agent of workflow.agents) if (!agents.has(agent)) agents.set(agent, { description: null, tier: null });
  }

  if (worst && detail.id === 'wrst0006') {
    const names = [...agents.keys()];
    workflows.push({
      id: 'every-market',
      title: 'Localize, check and publish one post in every market, one market at a time, with a review before each publish and the rankings checked after',
      description: 'Forty markets, one after another.',
      inputs: [],
      instructions: `${Array.from({ length: 40 }, (_, i) => `${i + 1}. Market ${i + 1}: have ${names[i % names.length]} localize the post and check it, then publish it once it’s approved.`).join('\n')}\n`,
      agents: names,
      maxTurns: 100,
      tier: 'strong',
      model: null,
    });
  }

  if (!empty) {
    put(
      'AGENTS.md',
      `# ${detail.name}\n\n${detail.description ?? 'What this suite does, for every agent that works in it.'}\n\n## House style\n\n- Plain sentences, no jargon.\n- British spelling.\n- Every claim with a number has its source.\n\n## Folders\n\n- \`posts/\`: drafts and published posts.\n- \`topics/\`: topic research.\n- \`data/\`: records, written by the app.\n`,
    );
    put('CLAUDE.md', '<!-- Generated by Dashagent from AGENTS.md. Edits here are overwritten. -->\n\n@AGENTS.md\n');
    put('.claude/settings.json', '{\n  "permissions": { "defaultMode": "acceptEdits" }\n}\n');
  }
  for (const [name, agent] of agents) {
    const head = [agent.description ? `description: ${scalar(agent.description)}` : null, agent.tier ? `tier: ${agent.tier}` : null].filter(Boolean);
    const body = instructionsFor[name] ?? `Do your part of the work, then say in one line what you changed.\n`;
    put(`agents/${name}.md`, head.length > 0 ? `---\n${head.join('\n')}\n---\n\n${body}` : body);
  }
  for (const action of detail.declares.actions ?? []) {
    put(`scripts/${action.name}.mjs`, `// ${action.title}\nimport { readFile } from 'node:fs/promises';\n\nconst input = JSON.parse(await readFile(0, 'utf8'));\nconsole.log(JSON.stringify({ ok: true, input }));\n`);
  }
  if (detail.declares.hasDashboard) {
    const values = detail.declares.parameters.map((field) => `${field.id}: ${field.default === null ? '' : String(field.default)}`);
    put('preferences.md', `---\n${values.join('\n')}${values.length > 0 ? '\n' : ''}---\n# Your preferences\n\nKeep a friendly tone. Issues stay short, and every link has a line saying why it’s worth a click.\n`);
    put('dashboard/App.tsx', `import { Page } from '@dashagent/dashboard';\n\nexport default function App() {\n  return <Page title="${detail.name}" />;\n}\n`);
  }
  const collections = (detail.declares.collections ?? []).map((c) => c.name);
  for (const name of collections) put(`data/${name}/records.jsonl`, `{"id":"1","at":${now - day}}\n{"id":"2","at":${now}}\n`);
  if (detail.id === 'seostdo1') {
    put('.mcp.json', '{\n  "mcpServers": {\n    "blog": { "type": "http", "url": "http://127.0.0.1:47800/blog/mcp", "headers": { "Authorization": "Bearer ${BLOG_TOKEN}" } }\n  }\n}\n');
    put('skills/seo-checklist/SKILL.md', '---\nname: seo-checklist\ndescription: The checks every post passes before it’s published.\n---\n\n1. One H1, and the keyword in it.\n2. A meta description under 155 characters.\n3. Every image has alt text.\n');
    put('assets/cover.png', '', { binary: true, size: 48_213 });
    put('bin/check-links', '#!/usr/bin/env bash\nset -euo pipefail\n# Lists links in a draft that don’t answer 200.\ngrep -o "https\\?://[^) ]*" "$1" | while read -r url; do\n  code=$(curl -s -o /dev/null -w "%{http_code}" "$url")\n  [ "$code" = 200 ] || echo "$code $url"\ndone\n');
  }
  if (worst && detail.id === 'wrst0006') {
    put('research/keyword-universe-for-all-41-markets-and-every-device-class.md', Array.from({ length: 5000 }, (_, i) => `- ${['DACH', 'Nordics', 'Benelux'][i % 3]} · keyword ${i + 1}: “cold brew ${i}” — ${1000 + ((i * 37) % 9000)} searches a month`).join('\n') + '\n');
    put('dashboard/assets/logo-fitzgerald-montgomery.png', '', { binary: true, size: 2_400_000 });
    put('exports/rankings-export-2026-11-every-market-and-device.json', '', { size: 3_400_000 });
    put('scripts/rank-tracker-for-all-markets-and-devices.mjs', Array.from({ length: 420 }, (_, i) => `export const row${i} = await fetchRankings({ market: ${i % 41}, device: '${['desktop', 'mobile', 'tablet'][i % 3]}' });`).join('\n') + '\n');
  }
  // A folder with a suite.yaml gets it printed from its workflows.
  if (detail.hasManifest) put(MANIFEST, '');
  if (empty) put(MANIFEST, 'name: J\n');
  const folder: Folder = {
    name: detail.name,
    description: detail.description,
    workflows,
    files,
    gates: Object.fromEntries((detail.declares.agentPolicies ?? []).flatMap((policy) => (policy.gate ? [[policy.agent, policy.gate]] : []))),
    collections,
    ...seedDefinition(detail, worst, (path, text) => put(path, text)),
  };
  // AGENTS.md carries its generated section, as Create and the importer leave it.
  regenerate(folder);
  const sop = files.get(AGENTS);
  if (sop) sop.modifiedAt = at;
  return folder;
}

function seedChanges(suiteId: string, folder: Folder, worst: boolean, now: number): Change[] {
  const record = (id: string, at: number, extra: Partial<SuiteChange>): SuiteChange => ({
    id,
    kind: 'edit',
    by: 'you',
    summary: '',
    request: null,
    files: [],
    at,
    agentId: null,
    tier: null,
    usage: null,
    undone: false,
    canUndo: true,
    ...extra,
  });
  const file = (text: string, at: number): FileRec => ({ text, modifiedAt: at });
  const make = (rec: SuiteChange, list: Change['files']): Change => ({
    suiteId,
    record: { ...rec, files: list.map((f) => ({ path: f.path, change: f.before === null ? 'added' : f.after === null ? 'deleted' : 'modified' })) },
    files: list,
  });
  if (suiteId === 'seostdo1') {
    const outreach = folder.files.get('agents/outreach.md')!;
    const editor = folder.files.get('agents/editor.md')!;
    const yaml = folder.files.get(MANIFEST)!;
    const outreachBefore = outreach.text.replace('under 120 words, naming the post in the first line and saying why it helps their readers', 'short and friendly');
    const editorBefore = editor.text.replace(/\nUse British spelling[^\n]*\n/, '\n').replace('accuracy and tone.', 'accuracy and tone.');
    const yamlBefore = yaml.text.replace('writer, editor, ', 'writer, ');
    return [
      make(record('edtseed1', now - 5 * hour, { summary: 'Changed the agent outreach: shorter pitches that name the post first' }), [
        { path: 'agents/outreach.md', before: file(outreachBefore, now - 9 * day), after: { ...outreach } },
      ]),
      make(record('rch00090', now - 2 * day, { kind: 'chat', by: 'chat', summary: 'The chat rewrote the editor’s instructions', request: 'Make the editor stricter about British spelling.', agentId: 'claude' }), [
        { path: 'agents/editor.md', before: file(editorBefore, now - 9 * day), after: { ...editor } },
      ]),
      make(record('edtseed2', now - 4 * day, { summary: 'Removed editor from “Grow traffic”', undone: true, canUndo: false }), [
        { path: MANIFEST, before: { ...yaml }, after: file(yamlBefore, now - 4 * day) },
      ]),
      make(record('edtseed3', now - 6 * day, { kind: 'rules', summary: 'Edited the rules: 6 rules', canUndo: true }), [
        { path: 'rules.md', before: file('# Rules\n\n- Keep posts under 900 words.\n', now - 7 * day), after: file('# Rules\n\n- Keep posts under 900 words unless the topic needs a table.\n- End every post with a one-line summary.\n', now - 6 * day) },
      ]),
    ];
  }
  if (worst && suiteId === 'wrst0006') {
    const path = 'scripts/rank-tracker-for-all-markets-and-devices.mjs';
    const after = folder.files.get(path)!;
    const before = file(Array.from({ length: 400 }, (_, i) => `const line${i} = computeTheOldWay(${i}, 'market-${i % 41}');`).join('\n') + '\n', now - 30 * day);
    const notes = Array.from({ length: 12 }, (_, i) => ({
      path: `research/competitor-backlink-gap-analyst-for-dach-and-nordic-markets/notes-${i}.md`,
      before: null,
      after: file(`# Notes ${i}\n\n${'A-very-long-line-without-any-spaces-that-keeps-going-and-going-'.repeat(4)}\n`, now - 3 * day),
    }));
    const list: Change[] = [
      make(record('edtwrst1', now - 2 * hour, { summary: 'Rewrote the rank tracker for every market and device class, replacing the old per-market functions with one call per row' }), [{ path, before, after: { ...after } }]),
      make(record('edtwrst2', now - 3 * day, { kind: 'dashboardFiles', by: 'dashboard', summary: 'The dashboard wrote 12 research notes and the new logo' }), [
        ...notes,
        { path: 'dashboard/assets/logo-fitzgerald-montgomery.png', before: null, after: { text: '', binary: true, size: 2_400_000, modifiedAt: now - 3 * day } },
      ]),
    ];
    for (let i = 0; i < 28; i++) {
      list.push(
        make(record(`edtw${String(i).padStart(4, '0')}`, now - (4 + i) * day, { summary: i % 5 === 0 ? 'J' : `Changed market ${i + 1} in “Localize, check and publish one post in every market”`, undone: i % 4 === 1, canUndo: i % 4 !== 1 }), [
          { path: 'AGENTS.md', before: file(`# Old ${i}\n`, now - (5 + i) * day), after: file(`# New ${i}\n`, now - (4 + i) * day) },
        ]),
      );
    }
    return list;
  }
  return [];
}
