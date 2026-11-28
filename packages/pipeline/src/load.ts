import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  DEFAULT_WORKFLOW,
  type AgentPolicy,
  type DeclaredCollection,
  type DeclaredScript,
  type GateSpec,
  type InputField,
  type PipelineDeclares,
  type PipelineProblem,
  type Role,
  type RunnerKind,
  type Tier,
  type WorkflowKind,
} from '@dashagent/types';
import { isMap, isScalar, LineCounter, parseDocument, type Document } from 'yaml';
import type { ZodError } from 'zod';
import { readDeclares } from './declares';
import { AgentFrontmatter, frontmatterTier, Manifest, OUTCOMES_COLLECTION, type ManifestStep } from './manifest';
import { checkReservations } from './safety/reserve';

/** Reads a pipeline folder into one validated value (M3 "The pipeline format"). */

export const MANIFEST_FILE = 'pipeline.yaml';
export const RULES_FILE = 'AGENTS.md';
export const AGENTS_DIR = 'agents';

export interface AgentFile {
  name: string;
  /** Relative to the pipeline folder, with forward slashes. */
  file: string;
  description: string | null;
  /** From `tier` or Claude's `model` alias; null when the file doesn't say. */
  tier: Tier | null;
  /** M6b: the front matter's `role`, and its `model` as a hint; null when the file doesn't say. */
  role?: Role | null;
  model?: string | null;
  /** The instructions: the file without its frontmatter. */
  body: string;
  /** Hash of the whole file, for step versions. */
  hash: string;
}

export interface PipelineStep {
  id: string;
  /** The agent's name; for a script step, the script's name or path (for labels). */
  agent: string;
  /** M5b: a script step runs this script (a name in `scripts:` or a path) with these arguments, without an agent. */
  script: { ref: string; args: string[] } | null;
  tier: Tier;
  /** M6b: declared on the step, else on the agent file; null: inferred when routed. */
  role?: Role | null;
  /** M6b: the step's model hint, else the agent file's. */
  model?: string | null;
  gate: GateSpec | null;
  outputs: string[];
  locks: string[];
  /** The step's entry in `pipeline.yaml`, as JSON, for step versions. `enabled` is left out: turning a step off and on doesn't change it. */
  spec: string;
}

/** M6: a step as declared, on or off (`enabled: false`). Off steps don't run, but their gates count. */
export type DeclaredStep = PipelineStep & { enabled: boolean };

export interface Pipeline {
  folder: string;
  name: string;
  description: string | null;
  hasManifest: boolean;
  declaredRunner: RunnerKind | null;
  /** The coordinating agent's name, or null when `AGENTS.md` coordinates. */
  coordinator: string | null;
  inputs: InputField[];
  /** The top-level steps that run: those not turned off. */
  steps: PipelineStep[];
  /** M6: every top-level step in file order, turned off ones included (for gates, safety and the editor). */
  allSteps: DeclaredStep[];
  agents: AgentFile[];
  /** `AGENTS.md`, when the folder has one. */
  rules: string | null;
  version: string | null;
  /** Keys, domains, paid actions, setup fields, skills, MCP servers, hooks (M4). */
  declares: PipelineDeclares;
  /** M5b: the workflows, `default` first when the top-level steps, a coordinator or `AGENTS.md` make one. */
  workflows: Workflow[];
  /** M5b: per-subagent policy from `agents:`. */
  agentPolicies: AgentPolicy[];
  /** M5b: named scripts from `scripts:`, with the hash of each file. */
  scripts: PipelineScript[];
  /** M5b: record collections from `collections:`. */
  collections: DeclaredCollection[];
}

