import { z } from 'zod';
import { AgentEvent, AgentId, PermissionMode, RequestAnswer, RouteInfo, Tier } from './agents';
import {
  ChatItem,
  FeedbackVerdict,
  InputField,
  OutcomeValues,
  InputValues,
  PipelineId,
  PipelineState,
  RunId,
  RunInfo,
  RecordLink,
  RunnerKind,
  ShortId,
  StepEstimate,
  StepInfo,
  Usage,
  WorkflowInfo,
} from './pipelines';
import { CollectionInfo, CollectionName, RecordFields, RecordId, recordsApi, RecordWhere } from './records';
import { Schedule, ScheduleId, ScheduleTarget } from './schedules';
import type { Contract } from './rpc';

/**
 * Dashboards and the app's own edits to a pipeline (M5). "Create pipeline", a dashboard change and a parameter save
 * are edit jobs: an agent works on a staged copy, code checks the result and commits it as one change you can undo.
 */

// ---- Edit jobs and changes --------------------------------------------------------------------

export const EditKind = z.enum(['create', 'dashboard', 'parameters']);
export type EditKind = z.infer<typeof EditKind>;

export const EditJobStatus = z.enum(['working', 'done', 'failed', 'stopped']);
export type EditJobStatus = z.infer<typeof EditJobStatus>;

export const EditJob = z.object({
  id: ShortId,
  pipelineId: PipelineId,
  kind: EditKind,
  status: EditJobStatus,
  /** What the user asked for (a dashboard change), or a short description of the parameter change. */
  request: z.string().nullable(),
  agentId: AgentId,
  /** The strength floor the job asked for. M6b shows `modelLabel` instead, never the tier. */
  tier: Tier,
  /** M6b: the model it runs on and why. Absent in older jobs. */
  route: RouteInfo.nullable().optional(),
  /** The latest progress lines, oldest first. */
  progress: z.array(z.string()),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
  error: z.string().nullable(),
  /** The change it made, once done. */
  changeId: ShortId.nullable(),
  /** M6: the review a chat change parked (Keep or Discard), instead of a change. */
  reviewId: ShortId.nullable().optional(),
  /** Create only: the agent's dashboard didn't build, so the template stayed. */
  fellBack: z.boolean(),
  /** Create only (M5b): the dashboard has at least one page made for this pipeline, beyond the template's. */
  tailored: z.boolean().optional(),
  usage: Usage.nullable(),
});
export type EditJob = z.infer<typeof EditJob>;

/**
 * Every kind of change in a pipeline's history (M6 adds all but M5's three):
 * - `rule`, `consolidate`: the learning loop;
 * - `rules`: your own edit of the rules list;
 * - `edit`: the editor;
 * - `chat`: a chat edit you kept;
 * - `dashboardFiles`: a dashboard's own file writes, gathered into one change.
 * M6b adds:
 * - `suggestion`: a suggested dashboard update you accepted;
 * - `retire`: the app removed a dashboard made from the old generic template (decision 2).
 * M6c adds:
 * - `context`: a change to the pipeline's or a step's context (notes, files, pages).
 */
export const ChangeKind = z.enum([
  'create',
  'dashboard',
  'parameters',
  'rule',
  'consolidate',
  'rules',
  'edit',
  'chat',
  'dashboardFiles',
  'suggestion',
  'retire',
  'context',
]);
export type ChangeKind = z.infer<typeof ChangeKind>;

/** Who made a change. */
export const ChangeAuthor = z.enum(['you', 'chat', 'dashboard', 'learned', 'agent']);
export type ChangeAuthor = z.infer<typeof ChangeAuthor>;

export const ChangedPath = z.object({ path: z.string(), change: z.enum(['added', 'modified', 'deleted']) });
export type ChangedPath = z.infer<typeof ChangedPath>;

/** One versioned edit the app made to a pipeline's folder. Newest first in lists. */
export const PipelineChange = z.object({
  id: ShortId,
  kind: ChangeKind,
  /** M6. Absent in older records. */
  by: ChangeAuthor.optional(),
  /** What changed, in a sentence (from the agent, or the app). */
  summary: z.string(),
  request: z.string().nullable(),
  files: z.array(ChangedPath),
  at: z.number(),
  agentId: AgentId.nullable(),
  tier: Tier.nullable(),
  /** M6b: the model's name, for changes an agent made. Absent in older records. */
  modelLabel: z.string().nullable().optional(),
  usage: Usage.nullable(),
  undone: z.boolean(),
  /** True while it can be undone (M6: any change not undone yet; a clash with later edits is refused then). */
  canUndo: z.boolean(),
});
export type PipelineChange = z.infer<typeof PipelineChange>;

