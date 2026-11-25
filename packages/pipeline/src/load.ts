import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { GateSpec, InputField, PipelineDeclares, PipelineProblem, RunnerKind, Tier } from '@dashagent/types';
import { isMap, isScalar, LineCounter, parseDocument, type Document } from 'yaml';
import type { ZodError } from 'zod';
import { readDeclares } from './declares';
import { AgentFrontmatter, frontmatterTier, Manifest } from './manifest';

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
  /** The instructions: the file without its frontmatter. */
  body: string;
  /** Hash of the whole file, for step versions. */
  hash: string;
}

export interface PipelineStep {
  id: string;
  agent: string;
  tier: Tier;
  gate: GateSpec | null;
  outputs: string[];
  locks: string[];
  /** The step's entry in `pipeline.yaml`, as JSON, for step versions. */
  spec: string;
}

export interface Pipeline {
  folder: string;
  name: string;
  description: string | null;
  hasManifest: boolean;
  declaredRunner: RunnerKind | null;
  /** The coordinating agent's name, or null when `AGENTS.md` coordinates. */
  coordinator: string | null;
  inputs: InputField[];
  steps: PipelineStep[];
  agents: AgentFile[];
  /** `AGENTS.md`, when the folder has one. */
  rules: string | null;
  version: string | null;
  /** Keys, domains, paid actions, setup fields, skills, MCP servers, hooks (M4). */
  declares: PipelineDeclares;
}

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

/** The runner a pipeline uses unless the user picks one: its own choice, else steps when it lists any. */
export function defaultRunner(pipeline: Pick<Pipeline, 'declaredRunner' | 'steps'>): RunnerKind {
  return pipeline.declaredRunner ?? (pipeline.steps.length > 0 ? 'steps' : 'coordinator');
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
        agents,
        rules,
        version: null,
        declares,
      },
    };
  }

  const parsed = parseManifest(manifestText);
  if (!parsed.ok) return { ok: false, name: fallbackName, problems: [...parsed.problems, ...problems] };
  const { manifest, lineOf } = parsed;

  const known = new Set(agents.map((agent) => agent.name));
  const steps: PipelineStep[] = [];
  const ids = new Set<string>();
  (manifest.steps ?? []).forEach((step, index) => {
    const id = step.id ?? step.agent;
    // Step ids name result files, so they must differ ignoring case and avoid Windows' device names.
    if (ids.has(id.toLowerCase())) {
      problems.push({ file: MANIFEST_FILE, line: lineOf(['steps', index]), message: `Two steps are called "${id}". Give one an id.` });
    }
    if (WINDOWS_RESERVED.test(id)) {
      problems.push({ file: MANIFEST_FILE, line: lineOf(['steps', index]), message: `"${id}" can't name a step: Windows reserves it. Give the step an id.` });
    }
    ids.add(id.toLowerCase());
    const agent = agents.find((item) => item.name === step.agent);
    if (!known.has(step.agent)) {
      problems.push({
        file: MANIFEST_FILE,
        line: lineOf(['steps', index, 'agent']),
        message: `There is no ${AGENTS_DIR}/${step.agent}.md for this step.`,
      });
    }
    steps.push({
      id,
      agent: step.agent,
      tier: step.tier ?? agent?.tier ?? DEFAULT_TIER,
      gate: step.gate
        ? {
            kind: step.gate.kind,
            label: step.gate.label ?? null,
            cost: step.gate.cost ? { ...step.gate.cost, per: step.gate.cost.per ?? null } : null,
          }
        : null,
      outputs: (step.outputs ?? []).map((path) => path.replaceAll('\\', '/')),
      locks: step.locks ?? [],
      spec: JSON.stringify(step),
    });
  });

  if (manifest.coordinator && !known.has(manifest.coordinator)) {
    problems.push({
      file: MANIFEST_FILE,
      line: lineOf(['coordinator']),
      message: `There is no ${AGENTS_DIR}/${manifest.coordinator}.md to coordinate.`,
    });
  }
  const runner = manifest.runner ?? null;
  if (runner === 'steps' && steps.length === 0) {
    problems.push({ file: MANIFEST_FILE, line: lineOf(['runner']), message: 'The steps runner needs at least one step.' });
  }
  if (steps.length === 0 && !manifest.coordinator && rules === null) {
    problems.push({
      file: MANIFEST_FILE,
      line: null,
      message: `Nothing to run: list steps, name a coordinator, or add ${RULES_FILE}.`,
    });
  }
  const declares = await readDeclares(folder, { manifest, lineOf }, steps.map((step) => step.id), problems);
  if (problems.length > 0) return { ok: false, name: manifest.name, problems };

  const inputs = toFields(manifest.inputs);

  return {
    ok: true,
    pipeline: {
      folder,
      name: manifest.name,
      description: manifest.description ?? null,
      hasManifest: true,
      declaredRunner: runner,
      coordinator: manifest.coordinator ?? null,
      inputs: inputs.length > 0 || steps.length > 0 ? inputs : [REQUEST_INPUT],
      steps,
      agents,
      rules,
      version: manifest.version ?? null,
      declares,
    },
  };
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
