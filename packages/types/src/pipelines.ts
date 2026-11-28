import { z } from 'zod';
import { AgentEvent, AgentId, ModelPick, PermissionMode, Question, RequestAnswer, Role, RouteInfo, Tier, ToolKind } from './agents';

/** Pipelines, runs, chats and agents at work (M3). Shared by the orchestrator, the UI and the chat's tools. */

/** Short ids keep data paths short on Windows. */
export const ShortId = z.string().regex(/^[a-z0-9]{8}$/, 'Expected an 8-character id.');
export const PipelineId = ShortId;
export const RunId = ShortId;
export type RunId = z.infer<typeof RunId>;
export type PipelineId = z.infer<typeof PipelineId>;

// ---- The pipeline as the app shows it -------------------------------------------------------

export const InputType = z.enum(['text', 'longText', 'number', 'toggle', 'choice']);
export type InputType = z.infer<typeof InputType>;

export const InputValue = z.union([z.string(), z.number(), z.boolean()]);
export type InputValue = z.infer<typeof InputValue>;
export const InputValues = z.record(z.string(), InputValue);
export type InputValues = z.infer<typeof InputValues>;

export const InputField = z.object({
  id: z.string(),
  type: InputType,
  title: z.string(),
  description: z.string().nullable(),
  required: z.boolean(),
  default: InputValue.nullable(),
  /** The choices, for `choice` fields. */
  options: z.array(z.string()),
});
export type InputField = z.infer<typeof InputField>;

/** `approval` always waits. The other kinds are the always-ask actions: they wait unless the pipeline turns that off. */
export const GateKind = z.enum(['approval', 'money', 'publish', 'send', 'delete']);
export type GateKind = z.infer<typeof GateKind>;

/** The always-ask kinds (M5b): they wait unless the pipeline turns always-ask off, and code in a dashboard can't decide them. */
export const ALWAYS_ASK_KINDS: readonly GateKind[] = ['money', 'publish', 'send', 'delete'];
export const isAlwaysAskKind = (kind: GateKind): boolean => ALWAYS_ASK_KINDS.includes(kind);

/** A price the pipeline declares for a paid action. */
export const Price = z.object({
  amount: z.number().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** What the price is for, for example "per voice-over". */
  per: z.string().nullable(),
});
export type Price = z.infer<typeof Price>;

export const GateSpec = z.object({ kind: GateKind, label: z.string().nullable(), cost: Price.nullable() });
export type GateSpec = z.infer<typeof GateSpec>;

export const StepInfo = z.object({
  id: z.string(),
  /** The step agent's name (`agents/<name>.md`). */
  agent: z.string(),
  /** The agent's description, or its name. */
  title: z.string(),
  tier: Tier,
  gate: GateSpec.nullable(),
  outputs: z.array(z.string()),
  locks: z.array(z.string()),
  /** A script step (M5b): the script's name in `scripts:`, or its path. Absent or null for an agent step. */
  script: z.string().nullable().optional(),
  /** M6: false for a step turned off (`enabled: false`). Runs skip it; its gate still counts. Absent: on. */
  enabled: z.boolean().optional(),
  /** M6b: the kind of work, declared (`role:`) or inferred. Absent: not worked out yet. */
  role: Role.optional(),
  /** M6b: the pipeline's model hint (`model:`), used when the routed agent offers it. */
  model: z.string().nullable().optional(),
});
export type StepInfo = z.infer<typeof StepInfo>;

export const RunnerKind = z.enum(['steps', 'coordinator']);
export type RunnerKind = z.infer<typeof RunnerKind>;

// ---- Workflows (M5b): saved recipes over the pipeline's subagents and scripts ------------------

/** The workflow today's top-level `inputs`/`steps`/`runner`/`coordinator` load as. */
export const DEFAULT_WORKFLOW = 'default';

