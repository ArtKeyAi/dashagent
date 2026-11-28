import { GateKind, InputType, InputValue, Role, RunnerKind, Tier } from '@dashagent/types';
import { z } from 'zod';

/**
 * The files a pipeline folder holds, as they are on disk (M3 "The pipeline format"):
 * an optional `pipeline.yaml`, and step agents in the Claude subagent format (`agents/<name>.md`).
 * Unknown keys in `pipeline.yaml` are errors, so typos show up; agent files keep unknown keys (they're Claude's).
 */

/** An agent file's name: `agents/<name>.md`. */
export const AgentName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, 'Use letters, digits, - and _ (up to 64).');
const StepIdText = AgentName;
const InputId = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/, 'Start with a letter; then letters, digits and _.');
const LockName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/, 'Use lowercase letters, digits and -.');

/** A path inside the pipeline folder, written with forward slashes. */
export const RelativePath = z
  .string()
  .min(1)
  .refine((path) => !/^([A-Za-z]:|[\\/])/.test(path), 'Use a path inside the pipeline folder, not an absolute one.')
  .refine((path) => !path.split(/[\\/]/).includes('..'), 'The path must stay inside the pipeline folder.');

const ManifestInput = z
  .strictObject({
    type: InputType,
    title: z.string().min(1).max(100).optional(),
    description: z.string().max(500).optional(),
    default: InputValue.optional(),
    required: z.boolean().optional(),
    options: z.array(z.string().min(1)).min(1).optional(),
  })
  .superRefine((input, context) => {
    if (input.type === 'choice' && !input.options) {
      context.addIssue({ code: 'custom', path: ['options'], message: 'A choice needs its options.' });
    }
    if (input.type !== 'choice' && input.options) {
      context.addIssue({ code: 'custom', path: ['options'], message: 'Only a choice has options.' });
    }
    if (input.default === undefined) return;
    const expected = input.type === 'number' ? 'number' : input.type === 'toggle' ? 'boolean' : 'string';
    if (typeof input.default !== expected) {
      context.addIssue({ code: 'custom', path: ['default'], message: `The default must be a ${expected}.` });
    } else if (input.type === 'choice' && !input.options?.includes(input.default as string)) {
      context.addIssue({ code: 'custom', path: ['default'], message: 'The default must be one of the options.' });
    }
  });

const ManifestPrice = z.strictObject({
  amount: z.number().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code, such as USD.'),
  per: z.string().min(1).max(60).optional(),
});

const ManifestGate = z.strictObject({
  kind: GateKind,
  label: z.string().min(1).max(200).optional(),
  cost: ManifestPrice.optional(),
});

/** M6b: a model the pipeline would like (`model:`): a hint, used when the routed agent offers it. */
export const ModelHint = z.string().min(1).max(200);

/** A script's name in `scripts:` (M5b). */
export const ScriptName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and -, starting with a letter.');

const ManifestStep = z
  .strictObject({
    /** Defaults to the agent's (or script's) name. Needed when one runs twice. */
    id: StepIdText.optional(),
    agent: AgentName.optional(),
    /** M5b: a script step, by its name in `scripts:` or its path under `scripts/` or `bin/`. */
    script: z.string().min(1).max(500).optional(),
    /** A script step's arguments. `{{inputs.<id>}}` is replaced by the run's input. */
    args: z.array(z.string().max(2000)).max(50).optional(),
    tier: Tier.optional(),
    gate: ManifestGate.optional(),
    outputs: z.array(RelativePath).optional(),
    locks: z.array(LockName).optional(),
    /** M6: `false` turns the step off. Runs skip it; its gate still counts. */
    enabled: z.boolean().optional(),
    /** M6b: the kind of work (code, writing, extraction, summary, general), for model choosing. */
    role: Role.optional(),
    /** M6b: a model hint. */
    model: ModelHint.optional(),
  })
  .superRefine((step, context) => {
    if (!step.agent === !step.script) {
      context.addIssue({ code: 'custom', path: [], message: 'A step runs either an agent or a script.' });
    }
    if (step.agent && step.args) context.addIssue({ code: 'custom', path: ['args'], message: 'Only a script step takes args.' });
    if (step.script && step.tier) context.addIssue({ code: 'custom', path: ['tier'], message: 'A script step has no tier.' });
    if (step.script && step.model) context.addIssue({ code: 'custom', path: ['model'], message: 'A script step has no model.' });
    if (step.script && step.role) context.addIssue({ code: 'custom', path: ['role'], message: 'A script step has no role.' });
  });

