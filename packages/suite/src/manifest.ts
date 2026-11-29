import { GateKind, InputType, InputValue, Role, Tier } from '@dashagent/types';
import { z } from 'zod';

/**
 * The files a suite folder holds, as they are on disk (M6d `suite.yaml` v2): an optional `suite.yaml`, `AGENTS.md`
 * (the SOP), and subagents in the Claude subagent format (`agents/<name>.md`).
 * Unknown keys in `suite.yaml` are errors, so typos show up; agent files keep unknown keys (they're Claude's).
 */

/** An agent file's name: `agents/<name>.md`. */
export const AgentName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, 'Use letters, digits, - and _ (up to 64).');
const InputId = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/, 'Start with a letter; then letters, digits and _.');
const LockName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/, 'Use lowercase letters, digits and -.');

/** A path inside the suite folder, written with forward slashes. */
export const RelativePath = z
  .string()
  .min(1)
  .refine((path) => !/^([A-Za-z]:|[\\/])/.test(path), 'Use a path inside the suite folder, not an absolute one.')
  .refine((path) => !path.split(/[\\/]/).includes('..'), 'The path must stay inside the suite folder.');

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

/** M6b: a model the suite would like (`model:`): a hint, used when the routed agent offers it. */
export const ModelHint = z.string().min(1).max(200);

/** Variables the system and the app set themselves. A key can't take their name. */
const SYSTEM_ENV = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'SYSTEMROOT', 'WINDIR', 'COMSPEC',
  'TEMP', 'TMP', 'TMPDIR', 'SHELL', 'PWD', 'USER', 'USERNAME', 'LANG', 'NODE_OPTIONS', 'NODE_PATH',
]);

/**
 * Variables an agent CLI reads for its own sign-in, provider or behaviour. A key with such a name still reaches the
 * suite's MCP servers, but never the agent's process, where it would change how the agent signs in.
 */
export function agentControlled(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    /^(ANTHROPIC|CLAUDE|CLAUDECODE|CODEX|OPENCODE|GEMINI|AGY|DASHAGENT|OPENAI|OPENROUTER|ZHIPU|GOOGLE_GENAI|GOOGLE_CLOUD)(_|$)/.test(upper) ||
    upper === 'GOOGLE_API_KEY' ||
    upper.startsWith('XDG_')
  );
}

/** An environment variable name, as agents and actions receive the key. */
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

/** An MCP server name, as agents see it (the shared servers' rule). `dashagent` is the app's own. */
export const McpNeedName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Use lowercase letters, digits, - and _, starting with a letter or digit.')
  .refine((name) => name !== 'dashagent', `The name "dashagent" is reserved for the app's own tools.`);

/**
 * An MCP server the suite uses (M6d `mcp:`): met by its own `.mcp.json` server of this name, or a shared server linked
 * in setup. `tools` overrides the server's own hints for a tool: `read` is never gated; otherwise its gate.
 */
const ManifestMcpNeed = z.strictObject({
  title: z.string().min(1).max(100).optional(),
  why: z.string().max(300).optional(),
  /** True by default. An optional need only warns when it's missing. */
  required: z.boolean().optional(),
  tools: z.record(z.string().min(1).max(100), z.union([z.literal('read'), z.strictObject({ gate: ManifestGate })])).optional(),
});

const ManifestRequirements = z.strictObject({
  tools: z.array(z.string().min(1).max(60)).optional(),
  gpu: z.enum(['none', 'helps', 'required']).optional(),
  notes: z.string().max(1000).optional(),
  /** Files the agents read that must exist in the suite folder before a run. */
  files: z.array(RelativePath).max(200).optional(),
});

/** A subagent's policy wherever it runs (M5b `agents:`). */
const ManifestAgentPolicy = z.strictObject({
  gate: ManifestGate.optional(),
  tier: Tier.optional(),
  locks: z.array(LockName).optional(),
  /** Keys only this subagent's sessions get, after its gate. */
  keys: z.array(EnvName).optional(),
  /** MCP servers (from `.mcp.json`, or `mcp:` needs) only this subagent's sessions get, after its gate. */
  mcp: z.array(z.string().min(1).max(100)).optional(),
  /** M6b: the kind of work and a model hint, wherever the subagent runs. */
  role: Role.optional(),
  model: ModelHint.optional(),
});

/** An action's name (M6d `actions:`): its bridge tool is `action_<name>`. */
export const ActionName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and -, starting with a letter.');

export const QUICK_GATED = "A quick action can't be gated.";

/** M6d: a typed action: a file from the suite folder (`run`), or one MCP tool (`mcp`). */
const ManifestAction = z
  .strictObject({
    title: z.string().min(1).max(100).optional(),
    description: z.string().max(500).optional(),
    /** Any file in the suite folder, in any language. */
    run: RelativePath.optional(),
    /** `{{inputs.<id>}}` and `{{record.<field>}}` templates. */
    args: z.array(z.string().max(2000)).max(50).optional(),
    /** String values may hold templates. */
    mcp: z.strictObject({ server: McpNeedName, tool: z.string().min(1).max(100), args: z.record(z.string(), z.unknown()).optional() }).optional(),
    inputs: z.record(InputId, ManifestInput).optional(),
    /** Inline: no checkpoint, no History, no trace. Never on a gated action. */
    quick: z.boolean().optional(),
    gate: ManifestGate.optional(),
    /** A gated action's keys are reserved to it. */
    keys: z.array(EnvName).optional(),
    /** Seconds; 600 by default. */
    timeout: z.number().int().min(1).max(86_400).optional(),
  })
  .superRefine((action, context) => {
    if (!action.run === !action.mcp) context.addIssue({ code: 'custom', path: [], message: 'An action runs either a file (run) or an MCP tool (mcp).' });
    if (action.quick && action.gate) context.addIssue({ code: 'custom', path: ['quick'], message: QUICK_GATED });
    if (action.args && !action.run) context.addIssue({ code: 'custom', path: ['args'], message: 'Only an action that runs a file takes args; give an MCP action mcp.args.' });
  });

