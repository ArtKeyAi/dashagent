import { AgentName, Manifest, WINDOWS_RESERVED } from '@dashagent/pipeline';
import { GateKind, GpuNeed, InputType, InputValue, RunnerKind, Tier } from '@dashagent/types';
import { z } from 'zod';
import { isRecord, toPosix } from './files';
import { oldPaths, outsideWording, pathMap } from './paths';
import { keptTarget } from './read/keep';
import type { SourceSummary } from './summary';

/**
 * The draft: what the import agent submits through `import_submit` (and what the code derives on its own as the
 * baseline). Code turns it into the pipeline's files; scripts, hooks, MCP servers and keys found in config always come
 * from the code's walk of the source, never from here.
 */

const Field = z.strictObject({
  id: z.string().min(1).max(64),
  type: InputType,
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  required: z.boolean().optional(),
  default: InputValue.optional(),
  /** The choices, for a `choice` field. */
  options: z.array(z.string().min(1).max(100)).min(1).max(50).optional(),
});

const Price = z.strictObject({
  amount: z.number().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code, such as USD.'),
  per: z.string().min(1).max(60).optional(),
});

const Gate = z.strictObject({ kind: GateKind, label: z.string().min(1).max(200).optional(), cost: Price.optional() });

export const DraftAgent = z
  .strictObject({
    name: z.string().min(1).max(64),
    description: z.string().max(500).optional(),
    tier: Tier.optional(),
    /** Claude Code tool names (Read, Write, Edit, Bash, Grep, Glob, WebFetch, WebSearch); unset means every tool. */
    tools: z.array(z.string().min(1).max(60)).max(40).optional(),
    /** A source file kept verbatim as the instructions: an agent, command or skill file. */
    from: z.string().min(1).max(300).optional(),
    /** Written instructions, when no source file holds them. */
    instructions: z.string().min(1).max(20000).optional(),
  })
  .refine((agent) => (agent.from === undefined) !== (agent.instructions === undefined), {
    message: 'Give each agent either "from" (a source file) or "instructions", not both.',
  });
export type DraftAgent = z.infer<typeof DraftAgent>;

const DraftMcpNeed = z.strictObject({
  /** The server name agents see: tools are `mcp__<name>__<tool>`. */
  name: z.string().min(1).max(64),
  title: z.string().min(1).max(100).optional(),
  /** What the steps use it for. */
  why: z.string().max(300).optional(),
  /** Tool names, without the `mcp__<name>__` prefix. */
  tools: z.array(z.string().min(1).max(100)).max(100).optional(),
  /** False when the steps can do without it. True by default. */
  required: z.boolean().optional(),
});

const DraftStep = z.strictObject({
  id: z.string().min(1).max(64).optional(),
  agent: z.string().min(1).max(64),
  tier: Tier.optional(),
  gate: Gate.optional(),
  outputs: z.array(z.string().min(1).max(200)).max(20).optional(),
});

export const Draft = z.strictObject({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  runner: RunnerKind.optional(),
  /** Coordinator mode: the coordinating agent. Without it, the rules coordinate. */
  coordinator: z.string().max(64).optional(),
  /** AGENTS.md: rules for every step. */
  rules: z.string().max(20000).optional(),
  agents: z.array(DraftAgent).min(1).max(30),
  steps: z.array(DraftStep).max(30).optional(),
  inputs: z.array(Field).max(20).optional(),
  setup: z.array(Field).max(20).optional(),
  keys: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(64),
        title: z.string().min(1).max(100).optional(),
        description: z.string().max(500).optional(),
        required: z.boolean().optional(),
      }),
    )
    .max(30)
    .optional(),
  domains: z.array(z.strictObject({ host: z.string().min(1).max(253), why: z.string().max(300).optional() })).max(50).optional(),
  paidActions: z
    .array(
      z.strictObject({
        label: z.string().min(1).max(200),
        kind: GateKind.exclude(['approval']),
        cost: Price.optional(),
        step: z.string().min(1).max(64).optional(),
      }),
    )
    .max(30)
    .optional(),
  requirements: z
    .strictObject({
      tools: z.array(z.string().min(1).max(60)).max(30).optional(),
      gpu: GpuNeed.optional(),
      notes: z.string().max(1000).optional(),
      /** Files the steps read that must exist in the pipeline folder before a run (pipeline paths). */
      files: z.array(z.string().min(1).max(200)).max(200).optional(),
      /** MCP servers the steps use, including ones the source names only in prose. */
      mcp: z.array(DraftMcpNeed).max(30).optional(),
    })
    .optional(),
  minTier: Tier.optional(),
  notes: z.array(z.string().min(1).max(500)).max(30).optional(),
});
export type Draft = z.infer<typeof Draft>;