/** Variables the system and the app set themselves. A key can't take their name. */
const SYSTEM_ENV = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'SYSTEMROOT', 'WINDIR', 'COMSPEC',
  'TEMP', 'TMP', 'TMPDIR', 'SHELL', 'PWD', 'USER', 'USERNAME', 'LANG', 'NODE_OPTIONS', 'NODE_PATH',
]);

/**
 * Variables an agent CLI reads for its own sign-in, provider or behaviour. A key with such a name still reaches the
 * pipeline's MCP servers, but never the agent's process, where it would change how the agent signs in.
 */
export function agentControlled(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    /^(ANTHROPIC|CLAUDE|CLAUDECODE|CODEX|OPENCODE|GEMINI|AGY|DASHAGENT|OPENAI|OPENROUTER|ZHIPU|GOOGLE_GENAI|GOOGLE_CLOUD)(_|$)/.test(upper) ||
    upper === 'GOOGLE_API_KEY' ||
    upper.startsWith('XDG_')
  );
}

/** An environment variable name, as steps receive the key. */
export const EnvName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/, 'Use letters, digits and _, not starting with a digit.')
  .refine((name) => !SYSTEM_ENV.has(name.toUpperCase()), 'The system uses this name; give the key another one.');

const ManifestKey = z.strictObject({
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  required: z.boolean().optional(),
  /** `false` for a value that isn't secret (an address): it isn't masked in what runs and dashboards show. Secret by default. */
  secret: z.boolean().optional(),
});

const Host = z
  .string()
  .min(1)
  .max(253)
  .regex(/^(\*\.)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*(:\d{1,5})?$/, 'Use a host name, such as api.example.com.');

const ManifestDomain = z.union([Host, z.strictObject({ host: Host, why: z.string().max(300).optional() })]);

const ManifestPaidAction = z.strictObject({
  label: z.string().min(1).max(200),
  kind: GateKind.exclude(['approval']).optional(),
  cost: ManifestPrice.optional(),
  /** The step that does it. */
  step: StepIdText.optional(),
});

/** An MCP server name, as agents see it (the shared servers' rule). `dashagent` is the app's own. */
export const McpNeedName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Use lowercase letters, digits, - and _, starting with a letter or digit.')
  .refine((name) => name !== 'dashagent', `The name "dashagent" is reserved for the app's own tools.`);

/** An MCP server the steps use: met by the pipeline's own `.mcp.json` server of this name, or a shared server linked in setup. */
const ManifestMcpNeed = z.strictObject({
  title: z.string().min(1).max(100).optional(),
  why: z.string().max(300).optional(),
  /** Tool names the steps call, without the `mcp__<name>__` prefix. */
  tools: z.array(z.string().min(1).max(100)).max(100).optional(),
  /** True by default. An optional need only warns when it's missing. */
  required: z.boolean().optional(),
});

const ManifestRequirements = z.strictObject({
  tools: z.array(z.string().min(1).max(60)).optional(),
  gpu: z.enum(['none', 'helps', 'required']).optional(),
  notes: z.string().max(1000).optional(),
  /** Files the steps read that must exist in the pipeline folder before a run. */
  files: z.array(RelativePath).max(200).optional(),
  /** MCP servers the steps use. */
  mcp: z.record(McpNeedName, ManifestMcpNeed).optional(),
});

/** A subagent's policy wherever it runs (M5b `agents:`). */
const ManifestAgentPolicy = z.strictObject({
  gate: ManifestGate.optional(),
  tier: Tier.optional(),
  locks: z.array(LockName).optional(),
  /** Keys only this subagent's sessions get, after its gate. */
  keys: z.array(EnvName).optional(),
  /** MCP servers (from `.mcp.json`, or MCP needs under `requirements.mcp`) only this subagent's sessions get, after its gate. */
  mcp: z.array(z.string().min(1).max(100)).optional(),
  /** M6b: the kind of work and a model hint, wherever the subagent runs. */
  role: Role.optional(),
  model: ModelHint.optional(),
});

/** A named script (M5b `scripts:`). */
const ManifestScript = z.strictObject({
  /** A file under `scripts/` or `bin/`. */
  run: RelativePath,
  title: z.string().min(1).max(100).optional(),
  args: z.array(z.string().max(2000)).max(50).optional(),
  gate: ManifestGate.optional(),
  /** Keys only this script gets, after its gate. */
  keys: z.array(EnvName).optional(),
  /** Seconds; 600 by default. */
  timeout: z.number().int().min(1).max(86_400).optional(),
});

/** M6: the reserved collection that holds the outcomes you record on runs (one row per run). */
export const OUTCOMES_COLLECTION = 'outcomes';