/** `steps`: a fixed order. `free`: an orchestrator agent runs instructions with the subagents it may use. */
export const WorkflowKind = z.enum(['steps', 'free']);
export type WorkflowKind = z.infer<typeof WorkflowKind>;

export const WorkflowInfo = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  kind: WorkflowKind,
  inputs: z.array(InputField),
  /** A steps workflow's steps, in order. */
  steps: z.array(StepInfo),
  /** A free workflow's subagents. */
  agents: z.array(z.string()),
  /** A free workflow's limit on subagent turns. */
  maxTurns: z.number().int().nullable(),
  outputs: z.array(z.string()),
  /** M6: a free workflow's instructions (null: it follows the coordinator or `AGENTS.md`), for the editor. */
  instructions: z.string().nullable().optional(),
  /** M6: a free workflow's orchestrator tier, when it sets one. */
  tier: Tier.nullable().optional(),
  /** M6b: a free workflow's orchestrator model hint (`model:`), when it sets one. */
  model: z.string().nullable().optional(),
});
export type WorkflowInfo = z.infer<typeof WorkflowInfo>;

/** A run started from a data row (M5b). */
export const RecordLink = z.object({ collection: z.string().min(1).max(40), id: z.string().min(1).max(500) });
export type RecordLink = z.infer<typeof RecordLink>;

// ---- What a pipeline declares (M4: `pipeline.yaml` keys, skills, `.mcp.json`, hooks) ----------

/** A key the pipeline needs. Steps get it as the environment variable `name`, from the keychain key it's bound to. */
export const DeclaredKey = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  required: z.boolean(),
  /** False for a value that isn't secret (`secret: false`): runs and dashboards show it unmasked. Absent: secret. */
  secret: z.boolean().optional(),
});
export type DeclaredKey = z.infer<typeof DeclaredKey>;

export const DeclaredDomain = z.object({ host: z.string(), why: z.string().nullable() });
export type DeclaredDomain = z.infer<typeof DeclaredDomain>;

export const GpuNeed = z.enum(['none', 'helps', 'required']);
export type GpuNeed = z.infer<typeof GpuNeed>;

/**
 * An MCP server the steps use (`requirements.mcp`). It's met by the pipeline's own `.mcp.json` server of the same
 * name, or by a shared server (the Environment page) the user links in setup. Either way it reaches agents under this
 * name, so `mcp__<name>__<tool>` resolves.
 */
export const McpNeed = z.object({
  name: z.string(),
  title: z.string().nullable(),
  why: z.string().nullable(),
  /** Tool names the steps call, without the `mcp__<name>__` prefix. */
  tools: z.array(z.string()),
  required: z.boolean(),
});
export type McpNeed = z.infer<typeof McpNeed>;

export const Requirements = z.object({
  tools: z.array(z.string()),
  gpu: GpuNeed,
  notes: z.string().nullable(),
  /** Files the steps read that must exist in the pipeline folder before a run. Absent in older pipelines. */
  files: z.array(z.string()).optional(),
  /** MCP servers the steps use. Absent in older pipelines. */
  mcp: z.array(McpNeed).optional(),
});
export type Requirements = z.infer<typeof Requirements>;

/** What a run needs before it starts: setup fields, keys, MCP servers, tools, files and installed dependencies. */
export const RequirementKind = z.enum(['setup', 'key', 'mcp', 'tool', 'file', 'deps']);
export type RequirementKind = z.infer<typeof RequirementKind>;

/**
 * One way to meet a requirement, in the order onboarding offers them. `target` names what it acts on: a shared
 * server id (`useShared` for an MCP need, `signIn`), a stored key name (`useShared` for a key), a tool, a file or a
 * folder; null when the action needs none.
 */
export const RequirementFix = z.object({
  action: z.enum(['useShared', 'importSource', 'importAgent', 'find', 'signIn', 'pasteKey', 'registry', 'install', 'include', 'fill', 'skip']),
  label: z.string(),
  target: z.string().nullable(),
});
export type RequirementFix = z.infer<typeof RequirementFix>;