/** A workflow: fixed steps, or free instructions run by an orchestrator agent with the subagents it may use. */
export interface Workflow {
  id: string;
  title: string;
  description: string | null;
  kind: WorkflowKind;
  inputs: InputField[];
  /** The steps that run: those not turned off. */
  steps: PipelineStep[];
  /** M6: every step in file order, turned off ones included. Empty for a free workflow. */
  allSteps: DeclaredStep[];
  /** A free workflow's instructions. Null for the default free workflow, which follows the coordinator or `AGENTS.md`. */
  instructions: string | null;
  /** A free workflow's subagents. */
  agents: string[];
  tier: Tier | null;
  /** M6b: a free workflow's orchestrator model hint. */
  model?: string | null;
  maxTurns: number | null;
  outputs: string[];
}

export interface PipelineScript extends DeclaredScript {
  /** sha256 of the file, or null when it's missing (a problem). */
  hash: string | null;
  args: string[];
}

/** Script steps and `scripts:` run files from these folders only. */
export const SCRIPT_DIRS = ['scripts', 'bin'] as const;
export const DEFAULT_SCRIPT_TIMEOUT_S = 600;
export const DEFAULT_MAX_TURNS = 20;

export type LoadResult = { ok: true; pipeline: Pipeline } | { ok: false; problems: PipelineProblem[]; name: string };

const DEFAULT_TIER: Tier = 'standard';

/** File names Windows reserves, with or without an extension. */
export const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** The one input a pipeline without a manifest gets: what this run should do. */
const REQUEST_INPUT: InputField = {
  id: 'request',
  type: 'longText',
  title: 'Request',
  description: 'What this run should do.',
  required: false,
  default: null,
  options: [],
};

/**
 * The runner a pipeline uses unless the user picks one: its own choice, else steps when it lists any. Turned off
 * steps count, so switching steps off never flips a pipeline to its coordinator.
 */
export function defaultRunner(pipeline: Pick<Pipeline, 'declaredRunner' | 'allSteps'>): RunnerKind {
  return pipeline.declaredRunner ?? (pipeline.allSteps.length > 0 ? 'steps' : 'coordinator');
}