/** A record collection (M5b `collections:`). */
export const CollectionNameText = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and -, starting with a letter.');
const ManifestCollection = z.strictObject({
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  /** The field whose value names a row. Without it, the app makes ids. */
  key: InputId.optional(),
  fields: z.record(InputId, ManifestInput).refine((fields) => Object.keys(fields).length > 0, 'A collection needs at least one field.'),
});

/** A named workflow (M5b): fixed `steps`, or free `instructions` with the `agents` it may use. */
export const WorkflowId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and -, starting with a letter.');
const ManifestWorkflow = z
  .strictObject({
    title: z.string().min(1).max(100).optional(),
    description: z.string().max(500).optional(),
    inputs: z.record(InputId, ManifestInput).optional(),
    steps: z.array(ManifestStep).min(1).optional(),
    instructions: z.string().min(1).max(20_000).optional(),
    agents: z.array(AgentName).min(1).optional(),
    tier: Tier.optional(),
    /** M6b: a free workflow's orchestrator model hint. */
    model: ModelHint.optional(),
    maxTurns: z.number().int().min(1).max(100).optional(),
    outputs: z.array(RelativePath).optional(),
  })
  .superRefine((workflow, context) => {
    if (!workflow.steps === !workflow.instructions) {
      context.addIssue({ code: 'custom', path: [], message: 'A workflow has either steps or instructions (a free workflow).' });
    }
    if (workflow.steps && (workflow.agents || workflow.maxTurns || workflow.tier || workflow.model)) {
      context.addIssue({ code: 'custom', path: [], message: 'agents, tier, model and maxTurns belong to a free workflow (with instructions).' });
    }
  });

export const Manifest = z.strictObject({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  version: z.string().max(40).optional(),
  author: z.string().max(200).optional(),
  license: z.string().max(100).optional(),
  /** The lowest tier the pipeline was checked on. */
  minTier: Tier.optional(),
  runner: RunnerKind.optional(),
  /** Coordinator mode: the coordinating agent (`agents/<name>.md`). Without it, `AGENTS.md` coordinates. */
  coordinator: AgentName.optional(),
  inputs: z.record(InputId, ManifestInput).optional(),
  steps: z.array(ManifestStep).optional(),
  /** Keys steps get as environment variables (M4). */
  keys: z.record(EnvName, ManifestKey).optional(),
  /** Declared network access. */
  domains: z.array(ManifestDomain).optional(),
  requirements: ManifestRequirements.optional(),
  /** Every action that costs money, publishes, sends or deletes. */
  paidActions: z.array(ManifestPaidAction).optional(),
  /** Onboarding fields: asked once, shown to every step under "Setup". */
  setup: z.record(InputId, ManifestInput).optional(),
  /** Taste settings the dashboard edits (M5). Their values live in `preferences.md`. */
  parameters: z.record(InputId, ManifestInput).optional(),
  /** M5b: named workflows over the pipeline's subagents and scripts. The top-level steps are the workflow `default`. */
  workflows: z.record(WorkflowId, ManifestWorkflow).optional(),
  /** M5b: each subagent's gate, tier, locks and reservations, wherever it runs. */
  agents: z.record(AgentName, ManifestAgentPolicy).optional(),
  /** M5b: named scripts, with their gates and reservations. */
  scripts: z.record(ScriptName, ManifestScript).optional(),
  /** M5b: record collections shared by steps, scripts and dashboards. */
  collections: z.record(CollectionNameText, ManifestCollection).optional(),
  /** M6: the outcome fields you record on a run (a reply, a signature), with the field types of `inputs:`. */
  outcomes: z.record(InputId, ManifestInput).optional(),
});
export type Manifest = z.infer<typeof Manifest>;
export type ManifestStep = z.infer<typeof ManifestStep>;
export type ManifestWorkflow = z.infer<typeof ManifestWorkflow>;

/** The frontmatter of an agent file. Claude's own keys (`tools`, `color`…) are kept and ignored. */
export const AgentFrontmatter = z.looseObject({
  name: z.string().optional(),
  description: z.string().optional(),
  tier: Tier.optional(),
  /** Claude's model aliases, mapped onto tiers. M6b: any value is also the agent's model hint. */
  model: z.string().optional(),
  /** M6b: the kind of work this agent does. */
  role: Role.optional(),
});
export type AgentFrontmatter = z.infer<typeof AgentFrontmatter>;

const claudeModelTiers: Record<string, Tier> = { haiku: 'fast', sonnet: 'standard', opus: 'strong' };

/** The tier an agent file asks for: our `tier` key, else Claude's `model` alias, else none. */
export function frontmatterTier(frontmatter: AgentFrontmatter): Tier | null {
  if (frontmatter.tier) return frontmatter.tier;
  const model = frontmatter.model?.toLowerCase();
  return (model && claudeModelTiers[model]) || null;
}
