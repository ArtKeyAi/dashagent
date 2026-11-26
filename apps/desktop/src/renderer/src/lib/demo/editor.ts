import type {
  AgentDetail,
  AgentInput,
  DeclaredScript,
  EditOp,
  EditResult,
  EditableFile,
  FileDiff,
  GateInput,
  GateSpec,
  InputField,
  InputValues,
  PipelineChange,
  PipelineDetail,
  PipelineProblem,
  PipelineSummary,
  RulesInfo,
  RunInfo,
  SafetyChange,
  Schedule,
  StepInfo,
  StepInput,
  Tier,
  WorkflowInfo,
  WorkflowInput,
} from '@dashagent/types';
import type { DemoContext, Handler } from './backend';

/**
 * Development only: the pipeline editor's service (M6 task 8b), in memory. Each pipeline gets a folder of text files
 * the first time the editor asks: `pipeline.yaml` printed from its workflows, `AGENTS.md`, its agent files, scripts,
 * and a few read-only ones (generated files, a record log, a binary). Typed ops change the workflows and reprint
 * `pipeline.yaml`; raw writes change the files. Every save is a change with before and after, and any change can be
 * undone unless a later one touched the same file.
 * - Refused saves: a tab or an unknown key in `pipeline.yaml`, an unclosed `{`, a bad `tier:` in an agent file, a
 *   steps workflow with no steps, a step whose agent file is gone, removing an agent a workflow uses.
 * - Safety: adding, removing or changing a gate asks to confirm; turning a gated step off doesn't (it still gates).
 *   Pre-approved schedules (Skip approval on, not paused) whose workflow changes are listed too.
 * - Worst case: SEO studio for Fitzgerald-Montgomery gains a 40-step workflow, a 5,000-line file, a binary, a file
 *   over 1 MB, a whole rewrite in its history and 30 changes; "J" is an empty pipeline.
 * - Demo limits: a raw `pipeline.yaml` save keeps the workflows as they were (the editor doesn't parse YAML here), and
 *   runs don't follow edits.
 */

type Workflow = WorkflowInfo;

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
  scripts: DeclaredScript[];
  collections: string[];
}

interface Change {
  pipelineId: string;
  record: PipelineChange;
  files: Array<{ path: string; before: FileRec | null; after: FileRec | null }>;
}