export const PipelineParameters = z.object({ fields: z.array(InputField), values: InputValues });
export type PipelineParameters = z.infer<typeof PipelineParameters>;

// ---- The dashboard's build --------------------------------------------------------------------

export const BuildProblem = z.object({
  /** Relative to the pipeline folder. */
  file: z.string(),
  line: z.number().int().nullable(),
  message: z.string(),
});
export type BuildProblem = z.infer<typeof BuildProblem>;

/** `none`: no `dashboard/` folder (the pipeline is Imported, not Created). `failed` may still show an older good build. */
export const DashboardStatus = z.enum(['none', 'building', 'ready', 'failed']);
export type DashboardStatus = z.infer<typeof DashboardStatus>;

export const DashboardInfo = z.object({
  pipelineId: PipelineId,
  status: DashboardStatus,
  /** The build the frame shows: the last one that compiled. */
  buildId: z.string().nullable(),
  builtAt: z.number().nullable(),
  /** Why the latest build failed. */
  problems: z.array(BuildProblem),
  /** Things the latest build allowed but the agent should fix, such as unknown style classes. */
  warnings: z.array(BuildProblem),
  /** The edit job running on this pipeline, or the last one while it's fresh. */
  job: EditJob.nullable(),
});
export type DashboardInfo = z.infer<typeof DashboardInfo>;

// ---- What a dashboard may ask (the SDK's calls) -----------------------------------------------

/** The pipeline as a dashboard sees it: no folder path, no keys, no setup values. */
export const DashboardPipeline = z.object({
  id: PipelineId,
  name: z.string(),
  description: z.string().nullable(),
  state: PipelineState,
  runner: RunnerKind,
  mode: PermissionMode,
  needsSetup: z.boolean(),
  steps: z.array(StepInfo),
  inputs: z.array(InputField),
  parameters: z.array(InputField),
  /** The keys the pipeline declares, by name only. `net.fetch` can put their values into a request's headers. */
  keys: z.array(z.string()),
  /** Scripts the dashboard can run with `runs.script`: files under `scripts/` and `bin/`. */
  scripts: z.array(z.string()),
  /** M5b: the workflows, `default` first when there is one. */
  workflows: z.array(WorkflowInfo).optional(),
  /** M5b: the subagents a task may use, from every workflow. */
  agents: z.array(z.object({ name: z.string(), description: z.string().nullable() })).optional(),
  /** M5b: the record collections, with their row counts. */
  collections: z.array(CollectionInfo).optional(),
});
export type DashboardPipeline = z.infer<typeof DashboardPipeline>;

export const DashboardFile = z.object({ path: z.string(), size: z.number().int().nonnegative(), modifiedAt: z.number() });
export type DashboardFile = z.infer<typeof DashboardFile>;

/** The most a dashboard reads or writes in one call, and the most `net.fetch` returns. */
export const DASHBOARD_FILE_LIMIT = 5_000_000;

const none = z.object({});
const run = z.object({ runId: RunId });
/** A path inside the pipeline folder, with forward slashes. Dashboards reach no file outside it. */
const path = z.object({ path: z.string().min(1).max(500) });

/** A header whose value comes from one of the pipeline's keys, so the key never enters the frame. */
const KeyHeader = z.object({
  header: z.string().min(1).max(100),
  key: z.string().min(1).max(64),
  /** How the value is written, with `{key}` for the key, for example `Bearer {key}`. Default `{key}`. */
  format: z.string().max(200).optional(),
});

/**
 * Every call a dashboard can make, over its port. The host adds the pipeline id (the frame never names one), and the
 * orchestrator checks each call against the pipeline's manifest (`checkCall` in `@dashagent/dashboard/protocol`).
 */