export const RequirementItem = z.object({
  /** `<kind>:<name>`, for example `mcp:tinyfish`, `key:DATAFORSEO_LOGIN`, `file:helpers/x.mjs`. */
  id: z.string(),
  kind: RequirementKind,
  name: z.string(),
  title: z.string(),
  why: z.string().nullable(),
  required: z.boolean(),
  /** `skipped`: the user chose "Run without it". `warning`: optional and missing. */
  state: z.enum(['met', 'missing', 'skipped', 'warning']),
  /** What's wrong, in words, when it isn't met ("Not signed in", "Not linked"). */
  detail: z.string().nullable(),
  fixes: z.array(RequirementFix),
});
export type RequirementItem = z.infer<typeof RequirementItem>;

/** An action that costs money, publishes, sends or deletes. Steps also carry them as gates. */
export const PaidAction = z.object({
  label: z.string(),
  kind: GateKind,
  cost: Price.nullable(),
  /** The step that does it, when the pipeline has steps. */
  step: z.string().nullable(),
});
export type PaidAction = z.infer<typeof PaidAction>;

/** A skill in `skills/<name>/SKILL.md`. */
export const SkillInfo = z.object({ name: z.string(), description: z.string().nullable(), path: z.string() });
export type SkillInfo = z.infer<typeof SkillInfo>;

/** An MCP server from the pipeline's `.mcp.json`. Values may hold `${NAME}` references to declared keys. */
export const PipelineMcpServer = z.discriminatedUnion('type', [
  z.object({ name: z.string(), type: z.literal('stdio'), command: z.string(), args: z.array(z.string()), env: z.record(z.string(), z.string()) }),
  z.object({ name: z.string(), type: z.literal('http'), url: z.string(), headers: z.record(z.string(), z.string()) }),
]);
export type PipelineMcpServer = z.infer<typeof PipelineMcpServer>;

/** A hook from `hooks/hooks.json` (Claude's format): a command that runs on an agent event, without asking. */
export const PipelineHook = z.object({
  event: z.string(),
  matcher: z.string().nullable(),
  command: z.string(),
});
export type PipelineHook = z.infer<typeof PipelineHook>;

/** A named script (M5b `scripts:`). Keys it reserves reach only this script, after its gate. */
export const DeclaredScript = z.object({
  name: z.string(),
  /** Relative to the pipeline folder: a file under `scripts/` or `bin/`. */
  path: z.string(),
  title: z.string(),
  gate: GateSpec.nullable(),
  keys: z.array(z.string()),
  timeoutSeconds: z.number().int().positive(),
});
export type DeclaredScript = z.infer<typeof DeclaredScript>;

/** A subagent's policy wherever it runs (M5b `agents:`). Keys and MCP servers it reserves reach only its sessions, after its gate. */
export const AgentPolicy = z.object({
  agent: z.string(),
  gate: GateSpec.nullable(),
  tier: Tier.nullable(),
  locks: z.array(z.string()),
  keys: z.array(z.string()),
  mcp: z.array(z.string()),
  /** M6b: `role:` and `model:` (a hint) wherever the subagent runs. */
  role: Role.nullable().optional(),
  model: z.string().nullable().optional(),
});
export type AgentPolicy = z.infer<typeof AgentPolicy>;

/** A record collection (M5b `collections:`). */
export const DeclaredCollection = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  /** The field whose value names a row, or null when the app makes ids. */
  key: z.string().nullable(),
  fields: z.array(InputField),
});
export type DeclaredCollection = z.infer<typeof DeclaredCollection>;

