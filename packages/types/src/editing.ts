import { z } from 'zod';
import { Tier } from './agents';
import { ChangedPath, PipelineChange } from './dashboards';
import { GateKind, InputField, PipelineId, PipelineProblem, Price, RunId, SafetyChange, ShortId } from './pipelines';
import type { Contract } from './rpc';

/**
 * Editing a pipeline without the chat (M6): workflows and steps, agents, instructions, the rules list and raw files.
 * Every edit is a list of typed ops applied to a staged copy, checked with the loader, then written and committed as
 * one change you can undo. From the chat, the same edit ends in a review (Keep or Discard) instead of being applied.
 */

const AgentNameText = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, 'Use letters, digits, - and _ (up to 64).');
const WorkflowIdText = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and -, starting with a letter.');
/** A path inside the pipeline folder, with forward slashes. */
const FilePath = z.string().min(1).max(500);

/** A gate as the editor sets it. */
export const GateInput = z.object({ kind: GateKind, label: z.string().max(200).nullable().optional(), cost: Price.nullable().optional() });
export type GateInput = z.infer<typeof GateInput>;

/** A step to add: an existing agent, a script (by name in `scripts:` or a path under `scripts/` or `bin/`), or a new agent. */
export const StepInput = z.object({
  agent: AgentNameText.optional(),
  script: z.string().min(1).max(500).optional(),
  args: z.array(z.string().max(2000)).max(50).optional(),
  tier: Tier.optional(),
  gate: GateInput.optional(),
  outputs: z.array(FilePath).max(50).optional(),
});
export type StepInput = z.infer<typeof StepInput>;

/** An agent file's editable parts: front matter `description` and `tier`, and the body (its instructions). */
export const AgentInput = z.object({
  description: z.string().max(1000).nullable().optional(),
  tier: Tier.nullable().optional(),
  instructions: z.string().max(100_000).optional(),
});
export type AgentInput = z.infer<typeof AgentInput>;

/** A workflow's own fields. `kind` only matters when it's new; a free workflow has instructions instead of steps. */
export const WorkflowInput = z.object({
  kind: z.enum(['steps', 'free']).optional(),
  title: z.string().max(200).nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
  inputs: z.array(InputField).max(50).optional(),
  instructions: z.string().max(20_000).optional(),
  agents: z.array(AgentNameText).max(50).nullable().optional(),
  maxTurns: z.number().int().min(1).max(100).nullable().optional(),
  tier: Tier.nullable().optional(),
});
export type WorkflowInput = z.infer<typeof WorkflowInput>;

/**
 * One edit. Step indexes count every step of the workflow, turned off ones included. The workflow `default` is the
 * top-level `steps:` and `inputs:`.
 */
export const EditOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('step.move'), workflow: z.string().min(1).max(40), from: z.number().int().min(0), to: z.number().int().min(0) }),
  z.object({ op: z.literal('step.toggle'), workflow: z.string().min(1).max(40), index: z.number().int().min(0), enabled: z.boolean() }),
  z.object({
    op: z.literal('step.add'),
    workflow: z.string().min(1).max(40),
    /** Where it goes; the end when left out. */
    index: z.number().int().min(0).optional(),
    step: StepInput,
    /** Makes `agents/<step.agent>.md` first, for a step with a new agent. */
    newAgent: AgentInput.optional(),
  }),
  z.object({ op: z.literal('step.remove'), workflow: z.string().min(1).max(40), index: z.number().int().min(0) }),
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
  pipelineId: PipelineId,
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

export const EditResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('applied'), change: PipelineChange }),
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
  z.object({ status: z.literal('refused'), problems: z.array(PipelineProblem) }),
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
  /** Relative to the pipeline folder. */
  file: z.string(),
  description: z.string().nullable(),
  tier: Tier.nullable(),
  instructions: z.string(),
  /** The workflows that use it, by id. */
  usedBy: z.array(z.string()),
});
export type AgentDetail = z.infer<typeof AgentDetail>;

const pipeline = z.object({ pipelineId: PipelineId });

export const editingApi = {
  /** Applies typed edits as one change (or, from the chat, a review). */
  'pipelines.edit': {
    params: z.object({
      pipelineId: PipelineId,
      ops: z.array(EditOp).min(1).max(50),
      /** The app's save confirm for a safety change: saving also re-pins the safety settings. Never from the chat. */
      confirmSafety: z.boolean().optional(),
      /** One line for History; the app writes one when left out. */
      summary: z.string().max(500).optional(),
    }),
    result: EditResult,
  },
  /** The folder's files for the editor, with why some are read only. */
  'pipelines.files': { params: pipeline, result: z.array(EditableFile) },
  'pipelines.readFile': {
    params: pipeline.extend({ path: FilePath }),
    result: z.object({ path: z.string(), text: z.string(), size: z.number().int().nonnegative(), readOnly: z.string().nullable() }),
  },
  'pipelines.agent': { params: pipeline.extend({ name: AgentNameText }), result: AgentDetail },
  /** A change's files before and after. */
  'pipelines.changeDiff': { params: pipeline.extend({ changeId: ShortId }), result: z.array(FileDiff) },
  /** Chat edits waiting for you, then the latest decided, newest first. */
  'pipelines.reviews': { params: pipeline, result: z.array(PendingReview) },
  'pipelines.reviewDiff': { params: z.object({ reviewId: ShortId }), result: z.array(FileDiff) },
  /** Keep applies the review as one change; Discard drops it. The app's own click, or the chat behind a confirm card. */
  'pipelines.review': { params: z.object({ reviewId: ShortId, keep: z.boolean() }), result: PendingReview },
} satisfies Contract;
export type EditingApi = typeof editingApi;

/** A pipeline's changes or reviews changed: read them again. */
export const HistoryChanged = z.object({ pipelineId: PipelineId });
export type HistoryChanged = z.infer<typeof HistoryChanged>;
