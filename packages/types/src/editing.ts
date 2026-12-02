import { z } from 'zod';
import { Tier } from './agents';
import { ChangedPath, SuiteChange } from './dashboards';
import { GateKind, GateSpec, InputField, McpToolOverride, SuiteId, SuiteProblem, Price, RunId, SafetyChange, ShortId } from './suites';
import type { Contract } from './rpc';

/**
 * Editing a suite without the chat (M6): workflows, agents, instructions, the rules list and raw files.
 * Every edit is a list of typed ops applied to a staged copy, checked with the loader, then written and committed as
 * one change you can undo. From the chat, the same edit ends in a review (Keep or Discard) instead of being applied.
 */

const AgentNameText = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, 'Use letters, digits, - and _ (up to 64).');
const WorkflowIdText = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and -, starting with a letter.');
/** A path inside the suite folder, with forward slashes. */
const FilePath = z.string().min(1).max(500);

/** A gate as the editor sets it. */
export const GateInput = z.object({ kind: GateKind, label: z.string().max(200).nullable().optional(), cost: Price.nullable().optional() });
export type GateInput = z.infer<typeof GateInput>;

/** An agent file's editable parts: front matter `description` and `tier`, and the body (its instructions). */
export const AgentInput = z.object({
  description: z.string().max(1000).nullable().optional(),
  tier: Tier.nullable().optional(),
  instructions: z.string().max(100_000).optional(),
});
export type AgentInput = z.infer<typeof AgentInput>;

/** A workflow's own fields (M6d: a saved task: its instructions and the subagents it may use). */
export const WorkflowInput = z.object({
  title: z.string().max(200).nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
  inputs: z.array(InputField).max(50).optional(),
  instructions: z.string().max(20_000).optional(),
  agents: z.array(AgentNameText).max(50).nullable().optional(),
  maxTurns: z.number().int().min(1).max(100).nullable().optional(),
  tier: Tier.nullable().optional(),
});
export type WorkflowInput = z.infer<typeof WorkflowInput>;

const ActionNameText = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and -, starting with a letter.');
const BundleNameText = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and - (up to 40).');
const McpServerText = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Use lowercase letters, digits, - and _.');

/**
 * M6d: an action as the editor or the chat sets it. A field left out stays as it is; null removes it. Setting `run`
 * clears `mcp`, and setting `mcp` clears `run` and `args`: an action runs one or the other.
 */
export const ActionInput = z.object({
  title: z.string().max(100).nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  /** A file of the suite folder, in any language. */
  run: FilePath.nullable().optional(),
  /** `{{inputs.<id>}}` and `{{record.<field>}}` templates. */
  args: z.array(z.string().max(2000)).max(50).nullable().optional(),
  /** One MCP tool; string values in `args` may hold templates. */
  mcp: z
    .object({ server: McpServerText, tool: z.string().min(1).max(100), args: z.record(z.string(), z.unknown()).optional() })
    .nullable()
    .optional(),
  inputs: z.array(InputField).max(50).optional(),
  /** Inline, with no run, History or undo. Never with a gate. */
  quick: z.boolean().nullable().optional(),
  gate: GateInput.nullable().optional(),
  /** Keys only this action gets, after its gate. */
  keys: z.array(z.string().min(1).max(100)).max(50).nullable().optional(),
  /** Seconds (600 when left out). */
  timeout: z.number().int().min(1).max(86_400).nullable().optional(),
});
export type ActionInput = z.infer<typeof ActionInput>;

/** M6d: one part of a bundle item, relative to the item's folder; `*` and `**` match several files. */
export const BundlePartInput = z.object({
  file: FilePath,
  title: z.string().max(100).nullable().optional(),
  optional: z.boolean().optional(),
  /** The subagent that writes it. */
  by: AgentNameText.nullable().optional(),
});
export type BundlePartInput = z.infer<typeof BundlePartInput>;

/** M6d: a bundle as the editor or the chat sets it. A field left out stays; null removes it; `parts` replaces the list. */
export const BundleInput = z.object({
  title: z.string().max(100).nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  /** One folder per item, with exactly one `{key}` segment: `posts/{slug}`. */
  path: FilePath.optional(),
  primary: FilePath.nullable().optional(),
  meta: FilePath.nullable().optional(),
  collection: z.string().max(40).nullable().optional(),
  parts: z.array(BundlePartInput).max(100).optional(),
});
export type BundleInput = z.infer<typeof BundleInput>;

/** M6d: a tool's class over the server's own hints: `read` never asks; a gate asks. Null goes back to the hints. */
export const ToolOverrideInput = z.union([z.literal('read'), z.object({ gate: GateInput })]).nullable();
export type ToolOverrideInput = z.infer<typeof ToolOverrideInput>;