/** Everything a pipeline declares beyond its steps, for the review, the settings and the runner. */
export const PipelineDeclares = z.object({
  author: z.string().nullable(),
  license: z.string().nullable(),
  minTier: Tier.nullable(),
  keys: z.array(DeclaredKey),
  domains: z.array(DeclaredDomain),
  requirements: Requirements,
  paidActions: z.array(PaidAction),
  /** Onboarding fields, asked once and shown to every step under "Setup". */
  setup: z.array(InputField),
  skills: z.array(SkillInfo),
  mcpServers: z.array(PipelineMcpServer),
  hooks: z.array(PipelineHook),
  /** True when the folder has a top-level `bin/`, which goes on the steps' PATH. */
  hasBin: z.boolean(),
  /** Taste settings the dashboard edits (M5). Their values live in `preferences.md`. */
  parameters: z.array(InputField),
  /** True when the folder has a `dashboard/` (M5): the pipeline is Created and opens on its dashboard. */
  hasDashboard: z.boolean(),
  /** Named scripts from `scripts:` (M5b), with their gates and the keys they reserve. */
  scripts: z.array(DeclaredScript).optional(),
  /** Per-subagent policy from `agents:` (M5b): gates, tiers and reserved keys and MCP servers. */
  agentPolicies: z.array(AgentPolicy).optional(),
  /** Record collections from `collections:` (M5b). */
  collections: z.array(DeclaredCollection).optional(),
  /** Outcome fields from `outcomes:` (M6): what you record on a run (a reply, a signature). */
  outcomes: z.array(InputField).optional(),
});
export type PipelineDeclares = z.infer<typeof PipelineDeclares>;

// ---- Safety settings (M5b): gates and reservations are pinned; a change waits for the user's click in the app ----

export const SafetyChange = z.object({
  /** For example "Gate on the script publish", or "Key headers to api.example.com". */
  what: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
});
export type SafetyChange = z.infer<typeof SafetyChange>;

export const SafetyState = z.object({
  pipelineId: PipelineId,
  pinnedAt: z.number().nullable(),
  /** Differences from the pinned settings. Empty when they match. Affected gated items wait until confirmed. */
  changes: z.array(SafetyChange),
});
export type SafetyState = z.infer<typeof SafetyState>;

export const PipelineSettings = z.object({
  mode: PermissionMode,
  /** How runs go: the user's pick, else the pipeline's own, else steps when it lists any. */
  runner: RunnerKind,
  /** False when the user turned off the always-ask gates (money, publishing, sending, deleting) for this pipeline. */
  alwaysAsk: z.boolean(),
  /** Null runs on the app's default agent. */
  agentId: AgentId.nullable(),
  /** M6b: the user's model picks for this pipeline, per role or for `all` its work. They pin what they cover. */
  models: z.partialRecord(z.enum([...Role.options, 'all']), ModelPick).optional(),
});
export type PipelineSettings = z.infer<typeof PipelineSettings>;

export const PipelineProblem = z.object({
  /** Relative to the pipeline folder. */
  file: z.string(),
  line: z.number().int().nullable(),
  message: z.string(),
});
export type PipelineProblem = z.infer<typeof PipelineProblem>;

/** Where the pipeline's latest run stands, for lists. */
export const PipelineState = z.enum(['idle', 'running', 'waiting', 'failed']);
export type PipelineState = z.infer<typeof PipelineState>;

export const PipelineSummary = z.object({
  id: PipelineId,
  name: z.string(),
  description: z.string().nullable(),
  /** The pipeline's folder, an absolute path. */
  folder: z.string(),
  settings: PipelineSettings,
  state: PipelineState,
  lastRunAt: z.number().nullable(),
  /** Why the folder doesn't load as a pipeline. A pipeline with problems can't run. */
  problems: z.array(PipelineProblem),
});
export type PipelineSummary = z.infer<typeof PipelineSummary>;

/** What an import reads (M4). Detected from the files, in `packages/importer`. */
export const SourceKind = z.enum([
  'pipeline',
  'agentProject',
  'claudePlugin',
  'claudeMarketplace',
  'codexPlugin',
  'codexMarketplace',
  'skill',
  'mcpServer',
  'gooseRecipe',
  'archonWorkflow',
]);
export type SourceKind = z.infer<typeof SourceKind>;