export async function loadPipeline(folder: string): Promise<LoadResult> {
  const problems: PipelineProblem[] = [];
  const fallbackName = basename(folder);

  const agents = await loadAgents(folder, problems);
  const rules = await readOptional(join(folder, RULES_FILE));
  const manifestText = await readOptional(join(folder, MANIFEST_FILE));

  if (manifestText === null) {
    if (rules === null && agents.length === 0) {
      return {
        ok: false,
        name: fallbackName,
        problems: [{ file: '.', line: null, message: 'Not a pipeline: there is no pipeline.yaml, AGENTS.md or agents folder.' }],
      };
    }
    const declares = await readDeclares(folder, null, [], problems);
    if (problems.length > 0) return { ok: false, name: fallbackName, problems };
    const plugin = await readPluginJson(folder);
    return {
      ok: true,
      pipeline: {
        folder,
        name: plugin?.name ?? firstHeading(rules) ?? fallbackName,
        description: plugin?.description ?? null,
        hasManifest: false,
        declaredRunner: null,
        coordinator: null,
        inputs: [REQUEST_INPUT],
        steps: [],
        allSteps: [],
        agents,
        rules,
        version: null,
        declares,
        workflows: [defaultFreeWorkflow(plugin?.name ?? firstHeading(rules) ?? fallbackName, null, agents, null, [REQUEST_INPUT])],
        agentPolicies: [],
        scripts: [],
        collections: [],
      },
    };
  }

  const parsed = parseManifest(manifestText);
  if (!parsed.ok) return { ok: false, name: fallbackName, problems: [...parsed.problems, ...problems] };
  const { manifest, lineOf } = parsed;

  const known = new Set(agents.map((agent) => agent.name));
  const scripts = await loadScripts(folder, manifest, lineOf, problems);
  const scriptNames = new Set(scripts.map((script) => script.name));
  const stepContext: StepContext = { folder, agents, known, scriptNames, lineOf, problems };
  // Turned off steps count as declared here, so switching the last one off never fails the load or changes the runner.
  const allSteps = parseSteps(manifest.steps ?? [], ['steps'], stepContext);
  const steps = enabledOf(allSteps);

  if (manifest.coordinator && !known.has(manifest.coordinator)) {
    problems.push({
      file: MANIFEST_FILE,
      line: lineOf(['coordinator']),
      message: `There is no ${AGENTS_DIR}/${manifest.coordinator}.md to coordinate.`,
    });
  }
  const runner = manifest.runner ?? null;
  if (runner === 'steps' && allSteps.length === 0) {
    problems.push({ file: MANIFEST_FILE, line: lineOf(['runner']), message: 'The steps runner needs at least one step.' });
  }
  if (allSteps.length === 0 && !manifest.coordinator && rules === null) {
    problems.push({
      file: MANIFEST_FILE,
      line: null,
      message: `Nothing to run: list steps, name a coordinator, or add ${RULES_FILE}.`,
    });
  }
  const declares = await readDeclares(folder, { manifest, lineOf }, allSteps.map((step) => step.id), problems);
  const agentPolicies = parsePolicies(manifest, known, declares, lineOf, problems);
  const collections = parseCollections(manifest, lineOf, problems);
  const outcomes = toFields(manifest.outcomes);
  const inputs = toFields(manifest.inputs);
  const defaultInputs = inputs.length > 0 || allSteps.length > 0 ? inputs : [REQUEST_INPUT];
  const workflows: Workflow[] = [];
  if (allSteps.length > 0) {
    workflows.push({
      id: DEFAULT_WORKFLOW,
      title: manifest.name,
      description: manifest.description ?? null,
      kind: 'steps',
      inputs: defaultInputs,
      steps,
      allSteps,
      instructions: null,
      agents: [],
      tier: null,
      model: null,
      maxTurns: null,
      outputs: [],
    });
  } else if (manifest.coordinator || rules !== null) {
    workflows.push(defaultFreeWorkflow(manifest.name, manifest.description ?? null, agents, manifest.coordinator ?? null, defaultInputs));
  }
  for (const [id, workflow] of Object.entries(manifest.workflows ?? {})) {
    const at = ['workflows', id];
    if (id === DEFAULT_WORKFLOW) {
      problems.push({ file: MANIFEST_FILE, line: lineOf(at), message: '"default" is the top-level steps. Give this workflow another name.' });
      continue;
    }
    for (const agent of workflow.agents ?? []) {
      if (!known.has(agent)) problems.push({ file: MANIFEST_FILE, line: lineOf([...at, 'agents']), message: `There is no ${AGENTS_DIR}/${agent}.md.` });
    }
    const workflowInputs = toFields(workflow.inputs);
    const declared = workflow.steps ? parseSteps(workflow.steps, [...at, 'steps'], stepContext, workflowInputs) : [];
    workflows.push({
      id,
      title: workflow.title ?? id,
      description: workflow.description ?? null,
      kind: workflow.steps ? 'steps' : 'free',
      inputs: workflowInputs,
      steps: enabledOf(declared),
      allSteps: declared,
      instructions: workflow.instructions ?? null,
      agents: workflow.agents ?? agents.map((agent) => agent.name),
      tier: workflow.tier ?? null,
      model: workflow.model ?? null,
      maxTurns: workflow.instructions ? (workflow.maxTurns ?? DEFAULT_MAX_TURNS) : null,
      outputs: (workflow.outputs ?? []).map((path) => path.replaceAll('\\', '/')),
    });
  }
  if (problems.length > 0) return { ok: false, name: manifest.name, problems };

  const pipeline: Pipeline = {
    folder,
    name: manifest.name,
    description: manifest.description ?? null,
    hasManifest: true,
    declaredRunner: runner,
    coordinator: manifest.coordinator ?? null,
    inputs: defaultInputs,
    steps,
    allSteps,
    agents,
    rules,
    version: manifest.version ?? null,
    // The M5b and M6 lists appear only when declared, so older pipelines' declares stay exactly as they were.
    declares: {
      ...declares,
      ...(scripts.length > 0 ? { scripts: scripts.map(({ hash: _hash, args: _args, ...script }) => script) } : {}),
      ...(agentPolicies.length > 0 ? { agentPolicies } : {}),
      ...(collections.length > 0 ? { collections } : {}),
      ...(outcomes.length > 0 ? { outcomes } : {}),
    },
    workflows,
    agentPolicies,
    scripts,
    collections,
  };
  for (const problem of checkReservations(pipeline)) {
    problems.push({ file: MANIFEST_FILE, line: problem.path ? lineOf(problem.path) : null, message: problem.message });
  }
  if (problems.length > 0) return { ok: false, name: manifest.name, problems };
  return { ok: true, pipeline };
}