/** M6d: a bundle's name. */
export const BundleName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and - (up to 40).');

/** The `{key}` segment of a bundle's path. */
export const BUNDLE_KEY = /^\{([A-Za-z][A-Za-z0-9_]{0,39})\}$/;
export const BUNDLE_PATTERN_PROBLEM = 'Use a folder pattern with exactly one {key} segment, such as posts/{slug}.';

/** A bundle's folder pattern: a path inside the suite folder with exactly one `{key}` segment, such as `posts/{slug}`. */
export const BundlePattern = RelativePath.refine((path) => {
  const parts = path.split(/[\\/]/);
  return parts.filter((part) => BUNDLE_KEY.test(part)).length === 1 && parts.every((part) => BUNDLE_KEY.test(part) || !/[{}*]/.test(part));
}, BUNDLE_PATTERN_PROBLEM);

/** A path that may hold `*` and `**`, inside the suite folder (or a bundle item's folder). */
const GlobPath = RelativePath;

const ManifestBundle = z.strictObject({
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  path: BundlePattern,
  /** Shown first; relative to the item folder. */
  primary: RelativePath.optional(),
  /** The sidecar merged over the primary's frontmatter, relative to the item folder; `meta.json` when present. */
  meta: RelativePath.optional(),
  /** A declared collection whose key matches `{key}`: the row with the same key. */
  collection: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use a collection name.').optional(),
  /** In order: hints for completeness and resume, never a step list. */
  parts: z
    .array(
      z.union([
        GlobPath,
        z.strictObject({ file: GlobPath, title: z.string().max(100).optional(), optional: z.boolean().optional(), by: AgentName.optional() }),
      ]),
    )
    .max(100)
    .optional(),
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

/** M6d: a saved task. The default run is the SOP itself (`AGENTS.md`), with no entry here. */
export const WorkflowId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and -, starting with a letter.');
const ManifestWorkflow = z.strictObject({
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  inputs: z.record(InputId, ManifestInput).optional(),
  instructions: z.string().min(1).max(20_000),
  /** The subagents it may use; every subagent when left out. */
  agents: z.array(AgentName).optional(),
  tier: Tier.optional(),
  /** M6b: the orchestrator's model hint. */
  model: ModelHint.optional(),
  maxTurns: z.number().int().min(1).max(100).optional(),
});

export const Manifest = z.strictObject({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  version: z.string().max(40).optional(),
  author: z.string().max(200).optional(),
  license: z.string().max(100).optional(),
  /** The lowest tier the suite was checked on. */
  minTier: Tier.optional(),
  /** The default run's inputs (the SOP's). */
  inputs: z.record(InputId, ManifestInput).optional(),
  /** Keys the agents and actions get as environment variables (M4). */
  keys: z.record(EnvName, ManifestKey).optional(),
  /** Declared network access. */
  domains: z.array(ManifestDomain).optional(),
  requirements: ManifestRequirements.optional(),
  /** Onboarding fields: asked once, shown to every agent under "Setup". */
  setup: z.record(InputId, ManifestInput).optional(),
  /** Taste settings the dashboard edits (M5). Their values live in `preferences.md`. */
  parameters: z.record(InputId, ManifestInput).optional(),
  /** M6d: saved tasks over the suite's subagents. */
  workflows: z.record(WorkflowId, ManifestWorkflow).optional(),
  /** M5b: each subagent's gate, tier, locks and reservations, wherever it runs. */
  agents: z.record(AgentName, ManifestAgentPolicy).optional(),
  /** M6d: typed actions, a file or one MCP tool, with their gates and reservations. */
  actions: z.record(ActionName, ManifestAction).optional(),
  /** M5b: record collections shared by agents, actions and dashboards. */
  collections: z.record(CollectionNameText, ManifestCollection).optional(),
  /** M6: the outcome fields you record on a run (a reply, a signature), with the field types of `inputs:`. */
  outcomes: z.record(InputId, ManifestInput).optional(),
  /** M6d: the MCP servers the suite uses, with per-tool overrides. */
  mcp: z.record(McpNeedName, ManifestMcpNeed).optional(),
  /** M6d: folder bundles, one folder per item. */
  bundles: z.record(BundleName, ManifestBundle).optional(),
  /** M6d: output files outside any bundle, such as `reports/**`. */
  outputs: z.array(GlobPath).max(100).optional(),
});
export type Manifest = z.infer<typeof Manifest>;
export type ManifestWorkflow = z.infer<typeof ManifestWorkflow>;
export type ManifestAction = z.infer<typeof ManifestAction>;
export type ManifestBundle = z.infer<typeof ManifestBundle>;
export type ManifestGate = z.infer<typeof ManifestGate>;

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