export const dashboardSdk = {
  'pipeline.get': { params: none, result: DashboardPipeline },
  /** Newest first. */
  'runs.list': { params: z.object({ limit: z.number().int().min(1).max(200).optional() }), result: z.array(RunInfo) },
  'runs.get': { params: run, result: RunInfo },
  /** Runs a workflow (M5b; `default` when absent), optionally from a data row. */
  'runs.start': {
    params: z.object({ inputs: InputValues, workflow: z.string().min(1).max(40).optional(), record: RecordLink.optional() }),
    result: RunInfo,
  },
  /**
   * A one-off agent task in the pipeline's folder, with its rules, preferences, skills, setup, keys and MCP servers:
   * a run with one step, kept in history and undoable like any run.
   */
  'runs.task': {
    params: z.object({
      title: z.string().min(1).max(200),
      prompt: z.string().min(1).max(20000),
      tier: Tier.optional(),
      /** M5b: the subagents the task may use, from any workflow. Without them, the agent works alone. */
      agents: z.array(z.string().min(1).max(64)).max(50).optional(),
      inputs: InputValues.optional(),
      maxTurns: z.number().int().min(1).max(100).optional(),
      record: RecordLink.optional(),
    }),
    result: RunInfo,
  },
  /** Runs a script from the pipeline folder (`scripts/`, `bin/`) with the pipeline's keys: a run with one step. */
  'runs.script': {
    params: z.object({ path: z.string().min(1).max(500), args: z.array(z.string().max(2000)).max(50).optional() }),
    result: RunInfo,
  },
  'runs.stop': { params: run, result: RunInfo },
  'runs.resume': { params: run, result: RunInfo },
  /**
   * M5b: money, publish, send and delete gates can't be decided by a dashboard (refused). This opens the app's own
   * approval sheet on the gate instead, where the user's click decides. Handled by the host.
   */
  'approvals.show': { params: z.object({ runId: RunId, stepId: z.string() }), result: none },
  'runs.decide': {
    params: z.object({ runId: RunId, stepId: z.string(), decision: z.enum(['approve', 'reject']), comment: z.string().max(4000).optional() }),
    result: RunInfo,
  },
  'runs.answer': { params: z.object({ runId: RunId, requestId: z.string(), answer: RequestAnswer }), result: none },
  'runs.feedback': {
    params: z.object({ runId: RunId, verdict: FeedbackVerdict, comment: z.string().max(4000).nullable() }),
    result: RunInfo,
  },
  /** Undoes the pipeline's last run. */
  'runs.undo': { params: none, result: RunInfo },
  'runs.estimate': { params: z.object({ workflow: z.string().min(1).max(40).optional() }), result: z.array(StepEstimate) },
  /** Files the dashboard may read, optionally narrowed by a glob. */
  'files.list': { params: z.object({ glob: z.string().max(200).optional() }), result: z.array(DashboardFile) },
  /** A text file (UTF-8), cut at the limit, or at `maxBytes` for a preview. */
  'files.read': {
    params: path.extend({ maxBytes: z.number().int().min(1).max(DASHBOARD_FILE_LIMIT).optional() }),
    result: z.object({ path: z.string(), text: z.string(), truncated: z.boolean(), size: z.number().int().nonnegative() }),
  },
  /** Writes a text file (folders are created). It's committed with the next checkpoint. */
  'files.write': { params: path.extend({ text: z.string().max(DASHBOARD_FILE_LIMIT) }), result: DashboardFile },
  'files.delete': { params: path, result: none },
  /** An HTTP request made by the app, not the frame: no CORS, and key values never reach the dashboard. */
  'net.fetch': {
    params: z.object({
      url: z.string().url().max(4000),
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']).optional(),
      headers: z.record(z.string(), z.string()).optional(),
      body: z.string().max(DASHBOARD_FILE_LIMIT).optional(),
      keyHeaders: z.array(KeyHeader).max(10).optional(),
      timeoutMs: z.number().int().min(1000).max(300_000).optional(),
    }),
    result: z.object({
      status: z.number().int(),
      headers: z.record(z.string(), z.string()),
      body: z.string(),
      truncated: z.boolean(),
    }),
  },
  /** Opens a file in the system's app. Handled by the host after the orchestrator checks the path. */
  'files.open': { params: path, result: none },
  'files.reveal': { params: path, result: none },
  'parameters.get': { params: none, result: PipelineParameters },
  /** Saves the values; an agent then updates the instruction files that need it (an edit job). */
  'parameters.save': { params: z.object({ values: InputValues }), result: EditJob },
  'changes.list': { params: none, result: z.array(PipelineChange) },
  /** Undoes a change (M6: any one, by id), or the latest not undone. */
  'changes.undo': { params: z.object({ changeId: ShortId.optional() }), result: PipelineChange },
  // Schedules (M6). A dashboard proposes; only you switch a proposal on, in the app. It never pre-approves.
  'schedules.list': { params: none, result: z.array(Schedule) },
  /** A proposal: it stays off until you accept it in the app's popup. Its runs count as dashboard-started. */
  'schedules.propose': {
    params: z.object({
      title: z.string().min(1).max(200).optional(),
      target: ScheduleTarget,
      cron: z.string().min(9).max(200),
      timezone: z.string().min(1).max(100).optional(),
    }),
    result: Schedule,
  },
  'schedules.pause': { params: z.object({ scheduleId: ScheduleId }), result: Schedule },
  /** Only a schedule this pipeline's dashboard proposed. */
  'schedules.remove': { params: z.object({ scheduleId: ScheduleId }), result: none },
  // Outcomes (M6): the `outcomes:` fields you record on a run.
  'outcomes.get': { params: run, result: z.object({ fields: z.array(InputField), values: OutcomeValues }) },
  'outcomes.set': { params: z.object({ runId: RunId, values: OutcomeValues }), result: RunInfo },
  /** The learned rules, one line each (M6). Read only. */
  'rules.list': { params: none, result: z.object({ rules: z.array(z.string()) }) },
  /** The pipeline's chat: its latest items and whether the agent is working. */
  'chat.get': { params: none, result: z.object({ busy: z.boolean(), items: z.array(ChatItem) }) },
  /** Sends a message to the pipeline's chat agent, marked as coming from the dashboard. */
  'chat.send': { params: z.object({ text: z.string().min(1).max(20000) }), result: none },
  // Record collections (M5b): the same calls as the app's `records.*`, for this pipeline.
  'records.collections': { params: none, result: recordsApi['records.collections'].result },
  'records.list': {
    params: z.object({
      collection: CollectionName,
      where: RecordWhere.optional(),
      limit: z.number().int().min(1).max(1000).optional(),
      cursor: RecordId.optional(),
    }),
    result: recordsApi['records.list'].result,
  },
  'records.get': { params: z.object({ collection: CollectionName, id: RecordId }), result: recordsApi['records.get'].result },
  'records.upsert': {
    params: z.object({ collection: CollectionName, id: RecordId.optional(), fields: RecordFields }),
    result: recordsApi['records.upsert'].result,
  },
  'records.delete': { params: z.object({ collection: CollectionName, id: RecordId }), result: none },
  'records.history': {
    params: z.object({
      collection: CollectionName,
      id: RecordId.optional(),
      field: z.string().optional(),
      since: z.number().optional(),
      limit: z.number().int().min(1).max(5000).optional(),
    }),
    result: recordsApi['records.history'].result,
  },
} satisfies Contract;
export type DashboardSdk = typeof dashboardSdk;

/** What the host forwards into a dashboard frame. */
export const DashboardFrameEvent = z.discriminatedUnion('type', [
  /** A run of this pipeline changed. Carries the whole run. */
  z.object({ type: z.literal('run'), run: RunInfo }),
  /** A step's agent streamed something (for live stages). */
  z.object({ type: z.literal('step'), runId: RunId, stepId: z.string(), event: AgentEvent }),
  /** Something the dashboard reads changed: fetch it again. */
  z.object({ type: z.literal('changed'), what: z.enum(['pipeline', 'parameters', 'changes', 'files', 'schedules', 'rules']) }),
  z.object({ type: z.literal('chat'), item: ChatItem }),
  z.object({ type: z.literal('chatBusy'), busy: z.boolean() }),
  z.object({ type: z.literal('job'), job: EditJob.nullable() }),
  /** A collection's rows changed (M5b): read it again. */
  z.object({ type: z.literal('records'), collection: CollectionName }),
]);
export type DashboardFrameEvent = z.infer<typeof DashboardFrameEvent>;