/** One edit (M6d adds the SOP, actions, bundles, outputs and tool overrides). Every edit rewrites AGENTS.md's generated section. */
export const EditOp = z.discriminatedUnion('op', [
  /** AGENTS.md's prose (the SOP), everything outside its generated section, which stays where it is. */
  z.object({ op: z.literal('sop.set'), text: z.string().max(1_000_000) }),
  /** Creates the action, or changes its fields. */
  z.object({ op: z.literal('action.set'), name: ActionNameText, action: ActionInput }),
  z.object({ op: z.literal('action.remove'), name: ActionNameText }),
  /** Creates the bundle, or changes its fields. */
  z.object({ op: z.literal('bundle.set'), name: BundleNameText, bundle: BundleInput }),
  z.object({ op: z.literal('bundle.remove'), name: BundleNameText }),
  /** Replaces the output globs outside any bundle (`reports/**`). */
  z.object({ op: z.literal('outputs.set'), outputs: z.array(FilePath).max(100) }),
  /** Overrides an MCP tool's class (`mcp.<server>.tools.<tool>`). A safety change: the app confirms it. */
  z.object({ op: z.literal('tool.set'), server: McpServerText, tool: z.string().min(1).max(100), override: ToolOverrideInput }),
  /** Creates the workflow, or changes its own fields. */
  z.object({ op: z.literal('workflow.set'), id: z.string().min(1).max(40), workflow: WorkflowInput }),
  z.object({ op: z.literal('workflow.remove'), id: WorkflowIdText }),
  /** "Save task as workflow": a free workflow from a task run's title, instruction, agents, turn limit, tier and inputs. */
  z.object({ op: z.literal('workflow.fromTask'), runId: RunId, id: WorkflowIdText, title: z.string().max(200).optional() }),
  /** Creates or changes `agents/<name>.md`. */
  z.object({ op: z.literal('agent.set'), name: AgentNameText, agent: AgentInput }),
  /** Refused while a workflow uses it. */
  z.object({ op: z.literal('agent.remove'), name: AgentNameText }),
  z.object({ op: z.literal('file.write'), path: FilePath, text: z.string().max(5_000_000) }),
  z.object({ op: z.literal('file.delete'), path: FilePath }),
  z.object({ op: z.literal('file.rename'), from: FilePath, to: FilePath }),
  /** Replaces the rules list, one line each (your own edit: no model involved). */
  z.object({ op: z.literal('rules.set'), rules: z.array(z.string().min(1).max(1000)).max(500) }),
]);
export type EditOp = z.infer<typeof EditOp>;

/** A chat edit waiting for your Keep or Discard. Nothing reaches a run before Keep. */
export const PendingReview = z.object({
  id: ShortId,
  suiteId: SuiteId,
  /** `edit`: a typed edit from the chat. `job`: a free-form change job from the chat. `sweep`: files the chat agent wrote itself. */
  source: z.enum(['edit', 'job', 'sweep']),
  summary: z.string(),
  files: z.array(ChangedPath),
  at: z.number(),
  state: z.enum(['pending', 'kept', 'discarded']),
  /** The change Keep made. */
  changeId: ShortId.nullable(),
  /** Gate-related changes Keep would make; they still wait for "Safety settings changed" in the app. */
  safety: z.array(SafetyChange),
});
export type PendingReview = z.infer<typeof PendingReview>;

/** A review that changes the suite's dashboard: the frame can run its proposed version before Keep (a preview). */
export const isDashboardReview = (review: Pick<PendingReview, 'files'>): boolean => review.files.some((file) => file.path.startsWith('dashboard/'));

export const EditResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('applied'), change: SuiteChange }),
  /**
   * The edit changes safety settings (a gate, a reservation, a gated agent or script, a key domain), or the target
   * of a pre-approved schedule: send it again with `confirmSafety` to save it. Only the app can.
   */
  z.object({
    status: z.literal('needsConfirm'),
    safety: z.array(SafetyChange),
    /** Pre-approved schedules whose Skip approval will pause, by title. */
    schedules: z.array(z.string()),
  }),
  /** From the chat: waiting for Keep or Discard. */
  z.object({ status: z.literal('review'), review: PendingReview }),
  /** The result wouldn't load (or an op can't apply). Nothing was written. */
  z.object({ status: z.literal('refused'), problems: z.array(SuiteProblem) }),
]);
export type EditResult = z.infer<typeof EditResult>;

/** A file before and after a change or review. Text only; long or binary files are marked instead. */
export const FileDiff = z.object({
  path: z.string(),
  change: z.enum(['added', 'modified', 'deleted']),
  before: z.string().nullable(),
  after: z.string().nullable(),
  binary: z.boolean(),
  /** Cut at 200 KB a side. */
  truncated: z.boolean(),
});
export type FileDiff = z.infer<typeof FileDiff>;