/** Where an imported pipeline came from, for "Update from source". */
export const PipelineSource = z.object({
  kind: SourceKind,
  /** A folder, a file or a GitHub URL, as the user gave it. */
  label: z.string(),
  /** The commit a GitHub source was read at. */
  ref: z.string().nullable(),
  /** A marketplace's plugin. */
  plugin: z.string().nullable(),
  importedAt: z.number(),
  updatedAt: z.number().nullable(),
  /** True while the latest update from source can still be undone. */
  canUndoUpdate: z.boolean(),
});
export type PipelineSource = z.infer<typeof PipelineSource>;

export const PipelineDetail = PipelineSummary.extend({
  declares: PipelineDeclares,
  /** Null for a pipeline added from a folder that already held one (M3). */
  source: PipelineSource.nullable(),
  /** True while a required setup field or key is missing: runs can't start. */
  needsSetup: z.boolean(),
  /** True when the folder has a `pipeline.yaml`. */
  hasManifest: z.boolean(),
  /** The runner the pipeline itself asks for, if it does. */
  declaredRunner: RunnerKind.nullable(),
  /** The coordinating agent's file name, or null for `AGENTS.md`. */
  coordinator: z.string().nullable(),
  inputs: z.array(InputField),
  steps: z.array(StepInfo),
  /** Every agent file in `agents/`, for the coordinator and for the review. */
  agents: z.array(z.object({ name: z.string(), description: z.string().nullable(), tier: Tier.nullable().optional() })),
  /** Named workflows (M5b), `default` first when the pipeline has one. */
  workflows: z.array(WorkflowInfo).optional(),
});
export type PipelineDetail = z.infer<typeof PipelineDetail>;

// ---- Runs -------------------------------------------------------------------------------------

export const RunStatus = z.enum(['running', 'waiting', 'stopped', 'failed', 'completed', 'undone']);
export type RunStatus = z.infer<typeof RunStatus>;

export const StepStatus = z.enum(['pending', 'waiting', 'running', 'done', 'failed', 'stopped']);
export type StepStatus = z.infer<typeof StepStatus>;

/** What an agent used. Tokens and dollars only when the agent reports them. */
export const Usage = z.object({
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  /** The agent's own figure. On a plan, it's notional. */
  costUsd: z.number().nullable(),
  durationMs: z.number().nonnegative(),
});
export type Usage = z.infer<typeof Usage>;

export const EstimateBasis = z.enum(['sameVersion', 'olderVersion', 'similarSteps', 'none']);
export type EstimateBasis = z.infer<typeof EstimateBasis>;

/** A step's expected agent usage, from earlier runs (see M3 "Cost"). */
export const CostEstimate = z.object({
  basis: EstimateBasis,
  /** How many earlier runs the figure comes from. */
  runs: z.number().int().nonnegative(),
  costUsd: z.number().nullable(),
  tokens: z.number().nullable(),
  durationMs: z.number().nullable(),
});
export type CostEstimate = z.infer<typeof CostEstimate>;

/**
 * Who decided a gate: the app's sheet (`host`), the chat on the user's words, a dashboard (approval-kind gates only),
 * or `preapproved`: the user skipped approval for the run when they started it.
 */
export const GateDecider = z.enum(['host', 'chat', 'dashboard', 'preapproved']);
export type GateDecider = z.infer<typeof GateDecider>;

export const GateState = z.object({
  stepId: z.string(),
  spec: GateSpec,
  state: z.enum(['pending', 'approved', 'rejected']),
  comment: z.string().nullable(),
  decidedAt: z.number().nullable(),
  /** True when a dashboard made the decision (M5 decision 5: a dashboard may approve). */
  byDashboard: z.boolean(),
  /** Who decided it; null while pending, and for records from before it was kept. */
  decidedBy: GateDecider.nullable().optional(),
  /** The agent usage expected for the gated step. */
  estimate: CostEstimate.nullable(),
});
export type GateState = z.infer<typeof GateState>;

