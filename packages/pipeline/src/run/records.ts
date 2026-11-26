import {
  AgentId,
  Feedback,
  GatedAction,
  GateDecider,
  GateSpec,
  InputValues,
  PermissionMode,
  PipelineId,
  RunId,
  RunKind,
  RunnerKind,
  RecordLink,
  RunStatus,
  StartedBy,
  Tier,
  Usage,
} from '@dashagent/types';
import { z } from 'zod';

/**
 * What the runner keeps on disk, in app data, outside the pipeline folder:
 * `<data>/runs/<pipelineId>/<runId>/run.json` and one `steps/<stepId>.json` per finished step.
 * Read back through these schemas, so a damaged file is reported, not trusted.
 */

/** One finished step. Written atomically by the runner when the step's turn ends; its absence means "not done". */
export const StepResult = z.object({
  version: z.literal(1),
  stepId: z.string(),
  agent: z.string(),
  ok: z.boolean(),
  /** The agent's one-line result. */
  summary: z.string().nullable(),
  error: z.string().nullable(),
  /** Declared outputs that exist after the step. */
  outputs: z.array(z.string()),
  usage: Usage,
  agentId: AgentId,
  model: z.string().nullable(),
  /** See `stepVersion`: estimates only trust runs of the same version. */
  stepVersion: z.string(),
  startedAt: z.number(),
  endedAt: z.number(),
});
export type StepResult = z.infer<typeof StepResult>;

export const GateRecord = z.object({
  stepId: z.string(),
  spec: GateSpec,
  state: z.enum(['pending', 'approved', 'rejected']),
  comment: z.string().nullable(),
  decidedAt: z.number().nullable(),
  /** M5: set when a dashboard decided it. Missing in older records. */
  byDashboard: z.boolean().optional(),
  /** M5b: who decided it (`preapproved`: the user skipped approval for the run). Missing in older records. */
  decidedBy: z.union([GateDecider, StartedBy]).nullable().optional(),
});
export type GateRecord = z.infer<typeof GateRecord>;

/**
 * A task. M5: its one step, `task`, runs this prompt with the pipeline's context. M5b: with `agents`, an orchestrator
 * runs it with those subagents (the run's steps are their turns), within `maxTurns`.
 */
export const TaskSpec = z.object({
  title: z.string(),
  prompt: z.string(),
  tier: Tier,
  agents: z.array(z.string()).nullable().optional(),
  maxTurns: z.number().int().positive().nullable().optional(),
});
export type TaskSpec = z.infer<typeof TaskSpec>;

/** A script run (M5): its one step, `script`, runs this file with no agent. */
export const ScriptSpec = z.object({ path: z.string(), args: z.array(z.string()) });
export type ScriptSpec = z.infer<typeof ScriptSpec>;

/** The step id of a one-step run, by kind. */
export const ONE_STEP_ID = { task: 'task', script: 'script' } as const;

export const RunRecord = z.object({
  version: z.literal(1),
  id: RunId,
  pipelineId: PipelineId,
  /** A run of the pipeline's steps, a one-off agent task or a script (M5). Records from before M5 are pipeline runs. */
  kind: RunKind.default('pipeline'),
  /** Set for a task run. */
  task: TaskSpec.optional(),
  /** Set for a script run. */
  script: ScriptSpec.optional(),
  number: z.number().int().positive(),
  status: RunStatus,
  runner: RunnerKind,
  agentId: AgentId,
  mode: PermissionMode,
  alwaysAsk: z.boolean(),
  inputs: InputValues,
  startedAt: z.number(),
  endedAt: z.number().nullable(),
  /**
   * The steps in order. Steps mode: the pipeline's steps, refreshed on resume. Coordinator mode: the steps the
   * coordinator has run so far, in call order.
   */
  plan: z.array(z.object({ id: z.string(), agent: z.string() })),
  gates: z.array(GateRecord),
  feedback: z.array(Feedback),
  /** Commits in the pipeline's checkpoint history: before the run, the run's own changes, and its undo. */
  checkpoints: z.object({ before: z.string().nullable(), run: z.string().nullable(), undo: z.string().nullable() }),
  error: z.string().nullable(),
  // M5b, all optional so older records read unchanged.
  /** The workflow a pipeline run follows (`default` for the top-level steps or coordinator). */
  workflow: z.string().nullable().optional(),
  /** The data row the run was started from. */
  record: RecordLink.nullable().optional(),
  startedBy: StartedBy.nullable().optional(),
  /** A chat turn that a dashboard's message started: the run counts as dashboard-started for keys. */
  fromDashboard: z.boolean().optional(),
  /** Subagent turns used and the limit (tasks with subagents, free workflows). */
  turns: z.object({ used: z.number().int().nonnegative(), limit: z.number().int().positive() }).nullable().optional(),
  /** Subagents that took a turn, in first-use order. */
  agentsUsed: z.array(z.string()).optional(),
  /** Gated subagents and scripts that ran. */
  actions: z.array(GatedAction).optional(),
  /** Numbers of the runs that were active at the same time: such a run can't be undone. */
  overlappedWith: z.array(z.number().int().positive()).optional(),
  /** The user skipped approval for this run when they started it: every gate is approved as it comes. */
  preApproved: z.object({ by: z.enum(['host', 'chat']) }).optional(),
});
export type RunRecord = z.infer<typeof RunRecord>;