/** A file the editor lists. */
export const EditableFile = z.object({
  path: z.string(),
  size: z.number().int().nonnegative(),
  modifiedAt: z.number(),
  /** Why it can't be edited here (generated per agent, binary, too large, a record log…), or null. */
  readOnly: z.string().nullable(),
});
export type EditableFile = z.infer<typeof EditableFile>;

/** An agent as the editor shows it. */
export const AgentDetail = z.object({
  name: z.string(),
  /** Relative to the suite folder. */
  file: z.string(),
  description: z.string().nullable(),
  tier: Tier.nullable(),
  instructions: z.string(),
  /** The workflows that use it, by id. */
  usedBy: z.array(z.string()),
});
export type AgentDetail = z.infer<typeof AgentDetail>;

/** M6d: a declared action in full, as the editor edits it. */
export const ActionSpec = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  kind: z.enum(['script', 'mcp']),
  run: z.string().nullable(),
  args: z.array(z.string()),
  mcp: z.object({ server: z.string(), tool: z.string(), args: z.record(z.string(), z.unknown()) }).nullable(),
  inputs: z.array(InputField),
  quick: z.boolean(),
  gate: GateSpec.nullable(),
  keys: z.array(z.string()),
  timeoutSeconds: z.number().int().positive(),
});
export type ActionSpec = z.infer<typeof ActionSpec>;

/** M6d: a declared bundle, as the editor edits it. */
export const BundleSpecInfo = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  path: z.string(),
  /** The `{key}` segment's name. */
  key: z.string(),
  primary: z.string().nullable(),
  meta: z.string().nullable(),
  collection: z.string().nullable(),
  parts: z.array(z.object({ file: z.string(), title: z.string(), optional: z.boolean(), by: z.string().nullable() })),
});
export type BundleSpecInfo = z.infer<typeof BundleSpecInfo>;

/** M6d: an MCP server the suite uses, with the tool overrides `suite.yaml` sets for it. */
export const McpServerSpec = z.object({
  name: z.string(),
  title: z.string().nullable(),
  /** Declared under `mcp:` in `suite.yaml`. */
  declared: z.boolean(),
  /** In the suite's own `.mcp.json`. */
  inSuite: z.boolean(),
  tools: z.record(z.string(), McpToolOverride),
});
export type McpServerSpec = z.infer<typeof McpServerSpec>;

/** M6d: what the editor's SOP, Actions, Bundles and Capabilities sections edit, read from the loaded suite. */
export const SuiteDefinition = z.object({
  /** AGENTS.md without its generated section; null when the folder has no AGENTS.md. */
  sop: z.string().nullable(),
  /** The generated section's lines as AGENTS.md holds them now (markers left out); null when it has none. */
  generated: z.string().nullable(),
  actions: z.array(ActionSpec),
  bundles: z.array(BundleSpecInfo),
  outputs: z.array(z.string()),
  mcp: z.array(McpServerSpec),
});
export type SuiteDefinition = z.infer<typeof SuiteDefinition>;

const suite = z.object({ suiteId: SuiteId });

export const editingApi = {
  /** Applies typed edits as one change (or, from the chat, a review). */
  'suites.edit': {
    params: z.object({
      suiteId: SuiteId,
      ops: z.array(EditOp).min(1).max(50),
      /** The app's save confirm for a safety change: saving also re-pins the safety settings. Never from the chat. */
      confirmSafety: z.boolean().optional(),
      /** One line for History; the app writes one when left out. */
      summary: z.string().max(500).optional(),
    }),
    result: EditResult,
  },
  /** The folder's files for the editor, with why some are read only. */
  'suites.files': { params: suite, result: z.array(EditableFile) },
  'suites.readFile': {
    params: suite.extend({ path: FilePath }),
    result: z.object({ path: z.string(), text: z.string(), size: z.number().int().nonnegative(), readOnly: z.string().nullable() }),
  },
  'suites.agent': { params: suite.extend({ name: AgentNameText }), result: AgentDetail },
  /** M6d: the SOP's prose, the actions, bundles and outputs in full, and the MCP servers with their tool overrides. */
  'suites.definition': { params: suite, result: SuiteDefinition },
  /** A change's files before and after. */
  'suites.changeDiff': { params: suite.extend({ changeId: ShortId }), result: z.array(FileDiff) },
  /** Chat edits waiting for you, then the latest decided, newest first. */
  'suites.reviews': { params: suite, result: z.array(PendingReview) },
  'suites.reviewDiff': { params: z.object({ reviewId: ShortId }), result: z.array(FileDiff) },
  /** Keep applies the review as one change; Discard drops it. The app's own click, or the chat behind a confirm card. */
  'suites.review': { params: z.object({ reviewId: ShortId, keep: z.boolean() }), result: PendingReview },
} satisfies Contract;
export type EditingApi = typeof editingApi;

/** A suite's changes or reviews changed: read them again. */
export const HistoryChanged = z.object({ suiteId: SuiteId });
export type HistoryChanged = z.infer<typeof HistoryChanged>;