/** The JSON Schema of the draft, for the `import_submit` tool. */
export function draftJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(Draft, { unrepresentable: 'any' }) as Record<string, unknown>;
}

export type DraftCheck =
  | {
      ok: true;
      /** The draft with code-found keys, domains and MCP needs added. */
      draft: Draft;
      /** Keys, domains and MCP needs code found that the draft didn't declare. */
      undeclared: { keys: string[]; domains: string[]; mcp: string[] };
      /** What the check changed on its own, for the review's notes. */
      warnings: string[];
    }
  | { ok: false; problems: string[] };

/** Validates a submitted draft against the schema, the pipeline format and the source. Problems are for the agent to fix. */
export function checkDraft(input: unknown, summary: SourceSummary): DraftCheck {
  const parsed = Draft.safeParse(dropNulls(input));
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'draft'}: ${issue.message}`) };
  const draft: Draft = structuredClone(parsed.data);
  const problems: string[] = [];
  const warnings: string[] = [];

  const agentNames = new Set<string>();
  for (const [index, agent] of draft.agents.entries()) {
    const where = `agents.${index} (${agent.name})`;
    if (!AgentName.safeParse(agent.name).success) problems.push(`${where}: use letters, digits, - and _ for the name (up to 64).`);
    if (WINDOWS_RESERVED.test(agent.name)) problems.push(`${where}: Windows reserves the name "${agent.name}"; pick another.`);
    if (agentNames.has(agent.name.toLowerCase())) problems.push(`${where}: two agents are called "${agent.name}".`);
    agentNames.add(agent.name.toLowerCase());
    if (agent.from !== undefined) {
      const from = toPosix(agent.from);
      agent.from = from;
      if (!summary.files.includes(from)) problems.push(`${where}: "from" names ${agent.from}, which isn't in the source. Use a path from source_list.`);
      else if (!/\.(md|toml)$/i.test(from)) problems.push(`${where}: "from" must be a Markdown agent, command or skill file (or a Codex .toml agent).`);
      else if (/\.toml$/i.test(from) && !summary.agents.some((item) => item.file === from)) {
        problems.push(`${where}: ${from} isn't an agent file the importer could read; write "instructions" instead.`);
      }
    }
  }

  const known = new Set(draft.agents.map((agent) => agent.name));
  const stepIds = new Set<string>();
  for (const [index, step] of (draft.steps ?? []).entries()) {
    const id = step.id ?? step.agent;
    if (!known.has(step.agent)) problems.push(`steps.${index}: there is no agent "${step.agent}" in agents.`);
    if (stepIds.has(id.toLowerCase())) problems.push(`steps.${index}: two steps are called "${id}"; give one an id.`);
    if (WINDOWS_RESERVED.test(id)) problems.push(`steps.${index}: Windows reserves "${id}"; give the step another id.`);
    stepIds.add(id.toLowerCase());
    // A run checks each output by its exact path, so one with a placeholder (issues/<date>/x.md) would always be missing.
    const placeholders = (step.outputs ?? []).filter((output) => /[<>{}*?[\]]/.test(output));
    if (placeholders.length > 0) {
      step.outputs = (step.outputs ?? []).filter((output) => !placeholders.includes(output));
      warnings.push(`The step "${id}" doesn't list ${placeholders.join(', ')} as an output: it changes from run to run, and a run checks outputs by their exact path.`);
    }
  }
  if (draft.coordinator && !known.has(draft.coordinator)) problems.push(`coordinator: there is no agent "${draft.coordinator}".`);
  if (draft.runner === 'steps' && (draft.steps ?? []).length === 0) problems.push('runner: the steps runner needs at least one step.');

  for (const [index, action] of (draft.paidActions ?? []).entries()) {
    if (!action.step) continue;
    const step = (draft.steps ?? []).find((item) => (item.id ?? item.agent) === action.step);
    if (!step) {
      problems.push(`paidActions.${index}: there is no step "${action.step}".`);
    } else if (!step.gate) {
      // Fail safe: an action that costs money, publishes, sends or deletes always waits for the user.
      step.gate = { kind: action.kind, label: action.label, ...(action.cost ? { cost: action.cost } : {}) };
      warnings.push(`The step "${action.step}" got a ${action.kind} gate for "${action.label}".`);
    }
  }

  // A tool is a program name the run check looks for ("aws"), not a sentence: words in brackets are cut, and a tool the
  // draft calls optional or a fallback goes to the notes instead of blocking every run.
  if (draft.requirements?.tools) {
    const tools: string[] = [];
    for (const raw of draft.requirements.tools) {
      const name = raw.replace(/\(.*$/, '').trim().split(/\s+/)[0] ?? '';
      if (!name) continue;
      if (/optional|fallback|if available/i.test(raw)) warnings.push(`The tool "${raw}" is optional, so it's a note, not something a run waits for.`);
      else if (!tools.includes(name)) tools.push(name);
    }
    draft.requirements.tools = tools;
  }

  // Code-found keys and domains the draft didn't declare are added, so the pipeline loads and runs.
  const declaredKeys = new Set((draft.keys ?? []).map((key) => key.name));
  const missingKeys = summary.keys.filter((key) => !declaredKeys.has(key.name));
  if (missingKeys.length > 0) {
    draft.keys = [
      ...(draft.keys ?? []),
      ...missingKeys.map((key) => ({ name: key.name, title: key.title, required: key.required, ...(key.description ? { description: key.description.slice(0, 500) } : {}) })),
    ];
  }
  const declaredHosts = new Set((draft.domains ?? []).map((domain) => domain.host.toLowerCase()));
  const missingDomains = summary.domains.filter((domain) => !declaredHosts.has(domain.host));
  if (missingDomains.length > 0) {
    draft.domains = [...(draft.domains ?? []), ...missingDomains.map((domain) => ({ host: domain.host, ...(domain.why ? { why: domain.why } : {}) }))];
  }
  const missingNeeds = addMcpUses(draft, summary, problems);

  // Instructions use the new paths; other wording that points outside the folder is only a warning.
  const map = pathMap(summary, draft);
  const texts = [
    ...(draft.rules ? [{ where: 'rules', text: draft.rules }] : []),
    ...draft.agents.flatMap((agent, index) => (agent.instructions ? [{ where: `agents.${index} (${agent.name})`, text: agent.instructions }] : [])),
  ];
  for (const { where, text } of texts) {
    for (const hit of oldPaths(text, map)) problems.push(`${where}: ${hit.old} moves to ${hit.now} in the pipeline folder; write ${hit.now}.`);
    const outside = outsideWording(text);
    if (outside) warnings.push(`${where} points outside the pipeline folder ("${outside}"); steps run from the pipeline folder.`);
  }
  const present = new Set([
    ...summary.files.map((path) => keptTarget(summary.keep, path)).filter((path): path is string => path !== null),
    ...(summary.outside?.copied ?? []),
    ...draft.agents.map((agent) => `agents/${agent.name}.md`),
  ]);
  for (const file of draft.requirements?.files ?? []) {
    if (!present.has(toPosix(file))) warnings.push(`requirements.files: ${file} isn't in the pipeline folder; a run waits until it is there.`);
  }

  const manifest = Manifest.safeParse(toManifest(draft, summary));
  if (!manifest.success) {
    for (const issue of manifest.error.issues) {
      // A bad record key (a key or field name) carries the real reason one level down.
      const inner = issue.code === 'invalid_key' ? issue.issues[0]?.message : undefined;
      problems.push(`${manifestPath(issue.path)}: ${inner ?? issue.message}`);
    }
  }

  if (problems.length > 0) return { ok: false, problems: [...new Set(problems)] };
  return {
    ok: true,
    draft,
    undeclared: { keys: missingKeys.map((key) => key.name), domains: missingDomains.map((domain) => domain.host), mcp: missingNeeds },
    warnings,
  };
}