/** A step's agent asking for permission or answering a question. Answered with `runs.answer`. */
export const RunRequest = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('permission'),
    requestId: z.string(),
    stepId: z.string(),
    toolName: z.string(),
    kind: ToolKind,
    title: z.string(),
    detail: z.string().nullable(),
    paths: z.array(z.string()),
  }),
  z.object({ type: z.literal('question'), requestId: z.string(), stepId: z.string(), questions: z.array(Question) }),
]);
export type RunRequest = z.infer<typeof RunRequest>;

export const RunStep = z.object({
  id: z.string(),
  agent: z.string(),
  title: z.string(),
  status: StepStatus,
  /** The agent's one-line result. */
  summary: z.string().nullable(),
  error: z.string().nullable(),
  usage: Usage.nullable(),
  startedAt: z.number().nullable(),
  endedAt: z.number().nullable(),
  /** What a waiting step waits for, for example "the gpu lock (used by Weekly video)". */
  waitingFor: z.string().nullable(),
  /** M6b: the agent and model it ran on (or will), and why. Null for a script; absent in older runs. */
  route: RouteInfo.nullable().optional(),
});
export type RunStep = z.infer<typeof RunStep>;

export const OutputFile = z.object({
  /** Relative to the pipeline folder, with forward slashes. */
  path: z.string(),
  /** How the run changed it; null for a declared output it didn't touch. */
  change: z.enum(['added', 'modified', 'deleted']).nullable(),
  /** Listed in the step's `outputs`. */
  declared: z.boolean(),
  exists: z.boolean(),
});
export type OutputFile = z.infer<typeof OutputFile>;

export const FeedbackVerdict = z.enum(['approve', 'reject', 'comment']);
export type FeedbackVerdict = z.infer<typeof FeedbackVerdict>;

export const Feedback = z.object({
  verdict: FeedbackVerdict,
  comment: z.string().nullable(),
  at: z.number(),
  /** M6: where it was given. Absent in older records. */
  by: z.enum(['host', 'chat', 'dashboard']).optional(),
});
export type Feedback = z.infer<typeof Feedback>;

/** Outcome values (M6): a field that is absent was never set; null clears it. */
export const OutcomeValues = z.record(z.string(), InputValue.nullable());
export type OutcomeValues = z.infer<typeof OutcomeValues>;

/** A run of the pipeline's steps, or a one-off agent task or script started from a dashboard or the chat (M5). */
export const RunKind = z.enum(['pipeline', 'task', 'script']);
export type RunKind = z.infer<typeof RunKind>;

/** Who started a run (M5b). `host` is the app's own UI. */
export const StartedBy = z.enum(['host', 'chat', 'dashboard', 'schedule']);
export type StartedBy = z.infer<typeof StartedBy>;

/** One message in a task or free workflow, through the orchestrator (M5b). */
export const RunMessage = z.object({
  /** `orchestrator`, `user`, or a subagent's name. */
  from: z.string(),
  to: z.string(),
  text: z.string(),
  at: z.number(),
  /** The subagent turn that sent or got it. */
  stepId: z.string().nullable(),
});
export type RunMessage = z.infer<typeof RunMessage>;

/** A gated subagent or script that ran in this run, for the audit and the undo warning (M5b). */
export const GatedAction = z.object({
  /** The gate, or `allow:<request>` for a card "Approve everything" answered (`ALLOWED_ACTION_PREFIX`). */
  gateId: z.string(),
  /** `agent:<name>` or `script:<name or path>`. */
  target: z.string(),
  kind: GateKind,
  label: z.string().nullable(),
  /**
   * Where the approval came from: the app's sheet, the chat on the user's words, a dashboard (approval-kind gates only),
   * or the user's skip of approval for this run (`preapproved`). Null when no gate held.
   */
  approvedBy: GateDecider.nullable(),
  at: z.number(),
});
export type GatedAction = z.infer<typeof GatedAction>;