/** The default workflow of a pipeline that runs with a coordinator (or `AGENTS.md`): free, over every other agent. */
function defaultFreeWorkflow(name: string, description: string | null, agents: AgentFile[], coordinator: string | null, inputs: InputField[]): Workflow {
  return {
    id: DEFAULT_WORKFLOW,
    title: name,
    description,
    kind: 'free',
    inputs,
    steps: [],
    allSteps: [],
    instructions: null,
    agents: agents.filter((agent) => agent.name !== coordinator).map((agent) => agent.name),
    tier: null,
    model: null,
    maxTurns: null,
    outputs: [],
  };
}

type LineOf = (path: Array<string | number>) => number | null;

interface StepContext {
  folder: string;
  agents: AgentFile[];
  known: Set<string>;
  scriptNames: Set<string>;
  lineOf: LineOf;
  problems: PipelineProblem[];
}

const INPUT_REFERENCE = /\{\{\s*inputs\.([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g;

/** The steps that run: those not turned off (the same objects, so they compare equal). */
const enabledOf = (steps: DeclaredStep[]): PipelineStep[] => steps.filter((step) => step.enabled);

/**
 * A list of steps (the top-level one, or a workflow's), checked against the agents and scripts. Turned off steps are
 * checked like the others: their ids still name result files, and their gates still count.
 */
function parseSteps(entries: ManifestStep[], at: Array<string | number>, context: StepContext, inputs?: InputField[]): DeclaredStep[] {
  const { known, scriptNames, lineOf, problems, agents } = context;
  const steps: DeclaredStep[] = [];
  const ids = new Set<string>();
  entries.forEach((step, index) => {
    const here = [...at, index];
    const script = step.script?.replaceAll('\\', '/') ?? null;
    const scriptLabel = script && (scriptNames.has(script) ? script : (script.split('/').pop()?.replace(/\.[^.]+$/, '') ?? script));
    const name = step.agent ?? scriptLabel ?? 'script';
    const id = step.id ?? name;
    // Step ids name result files, so they must differ ignoring case and avoid Windows' device names.
    if (ids.has(id.toLowerCase())) {
      problems.push({ file: MANIFEST_FILE, line: lineOf(here), message: `Two steps are called "${id}". Give one an id.` });
    }
    if (WINDOWS_RESERVED.test(id)) {
      problems.push({ file: MANIFEST_FILE, line: lineOf(here), message: `"${id}" can't name a step: Windows reserves it. Give the step an id.` });
    }
    ids.add(id.toLowerCase());
    if (step.agent && !known.has(step.agent)) {
      problems.push({ file: MANIFEST_FILE, line: lineOf([...here, 'agent']), message: `There is no ${AGENTS_DIR}/${step.agent}.md for this step.` });
    }
    if (script && !scriptNames.has(script)) {
      const problem = scriptPathProblem(context.folder, script);
      if (problem) problems.push({ file: MANIFEST_FILE, line: lineOf([...here, 'script']), message: problem });
    }
    const inputIds = inputs ?? null;
    for (const arg of step.args ?? []) {
      for (const match of arg.matchAll(INPUT_REFERENCE)) {
        if (inputIds && !inputIds.some((input) => input.id === match[1])) {
          problems.push({ file: MANIFEST_FILE, line: lineOf([...here, 'args']), message: `{{inputs.${match[1]}}} names no input of this workflow.` });
        }
      }
    }
    const agent = step.agent ? agents.find((item) => item.name === step.agent) : undefined;
    const { enabled, ...spec } = step;
    steps.push({
      id,
      agent: name,
      script: script ? { ref: script, args: step.args ?? [] } : null,
      tier: step.tier ?? agent?.tier ?? DEFAULT_TIER,
      role: step.role ?? agent?.role ?? null,
      model: step.model ?? agent?.model ?? null,
      gate: gateOf(step.gate),
      outputs: (step.outputs ?? []).map((path) => path.replaceAll('\\', '/')),
      locks: step.locks ?? [],
      spec: JSON.stringify(spec),
      enabled: enabled ?? true,
    });
  });
  return steps;
}

type ManifestGate = NonNullable<ManifestStep['gate']>;

function gateOf(gate: ManifestGate | undefined): GateSpec | null {
  if (!gate) return null;
  return { kind: gate.kind, label: gate.label ?? null, cost: gate.cost ? { ...gate.cost, per: gate.cost.per ?? null } : null };
}

/** Why a script path can't run, or null. Scripts live under `scripts/` or `bin/`. */
export function scriptPathProblem(folder: string, path: string): string | null {
  const parts = path.split('/');
  if (!SCRIPT_DIRS.includes(parts[0] as (typeof SCRIPT_DIRS)[number]) || parts.length < 2 || parts.includes('..')) {
    return `"${path}" isn't a script: name one under scripts: or give a file under scripts/ or bin/.`;
  }
  if (!existsSync(join(folder, path))) return `There is no ${path}.`;
  return null;
}

async function loadScripts(folder: string, manifest: Manifest, lineOf: LineOf, problems: PipelineProblem[]): Promise<PipelineScript[]> {
  const scripts: PipelineScript[] = [];
  for (const [name, script] of Object.entries(manifest.scripts ?? {})) {
    const path = script.run.replaceAll('\\', '/');
    const problem = scriptPathProblem(folder, path);
    if (problem) problems.push({ file: MANIFEST_FILE, line: lineOf(['scripts', name, 'run']), message: problem });
    const bytes = problem ? null : await readFile(join(folder, path));
    for (const key of script.keys ?? []) {
      if (!manifest.keys?.[key]) problems.push({ file: MANIFEST_FILE, line: lineOf(['scripts', name, 'keys']), message: `${key} isn't declared under keys.` });
    }
    scripts.push({
      name,
      path,
      title: script.title ?? name,
      gate: gateOf(script.gate),
      keys: script.keys ?? [],
      timeoutSeconds: script.timeout ?? DEFAULT_SCRIPT_TIMEOUT_S,
      hash: bytes ? createHash('sha256').update(bytes).digest('hex') : null,
      args: script.args ?? [],
    });
  }
  return scripts;
}

function parsePolicies(manifest: Manifest, known: Set<string>, declares: PipelineDeclares, lineOf: LineOf, problems: PipelineProblem[]): AgentPolicy[] {
  return Object.entries(manifest.agents ?? {}).map(([agent, policy]) => {
    const at = ['agents', agent];
    if (!known.has(agent)) problems.push({ file: MANIFEST_FILE, line: lineOf(at), message: `There is no ${AGENTS_DIR}/${agent}.md.` });
    for (const key of policy.keys ?? []) {
      if (!manifest.keys?.[key]) problems.push({ file: MANIFEST_FILE, line: lineOf([...at, 'keys']), message: `${key} isn't declared under keys.` });
    }
    for (const server of policy.mcp ?? []) {
      const need = declares.requirements.mcp?.some((item) => item.name === server) ?? false;
      if (!need && !declares.mcpServers.some((item) => item.name === server)) {
        problems.push({ file: MANIFEST_FILE, line: lineOf([...at, 'mcp']), message: `There is no MCP server "${server}" in .mcp.json or under requirements.mcp.` });
      }
    }
    return {
      agent,
      gate: gateOf(policy.gate),
      tier: policy.tier ?? null,
      locks: policy.locks ?? [],
      keys: policy.keys ?? [],
      mcp: policy.mcp ?? [],
      ...(policy.role ? { role: policy.role } : {}),
      ...(policy.model ? { model: policy.model } : {}),
    };
  });
}

function parseCollections(manifest: Manifest, lineOf: LineOf, problems: PipelineProblem[]): DeclaredCollection[] {
  return Object.entries(manifest.collections ?? {}).map(([name, collection]) => {
    if (name === OUTCOMES_COLLECTION) {
      problems.push({ file: MANIFEST_FILE, line: lineOf(['collections', name]), message: `"${name}" is reserved for run outcomes. Give this collection another name.` });
    }
    if (collection.key && !collection.fields[collection.key]) {
      problems.push({ file: MANIFEST_FILE, line: lineOf(['collections', name, 'key']), message: `The key "${collection.key}" isn't one of the fields.` });
    }
    return { name, title: collection.title ?? name, description: collection.description ?? null, key: collection.key ?? null, fields: toFields(collection.fields) };
  });
}

/** `inputs` and `setup` entries as the app's fields. */
export function toFields(entries: Manifest['inputs']): InputField[] {
  return Object.entries(entries ?? {}).map(([id, input]) => ({
    id,
    type: input.type,
    title: input.title ?? id,
    description: input.description ?? null,
    required: input.required ?? false,
    default: input.default ?? null,
    options: input.options ?? [],
  }));
}

// ---- pipeline.yaml ----------------------------------------------------------------------------

type ManifestResult =
  | { ok: true; manifest: Manifest; lineOf: (path: Array<string | number>) => number | null }
  | { ok: false; problems: PipelineProblem[] };

export function parseManifest(text: string): ManifestResult {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false, uniqueKeys: true });
  if (doc.errors.length > 0) {
    return {
      ok: false,
      problems: doc.errors.map((error) => ({
        file: MANIFEST_FILE,
        line: error.linePos?.[0].line ?? lines.linePos(error.pos[0]).line,
        message: error.message.split('\n')[0] ?? 'This YAML is invalid.',
      })),
    };
  }
  const lineOf = (path: Array<string | number>) => nodeLine(doc, lines, path);
  const result = Manifest.safeParse(doc.toJS() ?? {});
  if (!result.success) return { ok: false, problems: zodProblems(result.error, lineOf, doc, lines) };
  return { ok: true, manifest: result.data, lineOf };
}

function nodeLine(doc: Document, lines: LineCounter, path: Array<string | number>): number | null {
  for (let depth = path.length; depth >= 0; depth--) {
    const node = depth === 0 ? doc.contents : doc.getIn(path.slice(0, depth), true);
    const range = (node as { range?: [number, number, number] } | null | undefined)?.range;
    if (range) return lines.linePos(range[0]).line;
  }
  return null;
}

function zodProblems(
  error: ZodError,
  lineOf: (path: Array<string | number>) => number | null,
  doc: Document,
  lines: LineCounter,
): PipelineProblem[] {
  return error.issues.map((issue) => {
    const path = issue.path.filter((part): part is string | number => typeof part !== 'symbol');
    if (issue.code === 'unrecognized_keys') {
      const key = issue.keys[0] ?? '';
      return { file: MANIFEST_FILE, line: keyLine(doc, lines, path, key) ?? lineOf(path), message: `Unknown key "${issue.keys.join('", "')}".` };
    }
    const where = path.length > 0 ? `${path.join('.')}: ` : '';
    return { file: MANIFEST_FILE, line: lineOf(path), message: `${where}${issue.message}` };
  });
}

function keyLine(doc: Document, lines: LineCounter, path: Array<string | number>, key: string): number | null {
  const node = path.length === 0 ? doc.contents : doc.getIn(path, true);
  if (!isMap(node)) return null;
  const pair = node.items.find((item) => isScalar(item.key) && item.key.value === key);
  const range = (pair?.key as { range?: [number, number, number] } | undefined)?.range;
  return range ? lines.linePos(range[0]).line : null;
}

// ---- agents/*.md ------------------------------------------------------------------------------

async function loadAgents(folder: string, problems: PipelineProblem[]): Promise<AgentFile[]> {
  const dir = join(folder, AGENTS_DIR);
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).filter((name) => name.toLowerCase().endsWith('.md')).sort();
  const agents: AgentFile[] = [];
  for (const fileName of names) {
    const file = `${AGENTS_DIR}/${fileName}`;
    const text = await readFile(join(dir, fileName), 'utf8');
    const parsed = parseAgentFile(text);
    if (!parsed.ok) {
      problems.push({ file, line: parsed.line, message: parsed.message });
      continue;
    }
    agents.push({
      name: fileName.slice(0, -3),
      file,
      description: parsed.frontmatter.description?.trim() || null,
      tier: frontmatterTier(parsed.frontmatter),
      role: parsed.frontmatter.role ?? null,
      model: parsed.frontmatter.model?.trim() || null,
      body: parsed.body,
      hash: createHash('sha256').update(text).digest('hex'),
    });
  }
  return agents;
}

type AgentParse =
  | { ok: true; frontmatter: AgentFrontmatter; body: string }
  | { ok: false; line: number | null; message: string };

/** Splits a Claude-style agent file into its YAML frontmatter and its instructions. */
export function parseAgentFile(text: string): AgentParse {
  const normalized = text.replace(/^﻿/, '').replaceAll('\r\n', '\n');
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(normalized);
  if (!match) return { ok: true, frontmatter: {}, body: normalized.trim() };
  const lines = new LineCounter();
  const doc = parseDocument(match[1] ?? '', { lineCounter: lines, prettyErrors: false });
  if (doc.errors.length > 0) {
    const error = doc.errors[0]!;
    return { ok: false, line: lines.linePos(error.pos[0]).line + 1, message: `Frontmatter: ${error.message.split('\n')[0]}` };
  }
  const result = AgentFrontmatter.safeParse(doc.toJS() ?? {});
  if (!result.success) {
    const issue = result.error.issues[0]!;
    return { ok: false, line: null, message: `Frontmatter: ${issue.path.join('.')} ${issue.message}`.trim() };
  }
  return { ok: true, frontmatter: result.data, body: normalized.slice(match[0].length).trim() };
}

// ---- helpers ----------------------------------------------------------------------------------

export async function readOptional(path: string): Promise<string | null> {
  return existsSync(path) ? readFile(path, 'utf8') : null;
}

/** A Claude plugin's own name and description, when the folder is one. */
async function readPluginJson(folder: string): Promise<{ name: string | null; description: string | null } | null> {
  const text = await readOptional(join(folder, '.claude-plugin', 'plugin.json'));
  if (text === null) return null;
  try {
    const value = JSON.parse(text) as { name?: unknown; description?: unknown };
    return {
      name: typeof value.name === 'string' && value.name ? value.name : null,
      description: typeof value.description === 'string' && value.description ? value.description : null,
    };
  } catch {
    return null;
  }
}

function firstHeading(markdown: string | null): string | null {
  const match = markdown ? /^#\s+(.+)$/m.exec(markdown) : null;
  return match?.[1]?.trim() || null;
}