class Refusal extends Error {
  constructor(
    message: string,
    readonly file = 'pipeline.yaml',
    readonly line: number | null = null,
  ) {
    super(message);
  }
}

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const MANIFEST = 'pipeline.yaml';
const LIMIT = 1024 * 1024;
const TOP_KEYS = new Set(['name', 'description', 'author', 'license', 'minTier', 'inputs', 'steps', 'runner', 'coordinator', 'workflows', 'scripts', 'agents', 'keys', 'domains', 'requires', 'paidActions', 'setup', 'parameters', 'collections', 'outcomes']);
const GENERATED = [/^CLAUDE\.md$/, /^\.claude\//, /^\.codex\//, /^\.opencode\//, /^opencode\.jsonc$/, /^\.agents\//];
const gateKinds: Record<GateSpec['kind'], string> = { approval: 'Needs your approval', money: 'Spends money', publish: 'Publishes', send: 'Sends a message', delete: 'Deletes' };

export function editorDemo(context: DemoContext, previous: Record<string, Handler>): Record<string, Handler> {
  const { emit, sleep, fixture } = context;
  const worst = fixture === 'worst';
  const now = Date.now();
  const folders = new Map<string, Folder>();
  /** `pipeline.yaml` texts the demo printed, with the workflows they hold, so an undo brings the workflows back too. */
  const printed = new Map<string, Pick<Folder, 'name' | 'description' | 'workflows'>>();
  const changes: Change[] = [];
  let ids = 0;
  const nextId = () => `edt${String(++ids).padStart(5, '0')}`;

  const base = <T>(method: string, params: unknown) => (previous[method] as (params: unknown) => Promise<T>)(params);

  async function folderOf(pipelineId: string): Promise<Folder> {
    const found = folders.get(pipelineId);
    if (found) return found;
    const detail = await base<PipelineDetail>('pipelines.get', { pipelineId });
    const again = folders.get(pipelineId);
    if (again) return again;
    const folder = seedFolder(detail, worst, now);
    folders.set(pipelineId, folder);
    reprint(folder);
    for (const change of seedChanges(pipelineId, folder, worst, now)) changes.push(change);
    return folder;
  }

  function reprint(folder: Folder) {
    // No pipeline.yaml for a folder without one: an empty one, or one that runs with an orchestrator (a free default).
    if (!folder.files.has(MANIFEST) && folder.workflows.every((w) => w.id === 'default' && w.kind === 'free')) return;
    const text = printManifest(folder).text;
    const current = folder.files.get(MANIFEST);
    if (current?.text !== text) folder.files.set(MANIFEST, { text, modifiedAt: Date.now() });
    printed.set(text, structuredClone({ name: folder.name, description: folder.description, workflows: folder.workflows }));
  }

  /** The workflows a `pipeline.yaml` text holds, when the demo printed it. */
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
  function withFolder<T extends PipelineSummary>(summary: T, folder: Folder): T {
    const next = { ...summary, name: folder.name, description: folder.description };
    if (!('steps' in summary)) return next;
    const agents = agentsOf(folder);
    const workflows = folder.workflows.map((workflow) => ({ ...workflow, steps: workflow.steps.map((step) => titled(step, agents, folder)) }));
    const fallback = workflows.find((w) => w.id === 'default');
    return {
      ...next,
      workflows,
      steps: fallback?.steps ?? [],
      inputs: fallback?.inputs ?? [],
      agents: agents.map(({ name, description, tier }) => ({ name, description, tier })),
    } as T;
  }

  // ---- Ops ----

  async function applyOp(pipelineId: string, folder: Folder, op: EditOp): Promise<string> {
    const workflowOf = (id: string) => {
      const found = folder.workflows.find((w) => w.id === id);
      if (!found) throw new Refusal(`There is no workflow "${id}".`);
      if (found.kind === 'free') throw new Refusal(`"${found.title}" is a free workflow: it has instructions, not steps.`);
      return found;
    };
    const index = (workflow: Workflow, at: number) => {
      if (at < 0 || at >= workflow.steps.length) throw new Refusal(`Step ${at + 1} isn't in "${workflow.id}": it has ${workflow.steps.length}.`);
      return at;
    };
    switch (op.op) {
      case 'step.move': {
        const workflow = workflowOf(op.workflow);
        const [step] = workflow.steps.splice(index(workflow, op.from), 1);
        workflow.steps.splice(Math.min(op.to, workflow.steps.length), 0, step!);
        return `Moved ${step!.id} to position ${op.to + 1} in ${op.workflow}`;
      }
      case 'step.toggle': {
        const workflow = workflowOf(op.workflow);
        const step = workflow.steps[index(workflow, op.index)]!;
        step.enabled = op.enabled;
        return `Turned ${op.enabled ? 'on' : 'off'} ${step.id} in ${op.workflow}`;
      }
      case 'step.add': {
        const workflow = workflowOf(op.workflow);
        if (op.newAgent) {
          if (!op.step.agent) throw new Refusal('A new agent needs a name: give the step its agent.');
          const path = `agents/${op.step.agent}.md`;
          if (folder.files.has(path)) throw new Refusal(`There is already an agent called ${op.step.agent}.`, path);
          folder.files.set(path, { text: newAgentText(op.newAgent), modifiedAt: Date.now() });
        }
        const step = stepFrom(op.step, workflow, folder);
        workflow.steps.splice(Math.min(op.index ?? workflow.steps.length, workflow.steps.length), 0, step);
        return `Added ${step.id}${op.newAgent ? ' (a new agent)' : ''} to ${op.workflow}`;
      }
      case 'step.remove': {
        const workflow = workflowOf(op.workflow);
        const [step] = workflow.steps.splice(index(workflow, op.index), 1);
        return `Removed ${step!.id} from ${op.workflow}`;
      }
      case 'workflow.set':
        return setWorkflow(folder, op.id, op.workflow);
      case 'workflow.remove': {
        if (op.id === 'default') throw new Refusal('The default workflow is the top-level steps: remove its steps instead.');
        if (!folder.workflows.some((w) => w.id === op.id)) throw new Refusal(`There is no workflow "${op.id}".`);
        folder.workflows = folder.workflows.filter((w) => w.id !== op.id);
        return `Removed the workflow ${op.id}`;
      }
      case 'workflow.fromTask': {
        const run = (await context.request('runs.get', { runId: op.runId }).catch(() => null)) as RunInfo | null;
        if (!run || run.pipelineId !== pipelineId || run.kind !== 'task' || !run.task) throw new Refusal(`Run ${op.runId} isn't a task of this pipeline.`);
        if (op.id === 'default' || folder.workflows.some((w) => w.id === op.id)) throw new Refusal(`There is already a workflow "${op.id}". Pick another name.`);
        return `${setWorkflow(folder, op.id, {
          kind: 'free',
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
          throw new Refusal(`${op.name} is used by ${listOf(uses.map((w) => `“${w.title}”`))}. Take it out of their steps and subagents first.`, MANIFEST, lineOf(folder, uses[0]!.id));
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
        if (path === MANIFEST) throw new Refusal('pipeline.yaml can’t be deleted here: the folder would stop being this pipeline.', path);
        folder.files.delete(path);
        return `Deleted ${path}`;
      }
      case 'file.rename': {
        const from = checkedPath(folder, op.from);
        const to = checkedPath(folder, op.to);
        const file = folder.files.get(from);
        if (!file) throw new Refusal(`There is no ${from}.`, from);
        if (from !== to && folder.files.has(to)) throw new Refusal(`There is already a ${to}.`, to);
        if (from === MANIFEST) throw new Refusal('pipeline.yaml keeps its name.', from);
        folder.files.delete(from);
        folder.files.set(to, { ...file, modifiedAt: Date.now() });
        return `Renamed ${from} to ${to}`;
      }
      case 'rules.set':
        throw new Refusal('Save the rules on their own.', 'rules.md');
    }
  }

  function checkedPath(folder: Folder, given: string): string {
    const path = given.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!path || path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').some((part) => part === '..' || part === '.' || part === '')) {
      throw new Refusal('Use a path inside the pipeline folder, such as scripts/check.mjs.', given);
    }
    if (path === '.git' || path.startsWith('.git/')) throw new Refusal('.git belongs to the app’s version history.', path);
    if (GENERATED.some((pattern) => pattern.test(path))) throw new Refusal('The app generates this file for each agent: edit AGENTS.md or agents/ instead.', path);
    if (isRecordLog(folder, path)) throw new Refusal('A record log: records change through the records, not the file editor.', path);
    if (/[<>:"|?*]/.test(path)) throw new Refusal('Windows doesn’t allow < > : " | ? * in file names.', path);
    if (path === 'rules.md') throw new Refusal('Edit the rules in Rules: they’re saved as a list.', path);
    return path;
  }

  /** What the loader would say about the staged folder: file and line. */
  function problemsOf(folder: Folder): PipelineProblem[] {
    const problems: PipelineProblem[] = [];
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
      if (workflow.kind === 'steps' && workflow.id !== 'default' && workflow.steps.length === 0) {
        problems.push({ file: MANIFEST, line: lines.get(workflow.id) ?? null, message: `The workflow “${workflow.title}” has no steps. Add one, or delete the workflow.` });
      }
      workflow.steps.forEach((step, i) => {
        if (!step.script && !agentFiles.has(step.agent)) {
          problems.push({ file: MANIFEST, line: lines.get(`${workflow.id}/${i}`) ?? null, message: `There is no agents/${step.agent}.md for the step ${step.id}.` });
        }
      });
      for (const agent of workflow.kind === 'free' ? (workflow.agents ?? []) : []) {
        if (!agentFiles.has(agent)) problems.push({ file: MANIFEST, line: lines.get(workflow.id) ?? null, message: `There is no agents/${agent}.md for “${workflow.title}”.` });
      }
    }
    return problems;
  }

  async function edit({ pipelineId, ops, confirmSafety, summary }: { pipelineId: string; ops: EditOp[]; confirmSafety?: boolean; summary?: string }): Promise<EditResult> {
    await sleep(worst ? 700 : 300);
    const folder = await folderOf(pipelineId);
    if (ops.every((op) => op.op === 'rules.set')) {
      const rules = (ops.at(-1) as Extract<EditOp, { op: 'rules.set' }>).rules;
      const problem = rules.map((rule, i) => ({ rule, i })).find(({ rule }) => /[\r\n]/.test(rule) || rule.length > 300);
      if (problem) return { status: 'refused', problems: [{ file: 'rules.md', line: problem.i + 3, message: `Rule ${problem.i + 1} must be one line of at most 300 characters.` }] };
      const change = (await context.request('demo.rules.set', { pipelineId, rules, summary })) as PipelineChange | null;
      if (!change) return { status: 'refused', problems: [{ file: 'rules.md', line: null, message: 'This edit changes nothing.' }] };
      return { status: 'applied', change };
    }
    const staged: Folder = { ...structuredClone({ ...folder, files: null }), files: new Map([...folder.files].map(([path, file]) => [path, { ...file }])) };
    const lines: string[] = [];
    for (const [i, op] of ops.entries()) {
      try {
        const before = JSON.stringify(staged.workflows) + staged.name + staged.description;
        lines.push(await applyOp(pipelineId, staged, op));
        if (op.op !== 'file.write' && JSON.stringify(staged.workflows) + staged.name + staged.description !== before) reprint(staged);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        return { status: 'refused', problems: [{ file: error.file, line: error.line, message: `${ops.length > 1 ? `Edit ${i + 1} (${op.op}): ` : ''}${error.message}` }] };
      }
    }
    const problems = problemsOf(staged);
    if (problems.length > 0) return { status: 'refused', problems };
    const touched = [...new Set([...folder.files.keys(), ...staged.files.keys()])].filter((path) => folder.files.get(path)?.text !== staged.files.get(path)?.text).sort();
    if (touched.length === 0) return { status: 'refused', problems: [{ file: MANIFEST, line: null, message: 'This edit changes nothing.' }] };

    const safety = safetyChanges(folder, staged);
    const schedules = await pausedSchedules(pipelineId, folder, staged);
    if ((safety.length > 0 || schedules.length > 0) && !confirmSafety) return { status: 'needsConfirm', safety, schedules };

    const record: PipelineChange = {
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
    changes.unshift({ pipelineId, record, files: touched.map((path) => ({ path, before: folder.files.get(path) ?? null, after: staged.files.get(path) ?? null })) });
    const renamed = staged.name !== folder.name || staged.description !== folder.description;
    Object.assign(folder, staged);
    emit({ name: 'history.changed', payload: { pipelineId } });
    if (renamed) void context.request('pipelines.list', {}).then((list) => emit({ name: 'pipelines.changed', payload: list as PipelineSummary[] }));
    return { status: 'applied', change: structuredClone(record) };
  }

  /** Pre-approved schedules (Skip approval on, not paused) whose workflow this edit changes. */
  async function pausedSchedules(pipelineId: string, before: Folder, after: Folder): Promise<string[]> {
    const list = ((await context.request('schedules.list', { pipelineId }).catch(() => [])) as Schedule[]).filter((s) => s.preApproved && !s.preApprovalPaused);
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
      const agents = workflow.kind === 'free' ? (workflow.agents.length > 0 ? workflow.agents : [...changedAgents]) : workflow.steps.map((s) => s.agent);
      return agents.some((agent) => changedAgents.has(agent));
    };
    return list.filter((s) => changed(s.target.workflow)).map((s) => s.title);
  }

  async function undo(pipelineId: string, changeId: string): Promise<PipelineChange> {
    await sleep(worst ? 800 : 400);
    const change = changes.find((c) => c.record.id === changeId && c.pipelineId === pipelineId)!;
    if (change.record.undone) throw new Error('That change was already undone.');
    const folder = await folderOf(pipelineId);
    for (const file of change.files) {
      if (folder.files.get(file.path)?.text === file.after?.text) continue;
      const later = changes.find((c) => c.pipelineId === pipelineId && c.record.at > change.record.at && !c.record.undone && c.files.some((f) => f.path === file.path));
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
    emit({ name: 'history.changed', payload: { pipelineId } });
    void context.request('pipelines.list', {}).then((list) => emit({ name: 'pipelines.changed', payload: list as PipelineSummary[] }));
    return structuredClone(change.record);
  }

  const readOnlyOf = (folder: Folder, path: string, file: FileRec): string | null => {
    if (GENERATED.some((pattern) => pattern.test(path))) return 'The app generates this file for each agent.';
    if (isRecordLog(folder, path)) return 'A record log: records change through the records, not the file editor.';
    if ((file.size ?? file.text.length) > LIMIT) return 'Over 1 MB, too big to edit here.';
    if (file.binary) return 'A binary file.';
    return null;
  };

  const rulesText = async (pipelineId: string) => {
    const info = (await context.request('rules.list', { pipelineId }).catch(() => null)) as RulesInfo | null;
    return info ? printRules(info.rules, info.notes) : null;
  };

  return {
    'pipelines.get': async (params: { pipelineId: string }) => {
      const detail = await base<PipelineDetail>('pipelines.get', params);
      return withFolder(detail, await folderOf(params.pipelineId));
    },
    'pipelines.list': async (params: unknown) => {
      const list = await base<PipelineSummary[]>('pipelines.list', params);
      return list.map((summary) => {
        const folder = folders.get(summary.id);
        return folder ? withFolder(summary, folder) : summary;
      });
    },
    'pipelines.edit': edit,
    'pipelines.files': async ({ pipelineId }: { pipelineId: string }) => {
      await sleep(worst ? 500 : 200);
      const folder = await folderOf(pipelineId);
      const list: EditableFile[] = [...folder.files].map(([path, file]) => ({ path, size: file.size ?? new Blob([file.text]).size, modifiedAt: file.modifiedAt, readOnly: readOnlyOf(folder, path, file) }));
      const rules = await rulesText(pipelineId);
      if (rules !== null && rules.trim()) list.push({ path: 'rules.md', size: new Blob([rules]).size, modifiedAt: now - 2 * day, readOnly: 'Edit the rules in Rules: they’re saved as a list.' });
      return list.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    },
    'pipelines.readFile': async ({ pipelineId, path }: { pipelineId: string; path: string }) => {
      await sleep(worst ? 450 : 150);
      const folder = await folderOf(pipelineId);
      if (path === 'rules.md') {
        const text = (await rulesText(pipelineId)) ?? '';
        return { path, text, size: new Blob([text]).size, readOnly: 'Edit the rules in Rules: they’re saved as a list.' };
      }
      const file = folder.files.get(path);
      if (!file) throw new Error(`There is no ${path}.`);
      const readOnly = readOnlyOf(folder, path, file);
      const unreadable = file.binary || (file.size ?? 0) > LIMIT;
      return { path, text: unreadable ? '' : file.text, size: file.size ?? new Blob([file.text]).size, readOnly };
    },
    'pipelines.agent': async ({ pipelineId, name }: { pipelineId: string; name: string }): Promise<AgentDetail> => {
      await sleep(worst ? 400 : 120);
      const folder = await folderOf(pipelineId);
      const file = `agents/${name}.md`;
      const found = folder.files.get(file);
      if (!found) throw new Error(`There is no ${file}.`);
      const parsed = parseAgent(found.text);
      return { name, file, description: parsed.description, tier: parsed.tier, instructions: parsed.body, usedBy: usesOf(folder, name).map((w) => w.id) };
    },
    'pipelines.changes': async (params: { pipelineId: string }) => {
      await folderOf(params.pipelineId);
      const earlier = ((await base<PipelineChange[]>('pipelines.changes', params).catch(() => [])) ?? []) as PipelineChange[];
      const mine = changes.filter((c) => c.pipelineId === params.pipelineId).map((c) => structuredClone(c.record));
      return [...mine, ...earlier].sort((a, b) => b.at - a.at);
    },
    'pipelines.undoChange': async (params: { pipelineId: string; changeId?: string }) => {
      if (params.changeId && changes.some((c) => c.record.id === params.changeId)) return undo(params.pipelineId, params.changeId);
      const listed = ((await base<PipelineChange[]>('pipelines.changes', { pipelineId: params.pipelineId }).catch(() => [])) ?? []) as PipelineChange[];
      const target = listed.find((c) => c.id === params.changeId);
      // The M5 demo undoes only its latest change; an older one clashes with what came after it.
      if (target && target.kind !== 'rule' && target.kind !== 'consolidate' && target.kind !== 'rules' && target.kind !== 'chat' && !target.canUndo) {
        await sleep(400);
        throw new Error('A later change touched the same files, so undoing this one would clash. Undo the later change first.');
      }
      return base('pipelines.undoChange', params);
    },
    'pipelines.changeDiff': async ({ pipelineId, changeId }: { pipelineId: string; changeId: string }): Promise<FileDiff[]> => {
      const change = changes.find((c) => c.record.id === changeId);
      if (!change) return previous['pipelines.changeDiff'] ? base<FileDiff[]>('pipelines.changeDiff', { pipelineId, changeId }) : [];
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

function titled(step: StepInfo, agents: Array<{ name: string; description: string | null; tier: Tier | null }>, folder: Folder): StepInfo {
  if (step.script) {
    const script = folder.scripts.find((s) => s.name === step.script || s.path === step.script);
    return { ...step, title: script?.title ?? step.script };
  }
  const agent = agents.find((a) => a.name === step.agent);
  return { ...step, title: agent?.description ?? step.agent };
}

function stepFrom(input: StepInput, workflow: Workflow, folder: Folder): StepInfo {
  const name = input.script ? (input.script.replace(/^.*\//, '').replace(/\.[^.]+$/, '') || input.script) : (input.agent ?? '');
  if (!name) throw new Refusal('A step needs an agent or a script.');
  if (input.script && !folder.scripts.some((s) => s.name === input.script) && !/^(scripts|bin)\//.test(input.script)) {
    throw new Refusal(`There is no script “${input.script}”: name one from scripts:, or a file under scripts/ or bin/.`);
  }
  let id = name;
  for (let n = 2; workflow.steps.some((s) => s.id.toLowerCase() === id.toLowerCase()); n++) id = `draft-${n}`;
  const agentTier = parseAgent(folder.files.get(`agents/${input.agent}.md`)?.text ?? '').tier;
  return {
    id,
    agent: name,
    title: name,
    tier: input.tier ?? agentTier ?? 'standard',
    gate: input.gate ? gateOf(input.gate) : null,
    outputs: input.outputs ?? [],
    locks: [],
    script: input.script ?? null,
    enabled: true,
  };
}

const gateOf = (gate: GateInput): GateSpec => ({ kind: gate.kind, label: gate.label ?? null, cost: gate.cost ?? null });

function setWorkflow(folder: Folder, id: string, input: WorkflowInput): string {
  if (id === 'default') {
    if (input.kind === 'free' || input.instructions !== undefined || input.agents != null || input.maxTurns != null || input.tier != null) {
      throw new Refusal('The default workflow is the top-level steps; its instructions are AGENTS.md. Only its title, description and inputs change here.');
    }
    if (input.title === null || input.title === '') throw new Refusal('The pipeline needs a name.');
    let workflow = folder.workflows.find((w) => w.id === 'default');
    if (!workflow) {
      workflow = blankWorkflow('default', folder.name, 'steps');
      folder.workflows.unshift(workflow);
    }
    if (input.title !== undefined) {
      workflow.title = input.title;
      folder.name = input.title;
    }
    if (input.description !== undefined) {
      workflow.description = input.description || null;
      folder.description = input.description || null;
    }
    if (input.inputs !== undefined) workflow.inputs = input.inputs;
    return 'Changed the default workflow';
  }
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(id)) throw new Refusal(`"${id}" can't name a workflow: use lowercase letters, digits and -, starting with a letter.`);
  const existing = folder.workflows.find((w) => w.id === id);
  const free = input.kind ? input.kind === 'free' : existing ? existing.kind === 'free' : input.instructions !== undefined;
  if (free && !(input.instructions ?? existing?.instructions)?.trim()) throw new Refusal(existing ? 'A free workflow needs instructions.' : 'A new free workflow needs instructions.');
  if (!free && (input.instructions !== undefined || input.agents != null || input.maxTurns != null || input.tier != null)) {
    throw new Refusal('Instructions, subagents, tier and turn limit belong to a free workflow.');
  }
  const workflow = existing ?? blankWorkflow(id, input.title ?? id, free ? 'free' : 'steps');
  if (!existing) folder.workflows.push(workflow);
  workflow.kind = free ? 'free' : 'steps';
  if (input.title !== undefined) workflow.title = input.title || id;
  if (input.description !== undefined) workflow.description = input.description || null;
  if (input.inputs !== undefined) workflow.inputs = input.inputs;
  if (free) {
    workflow.steps = [];
    if (input.instructions !== undefined) workflow.instructions = input.instructions;
    if (input.agents !== undefined) workflow.agents = input.agents ?? [];
    if (input.tier !== undefined) workflow.tier = input.tier;
    if (input.maxTurns !== undefined) workflow.maxTurns = input.maxTurns;
  }
  return `${existing ? 'Changed' : 'Added'} the workflow ${id}`;
}

function blankWorkflow(id: string, title: string, kind: Workflow['kind']): Workflow {
  return { id, title, description: null, kind, inputs: [], steps: [], agents: [], maxTurns: null, outputs: [], instructions: kind === 'free' ? '' : null, tier: null };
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
  return folder.workflows.filter((w) => (w.kind === 'free' ? w.agents.includes(agent) : w.steps.some((s) => !s.script && s.agent === agent)));
}

function isRecordLog(folder: Folder, path: string): boolean {
  const match = /^data\/([^/]+)\//.exec(path);
  return match !== null && (folder.collections.includes(match[1]!) || match[1] === 'outcomes');
}

const listOf = (items: string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

function lineOf(folder: Folder, key: string): number | null {
  return printManifest(folder).lines.get(key) ?? null;
}

/** What changed in the gates: added, removed or different. Turned off steps still count, so turning one off isn't a change. */
function safetyChanges(before: Folder, after: Folder): SafetyChange[] {
  const gates = (folder: Folder) => {
    const map = new Map<string, { what: string; text: string }>();
    for (const workflow of folder.workflows) {
      for (const step of workflow.steps) {
        if (!step.gate) continue;
        const what = `Gate on the ${step.script ? 'script' : 'step'} ${step.id}${workflow.id === 'default' ? '' : ` in “${workflow.title}”`}`;
        map.set(`${workflow.id}/${step.id}`, { what, text: describeGate(step.gate) });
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

/** `pipeline.yaml` from the workflows, with the line each workflow (`id`) and step (`id/index`) starts on. */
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
  const steps = (workflow: Workflow, indent: string) => {
    put(`${indent}steps:${workflow.steps.length === 0 ? ' []' : ''}`);
    workflow.steps.forEach((step, i) => {
      lines.set(`${workflow.id}/${i}`, out.length + 1);
      put(`${indent}  - ${step.script ? `script: ${scalar(step.script)}` : `agent: ${scalar(step.agent)}`}`);
      if (step.id !== (step.script ?? step.agent)) put(`${indent}    id: ${step.id}`);
      if (step.tier !== 'standard') put(`${indent}    tier: ${step.tier}`);
      if (step.enabled === false) put(`${indent}    enabled: false`);
      if (step.gate) {
        const gate = [`kind: ${step.gate.kind}`];
        if (step.gate.label) gate.push(`label: ${scalar(step.gate.label)}`);
        if (step.gate.cost) gate.push(`cost: { amount: ${step.gate.cost.amount}, currency: ${step.gate.cost.currency} }`);
        put(`${indent}    gate: { ${gate.join(', ')} }`);
      }
      if (step.outputs.length > 0) put(`${indent}    outputs: [${step.outputs.map(scalar).join(', ')}]`);
    });
  };
  if (fallback && fallback.kind === 'steps') {
    lines.set('default', out.length + 1);
    inputs(fallback.inputs, '');
    put('');
    steps(fallback, '');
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
      if (workflow.kind === 'free') {
        put('    instructions: |');
        for (const line of (workflow.instructions ?? '').split('\n')) put(line ? `      ${line}` : '');
        if (workflow.agents.length > 0) put(`    agents: [${workflow.agents.map(scalar).join(', ')}]`);
        if (workflow.maxTurns !== null) put(`    maxTurns: ${workflow.maxTurns}`);
        if (workflow.tier) put(`    tier: ${workflow.tier}`);
      } else steps(workflow, '    ');
    }
  }
  if (folder.scripts.length > 0) {
    put('');
    put('scripts:');
    for (const script of folder.scripts) {
      const gate = script.gate ? `, gate: { kind: ${script.gate.kind}${script.gate.label ? `, label: ${scalar(script.gate.label)}` : ''} }` : '';
      put(`  ${script.name}: { path: ${script.path}${gate} }`);
    }
  }
  if (folder.collections.length > 0) {
    put('');
    put('collections:');
    for (const name of folder.collections) put(`  ${name}: { title: ${scalar(name.charAt(0).toUpperCase() + name.slice(1))} }`);
  }
  return { text: `${out.join('\n')}\n`, lines };
}

function scalar(value: string): string {
  // Plain only when it can't be misread inside a flow map (no commas, braces or brackets) or as a key (`: `).
  return /^[A-Za-z0-9][\w ./()'’-]*$/.test(value) && !/[:#]\s|\s$/.test(value) ? value : JSON.stringify(value);
}

/** The loader's problems for a hand-written `pipeline.yaml`, as far as the demo checks: tabs, unclosed maps, unknown keys. */
function yamlProblems(text: string): PipelineProblem[] {
  const problems: PipelineProblem[] = [];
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

function seedFolder(detail: PipelineDetail, worst: boolean, now: number): Folder {
  const at = now - 9 * day;
  const files = new Map<string, FileRec>();
  const put = (path: string, text: string, extra: Partial<FileRec> = {}) => files.set(path, { text, modifiedAt: at, ...extra });
  const empty = worst && detail.id === 'wrst0003';
  const workflows: Workflow[] = empty
    ? []
    : structuredClone(
        detail.workflows && detail.workflows.length > 0
          ? detail.workflows
          : detail.steps.length > 0
            ? [{ id: 'default', title: detail.name, description: detail.description, kind: 'steps' as const, inputs: detail.inputs, steps: detail.steps, agents: [], maxTurns: null, outputs: [] }]
            : detail.agents.length > 0
              ? [{ id: 'default', title: detail.name, description: detail.description, kind: 'free' as const, inputs: detail.inputs, steps: [], agents: detail.agents.map((a) => a.name), maxTurns: null, outputs: [] }]
              : [],
      );
  for (const workflow of workflows) {
    if (workflow.id === 'default') workflow.title = detail.name;
    // Steps workflows and a free default (it follows AGENTS.md) carry no instructions or tier.
    workflow.instructions = null;
    workflow.tier = null;
    if (workflow.kind === 'free' && workflow.id !== 'default') {
      workflow.instructions =
        workflow.id === 'growth'
          ? 'Grow the blog’s organic traffic this week.\n\n1. Have the topic finder pick one topic.\n2. Have the writer draft it and the editor approve it.\n3. Publish it.\n4. Pitch it to two backlink prospects from Backlinks.\n'
          : `Work through ${workflow.title.toLowerCase()} with the subagents you need. Report what changed at the end.\n`;
      workflow.tier = workflow.id === 'growth' ? 'standard' : null;
    }
  }
  const agents = new Map<string, { description: string | null; tier: Tier | null }>();
  for (const agent of empty ? [] : detail.agents) agents.set(agent.name, { description: agent.description, tier: null });
  for (const workflow of workflows) {
    for (const step of workflow.steps) {
      if (step.script) continue;
      const known = agents.get(step.agent);
      agents.set(step.agent, { description: known?.description ?? step.title, tier: known?.tier ?? (step.tier === 'standard' ? null : step.tier) });
    }
  }

  if (worst && detail.id === 'wrst0006') {
    const names = [...agents.keys()];
    const gate = (i: number): GateSpec | null =>
      i % 13 === 4 ? { kind: 'publish', label: `Publish market ${i + 1} of 41`, cost: null } : i % 17 === 9 ? { kind: 'money', label: 'Buy rank data', cost: { amount: 12345.68, currency: 'USD', per: null } } : null;
    workflows.push({
      id: 'every-market',
      title: 'Localize, check and publish one post in every market, one step per market, with a review before each publish and the rankings checked after',
      description: 'Forty steps, one per market.',
      kind: 'steps',
      inputs: [],
      steps: Array.from({ length: 40 }, (_, i): StepInfo => {
        const agent = names[i % names.length]!;
        return { id: i < names.length ? agent : `market-${String(i + 1).padStart(2, '0')}`, agent, title: agent, tier: i % 3 === 0 ? 'fast' : 'standard', gate: gate(i), outputs: [], locks: [], script: null, enabled: i % 7 !== 3 };
      }),
      agents: [],
      maxTurns: null,
      outputs: [],
    });
  }

  if (!empty) {
    put(
      'AGENTS.md',
      `# ${detail.name}\n\n${detail.description ?? 'What this pipeline does, for every agent that works in it.'}\n\n## House style\n\n- Plain sentences, no jargon.\n- British spelling.\n- Every claim with a number has its source.\n\n## Folders\n\n- \`posts/\`: drafts and published posts.\n- \`topics/\`: topic research.\n- \`data/\`: records, written by the app.\n`,
    );
    put('CLAUDE.md', '<!-- Generated by Dashagent from AGENTS.md. Edits here are overwritten. -->\n\n@AGENTS.md\n');
    put('.claude/settings.json', '{\n  "permissions": { "defaultMode": "acceptEdits" }\n}\n');
  }
  for (const [name, agent] of agents) {
    const head = [agent.description ? `description: ${scalar(agent.description)}` : null, agent.tier ? `tier: ${agent.tier}` : null].filter(Boolean);
    const body = instructionsFor[name] ?? `Do your part of the work, then say in one line what you changed.\n`;
    put(`agents/${name}.md`, head.length > 0 ? `---\n${head.join('\n')}\n---\n\n${body}` : body);
  }
  for (const script of detail.declares.scripts ?? []) {
    put(script.path, `// ${script.title}\nimport { readFile } from 'node:fs/promises';\n\nconst input = JSON.parse(await readFile(0, 'utf8'));\nconsole.log(JSON.stringify({ ok: true, input }));\n`);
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
  if (empty) put(MANIFEST, 'name: J\n');
  return {
    name: detail.name,
    description: detail.description,
    workflows,
    files,
    scripts: detail.declares.scripts ?? [],
    collections,
  };
}

function seedChanges(pipelineId: string, folder: Folder, worst: boolean, now: number): Change[] {
  const record = (id: string, at: number, extra: Partial<PipelineChange>): PipelineChange => ({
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
  const make = (rec: PipelineChange, list: Change['files']): Change => ({
    pipelineId,
    record: { ...rec, files: list.map((f) => ({ path: f.path, change: f.before === null ? 'added' : f.after === null ? 'deleted' : 'modified' })) },
    files: list,
  });
  if (pipelineId === 'seostdo1') {
    const outreach = folder.files.get('agents/outreach.md')!;
    const editor = folder.files.get('agents/editor.md')!;
    const yaml = folder.files.get(MANIFEST)!;
    const outreachBefore = outreach.text.replace('under 120 words, naming the post in the first line and saying why it helps their readers', 'short and friendly');
    const editorBefore = editor.text.replace(/\nUse British spelling[^\n]*\n/, '\n').replace('accuracy and tone.', 'accuracy and tone.');
    const yamlBefore = yaml.text.replace('  - agent: editor\n    tier: fast\n', '');
    return [
      make(record('edtseed1', now - 5 * hour, { summary: 'Changed the agent outreach: shorter pitches that name the post first' }), [
        { path: 'agents/outreach.md', before: file(outreachBefore, now - 9 * day), after: { ...outreach } },
      ]),
      make(record('rch00090', now - 2 * day, { kind: 'chat', by: 'chat', summary: 'The chat rewrote the editor’s instructions', request: 'Make the editor stricter about British spelling.', agentId: 'claude' }), [
        { path: 'agents/editor.md', before: file(editorBefore, now - 9 * day), after: { ...editor } },
      ]),
      make(record('edtseed2', now - 4 * day, { summary: 'Removed editor from default', undone: true, canUndo: false }), [
        { path: MANIFEST, before: { ...yaml }, after: file(yamlBefore, now - 4 * day) },
      ]),
      make(record('edtseed3', now - 6 * day, { kind: 'rules', summary: 'Edited the rules: 6 rules', canUndo: true }), [
        { path: 'rules.md', before: file('# Rules\n\n- Keep posts under 900 words.\n', now - 7 * day), after: file('# Rules\n\n- Keep posts under 900 words unless the topic needs a table.\n- End every post with a one-line summary.\n', now - 6 * day) },
      ]),
    ];
  }
  if (worst && pipelineId === 'wrst0006') {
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
        make(record(`edtw${String(i).padStart(4, '0')}`, now - (4 + i) * day, { summary: i % 5 === 0 ? 'J' : `Turned off market-${String(i + 1).padStart(2, '0')} in “Localize, check and publish one post in every market”`, undone: i % 4 === 1, canUndo: i % 4 !== 1 }), [
          { path: 'AGENTS.md', before: file(`# Old ${i}\n`, now - (5 + i) * day), after: file(`# New ${i}\n`, now - (4 + i) * day) },
        ]),
      );
    }
    return list;
  }
  return [];
}