/** An ad-hoc task (M5b): an instruction, inputs and the subagents it may use. No subagents: the orchestrator works alone (M5's task). */
export const RunTask = z.object({
  title: z.string(),
  instruction: z.string(),
  /** Null when the task may use no subagents. */
  agents: z.array(z.string()).nullable(),
  tier: Tier.nullable(),
  maxTurns: z.number().int().nullable(),
});
export type RunTask = z.infer<typeof RunTask>;

export const RunInfo = z.object({
  id: RunId,
  pipelineId: PipelineId,
  kind: RunKind,
  /** M5b, all optional so older producers stay valid. The workflow a pipeline run follows. */
  workflow: z.string().nullable().optional(),
  task: RunTask.nullable().optional(),
  script: z.object({ path: z.string(), args: z.array(z.string()) }).nullable().optional(),
  /** The data row the run was started from. */
  record: RecordLink.nullable().optional(),
  startedBy: StartedBy.nullable().optional(),
  /** The latest messages (at most 200), oldest first, and how many there are in all. */
  messages: z.array(RunMessage).optional(),
  messageCount: z.number().int().nonnegative().optional(),
  /** Subagents that took a turn, in first-use order. */
  agentsUsed: z.array(z.string()).optional(),
  /** Subagent turns used and the limit, for tasks and free workflows. */
  turns: z.object({ used: z.number().int().nonnegative(), limit: z.number().int().positive() }).nullable().optional(),
  actions: z.array(GatedAction).optional(),
  /** True when another run of the pipeline ran at the same time; its undo is refused. */
  overlapped: z.boolean().optional(),
  /**
   * The user skipped approval for this run when they started it, in the app or in their own words in the chat, or
   * (M6) when they pre-approved the schedule that started it.
   */
  preApproved: z
    .object({
      by: z.enum(['host', 'chat', 'schedule']),
      /** "Approve everything": the agents' permission cards and script cards were answered too, not just gates. */
      all: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  /** M6: the schedule that started it. */
  scheduleId: ShortId.nullable().optional(),
  /** M6: a scheduled run waiting for the agent's plan limit to reset. `until` is null when the agent gave no reset time. */
  held: z.object({ until: z.number().nullable(), agentId: AgentId, reason: z.string() }).nullable().optional(),
  /** M6: the outcome you recorded (`outcomes:` fields). */
  outcome: OutcomeValues.nullable().optional(),
  /** 1, 2, 3… per pipeline. */
  number: z.number().int().positive(),
  status: RunStatus,
  runner: RunnerKind,
  agentId: AgentId,
  mode: PermissionMode,
  inputs: InputValues,
  startedAt: z.number(),
  endedAt: z.number().nullable(),
  /** In order. In coordinator mode, steps appear as the coordinator runs them. */
  steps: z.array(RunStep),
  gates: z.array(GateState),
  /** Open permission and question requests from the running step. */
  requests: z.array(RunRequest),
  /** Totals across the run's steps. */
  usage: Usage,
  outputs: z.array(OutputFile),
  feedback: z.array(Feedback),
  error: z.string().nullable(),
  canResume: z.boolean(),
  canUndo: z.boolean(),
});
export type RunInfo = z.infer<typeof RunInfo>;

export const RunEvent = z.discriminatedUnion('type', [
  /** The run's state changed. Carries the whole run. */
  z.object({ type: z.literal('run'), run: RunInfo }),
  /** A step's agent (or the coordinator, step id `coordinator`) streamed something. */
  z.object({ type: z.literal('agent'), stepId: z.string(), event: AgentEvent }),
]);
export type RunEvent = z.infer<typeof RunEvent>;

export const StepEstimate = z.object({ stepId: z.string(), estimate: CostEstimate, price: Price.nullable() });
export type StepEstimate = z.infer<typeof StepEstimate>;

// ---- Chats ------------------------------------------------------------------------------------

/** `app` for the app chat; a pipeline's chat uses the pipeline's id. */
export const ChatId = z.union([z.literal('app'), PipelineId]);
export type ChatId = z.infer<typeof ChatId>;

export const ChatItem = z.discriminatedUnion('type', [
  z.object({ type: z.literal('user'), id: z.string(), text: z.string(), at: z.number() }),
  /** One agent event, in order. The UI folds them into messages, tool cards and request cards. */
  z.object({ type: z.literal('agent'), event: AgentEvent, at: z.number() }),
  /** How the user answered a permission or question card, so history shows it exactly. */
  z.object({ type: z.literal('answer'), requestId: z.string(), answer: RequestAnswer, at: z.number() }),
  /** A run started in this pipeline: the UI shows its live card here. */
  z.object({ type: z.literal('run'), runId: RunId, at: z.number() }),
  /**
   * M6: a chat edit waiting for Keep or Discard (`pipelines.reviews`); the UI shows its live review card here.
   * `pipelineId` is the review's pipeline (the app chat's reviews belong to any); absent in older transcripts.
   */
  z.object({ type: z.literal('review'), reviewId: ShortId, pipelineId: PipelineId.optional(), at: z.number() }),
  /** A deleting action the chat agent asked for, waiting for the user's click. Later items with the same id replace it. */
  z.object({
    type: z.literal('confirm'),
    requestId: z.string(),
    title: z.string(),
    detail: z.string().nullable(),
    state: z.enum(['pending', 'confirmed', 'cancelled']),
    at: z.number(),
  }),
  /** The chat agent asked to store a key: the user types the value into this card, never into the chat. */
  z.object({
    type: z.literal('keyInput'),
    requestId: z.string(),
    name: z.string(),
    label: z.string().nullable(),
    state: z.enum(['pending', 'saved', 'cancelled']),
    at: z.number(),
  }),
  /** Something the app says in the chat, for example that the agent couldn't start. */
  z.object({ type: z.literal('notice'), level: z.enum(['info', 'error']), text: z.string(), at: z.number() }),
  /** M6b: a suggested dashboard update (`suggestions.list`); the UI shows its live card here. */
  z.object({ type: z.literal('suggestion'), suggestionId: ShortId, pipelineId: PipelineId, at: z.number() }),
]);
export type ChatItem = z.infer<typeof ChatItem>;

export const ChatInfo = z.object({
  id: ChatId,
  pipelineId: PipelineId.nullable(),
  agentId: AgentId.nullable(),
  mode: PermissionMode,
  /** True while the agent works on a turn. */
  busy: z.boolean(),
  items: z.array(ChatItem),
});
export type ChatInfo = z.infer<typeof ChatInfo>;

export const ChatAnswer = z.union([
  RequestAnswer,
  z.object({ type: z.literal('confirm'), ok: z.boolean() }),
  /** After the card stored the key itself with `keys.set`, or the user cancelled. */
  z.object({ type: z.literal('keyInput'), saved: z.boolean() }),
]);
export type ChatAnswer = z.infer<typeof ChatAnswer>;

// ---- Agents at work ---------------------------------------------------------------------------

export const ActivityItem = z.object({
  id: z.string(),
  kind: z.enum(['step', 'coordinator', 'chat', 'test', 'import', 'edit', 'suggestion', 'learning']),
  agentId: AgentId,
  pipelineId: PipelineId.nullable(),
  /** For example "Sample pipeline · draft". */
  label: z.string(),
  /** M6b: the model's name ("Sonnet"), when known. */
  modelLabel: z.string().nullable().optional(),
  since: z.number(),
});
export type ActivityItem = z.infer<typeof ActivityItem>;

/** The `gateId` prefix of an action "Approve everything" allowed (a permission or script card, not a gate). */
export const ALLOWED_ACTION_PREFIX = 'allow:';