/** Adds the MCP servers code saw the texts use and the draft left out (and their tools to declared ones). */
function addMcpUses(draft: Draft, summary: SourceSummary, problems: string[]): string[] {
  const needs = draft.requirements?.mcp ?? [];
  const names = new Set<string>();
  for (const [index, need] of needs.entries()) {
    if (names.has(need.name)) problems.push(`requirements.mcp.${index}: two MCP needs are called "${need.name}".`);
    names.add(need.name);
    const tools = summary.mcpUses.find((use) => use.name === need.name)?.tools ?? [];
    const more = tools.filter((tool) => !(need.tools ?? []).includes(tool));
    if (more.length > 0) need.tools = [...(need.tools ?? []), ...more].slice(0, 100);
  }
  const missing = summary.mcpUses.filter((use) => !names.has(use.name));
  if (missing.length > 0) {
    draft.requirements = {
      ...draft.requirements,
      mcp: [
        ...needs,
        ...missing.map((use) => ({ name: use.name, ...(use.tools.length > 0 ? { tools: use.tools.slice(0, 100) } : {}), ...(use.required ? {} : { required: false }) })),
      ],
    };
  }
  return missing.map((use) => use.name);
}

/** The draft as `pipeline.yaml`'s value. Fields the draft leaves unset stay out of the file. */
export function toManifest(draft: Draft, summary: Pick<SourceSummary, 'version' | 'author' | 'license'>): Record<string, unknown> {
  const fields = (list: Draft['inputs']) =>
    list && list.length > 0 ? Object.fromEntries(list.map(({ id, ...field }) => [id, field])) : undefined;
  const manifest: Record<string, unknown> = {
    name: draft.name,
    description: draft.description,
    version: summary.version?.slice(0, 40) ?? undefined,
    author: summary.author?.slice(0, 200) ?? undefined,
    license: summary.license?.slice(0, 100) ?? undefined,
    minTier: draft.minTier,
    runner: draft.runner,
    coordinator: draft.coordinator,
    inputs: fields(draft.inputs),
    steps: draft.steps && draft.steps.length > 0 ? draft.steps : undefined,
    keys:
      draft.keys && draft.keys.length > 0 ? Object.fromEntries(draft.keys.map(({ name, ...key }) => [name, key])) : undefined,
    domains: draft.domains && draft.domains.length > 0 ? draft.domains.map((domain) => (domain.why ? domain : domain.host)) : undefined,
    requirements: requirementsOf(draft.requirements),
    paidActions: draft.paidActions && draft.paidActions.length > 0 ? draft.paidActions : undefined,
    setup: fields(draft.setup),
  };
  return JSON.parse(JSON.stringify(manifest)) as Record<string, unknown>;
}

/** `requirements.mcp` is a list in the draft and a record keyed by need name in `pipeline.yaml`. */
function requirementsOf(requirements: Draft['requirements']): Record<string, unknown> | undefined {
  if (!requirements) return undefined;
  const { mcp, files, ...rest } = requirements;
  return {
    ...rest,
    ...(files && files.length > 0 ? { files: files.map(toPosix) } : {}),
    ...(mcp && mcp.length > 0 ? { mcp: Object.fromEntries(mcp.map(({ name, ...need }) => [name, need])) } : {}),
  };
}

function manifestPath(path: PropertyKey[]): string {
  return path.map(String).join('.') || 'pipeline';
}

/** Agents often send `null` for "not set". */
function dropNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropNulls);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null).map(([key, item]) => [key, dropNulls(item)]));
}
