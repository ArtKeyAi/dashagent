import { GateKind, InputType, InputValue, RunnerKind, Tier } from '@dashagent/types';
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

const ManifestStep = z.strictObject({
  /** Defaults to the agent's name. Needed when one agent runs twice. */
  id: StepIdText.optional(),
  agent: AgentName,
  tier: Tier.optional(),
  gate: ManifestGate.optional(),
  outputs: z.array(RelativePath).optional(),
  locks: z.array(LockName).optional(),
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

const ManifestRequirements = z.strictObject({
  tools: z.array(z.string().min(1).max(60)).optional(),
  gpu: z.enum(['none', 'helps', 'required']).optional(),
  notes: z.string().max(1000).optional(),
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
});
export type Manifest = z.infer<typeof Manifest>;
export type ManifestStep = z.infer<typeof ManifestStep>;

/** The frontmatter of an agent file. Claude's own keys (`tools`, `color`…) are kept and ignored. */
export const AgentFrontmatter = z.looseObject({
  name: z.string().optional(),
  description: z.string().optional(),
  tier: Tier.optional(),
  /** Claude's model aliases, mapped onto tiers. */
  model: z.string().optional(),
});
export type AgentFrontmatter = z.infer<typeof AgentFrontmatter>;

const claudeModelTiers: Record<string, Tier> = { haiku: 'fast', sonnet: 'standard', opus: 'strong' };

/** The tier an agent file asks for: our `tier` key, else Claude's `model` alias, else none. */
export function frontmatterTier(frontmatter: AgentFrontmatter): Tier | null {
  if (frontmatter.tier) return frontmatter.tier;
  const model = frontmatter.model?.toLowerCase();
  return (model && claudeModelTiers[model]) || null;
}
