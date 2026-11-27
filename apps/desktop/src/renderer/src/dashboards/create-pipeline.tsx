import type { AgentId, AgentInfo, EditJob, PipelineDetail, PipelineSettings, Tier } from '@dashagent/types';
import { ChevronDown, LayoutDashboard } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  Button,
  cn,
  LoadingButton,
  Notice,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  StatusDot,
  useInstant,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { formatDuration } from '@/lib/format';
import { ModelPicker } from '@/agents/model-picker';
import { modelOn, pickName } from '@/agents/models';
import { useAgentList, useModels } from '@/agents/use-models';
import { useNow } from '@/pipelines/use-runs';

/**
 * The agent and model a Create runs on. Null is the default: the pipeline's own agent when its settings name one, else
 * the app's default agent, and the model Automatic picks (M6b). `tier` stays for callers that still send one; this
 * chooser never sets it.
 */
export interface CreateChoice {
  agentId: AgentId | null;
  tier: Tier | null;
  /** One of the agent's models, which pins this job to it. */
  model?: string | null;
}

/** The agent a choice runs on: the one picked, else the pipeline's, else the app's default. */
const agentOfChoice = (choice: CreateChoice, agents: AgentInfo[] | null, pipelineAgent: AgentId | null): AgentId | null =>
  choice.agentId ?? pipelineAgent ?? agents?.find((agent) => agent.isDefault)?.id ?? null;

/** What `pipelines.create` and `dashboards.change` take for a choice. A picked model names its agent too. */
export function choiceParams(choice: CreateChoice, agents: AgentInfo[] | null, pipelineAgent: AgentId | null) {
  const model = choice.model ?? null;
  return {
    agentId: choice.agentId ?? (model ? agentOfChoice(choice, agents, pipelineAgent) : null),
    ...(model ? { model } : {}),
    ...(choice.tier ? { tier: choice.tier } : {}),
  };
}

const DEFAULT = 'default';
const LINES_SHOWN = 4;

/**
 * "Create pipeline" at the foot of the action panel, on every tab. It's secondary: Run stays the panel's primary
 * action. One click starts it on the default agent and model; the chooser beside it picks others. While the agent works,
 * its latest progress lines show here with Stop, and when it's done the page turns into the dashboard.
 */
export function CreatePipeline({ pipeline, job }: { pipeline: PipelineDetail; job: EditJob | null }) {
  const [choice, setChoice] = useState<CreateChoice>({ agentId: null, tier: null });
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const agents = useAgents();
  const broken = pipeline.problems.length > 0;
  const create = job?.kind === 'create' && job.id !== dismissed ? job : null;
  // Another kind of edit (a chat-started change) still blocks a Create, since one job runs per pipeline.
  const busy = job?.status === 'working' && job.kind !== 'create';

  const start = async () => {
    setStarting(true);
    setStartError(null);
    try {
      setDismissed(null);
      await call('pipelines.create', { pipelineId: pipeline.id, ...choiceParams(choice, agents, pipeline.settings.agentId) });
    } catch (cause) {
      setStartError(errorMessage(cause));
    } finally {
      setStarting(false);
    }
  };

  if (create?.status === 'working') return <Working job={create} pipelineId={pipeline.id} />;

  const failed = create?.status === 'failed' ? create : null;
  const stopped = create?.status === 'stopped' ? create : null;

  return (
    <section aria-label="Create pipeline" className="shrink-0 border-t border-border px-4 pt-3 pb-4">
      {failed ? (
        <Notice tone="failed" className="mb-3">
          Couldn’t create it: {failed.error ?? 'the agent stopped without saying why.'}
        </Notice>
      ) : stopped ? (
        <p className="appear mb-3 text-caption text-fg-secondary">Stopped. Nothing was changed.</p>
      ) : (
        <p className="mb-3 text-caption text-fg-secondary">
          {broken
            ? 'Once its folder loads again, an agent can build this pipeline a dashboard.'
            : 'An agent builds this pipeline a dashboard to run and track it from. You can undo it.'}
        </p>
      )}
      {startError && (
        <Notice tone="failed" className="mb-3">
          {startError}
        </Notice>
      )}
      <div className="flex items-center justify-between gap-2">
        <LoadingButton loading={starting} disabled={broken || busy} onClick={() => void start()} title={busy ? 'Another edit is running on this pipeline.' : undefined}>
          <LayoutDashboard strokeWidth={1.75} aria-hidden />
          {failed || stopped ? 'Try again' : 'Create pipeline'}
        </LoadingButton>
        <CreateOptions choice={choice} onChoice={setChoice} agents={agents} pipelineAgent={pipeline.settings.agentId} pipelineModels={pipeline.settings.models} disabled={broken || starting} />
      </div>
      {(failed || stopped) && (
        <button type="button" className="mt-2 text-caption text-fg-tertiary underline underline-offset-2" onClick={() => setDismissed(create!.id)}>
          Dismiss
        </button>
      )}
    </section>
  );
}

/** The job at work: its latest lines, the time so far, and Stop. */
function Working({ job, pipelineId }: { job: EditJob; pipelineId: PipelineDetail['id'] }) {
  const now = useNow(true);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lines = job.progress.slice(-LINES_SHOWN);
  const first = job.progress.length - lines.length;

  const stop = async () => {
    setStopping(true);
    setError(null);
    try {
      await call('dashboards.stop', { pipelineId });
    } catch (cause) {
      setError(errorMessage(cause));
      setStopping(false);
    }
  };

  return (
    <section aria-label="Creating the pipeline" className="shrink-0 border-t border-border px-4 pt-3 pb-4">
      <div className="flex items-center gap-2">
        <StatusDot tone="running" pulse />
        <h3 className="flex-1 text-body font-medium text-fg">Creating the dashboard</h3>
        <span className="text-caption text-fg-tertiary tabular-nums">{formatDuration(now - job.startedAt)}</span>
      </div>
      {/* The last few lines, newest at the bottom; the box keeps its height so the panel doesn't jump. */}
      <ol aria-label="Progress" aria-live="polite" className="mt-1.5 flex h-[72px] flex-col overflow-hidden pl-4">
        {lines.length === 0 && <li className="text-caption text-fg-tertiary">Starting {agentLabel(job.agentId)}.</li>}
        {lines.map((line, index) => (
          <li
            key={first + index}
            className={cn(
              'truncate text-caption transition-opacity duration-180 ease-out starting:opacity-0',
              index === lines.length - 1 ? 'text-fg' : 'text-fg-tertiary',
            )}
            title={line}
          >
            {line}
          </li>
        ))}
      </ol>
      {error && (
        <Notice tone="failed" className="mt-2">
          Couldn’t stop it: {error}
        </Notice>
      )}
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-caption text-fg-tertiary">
          {job.route ? modelOn(job.route) : agentLabel(job.agentId)}
        </span>
        <LoadingButton size="sm" loading={stopping} onClick={() => void stop()}>
          Stop
        </LoadingButton>
      </div>
    </section>
  );
}

const agentLabels: Record<AgentId, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', antigravity: 'Antigravity' };
const agentLabel = (agentId: AgentId) => agentLabels[agentId];
/** Every agent the app knows, kept current. */
export const useAgents = useAgentList;

/**
 * What the chooser's button says: the agent the job will run on (the one picked, else the pipeline's own, else the app's
 * default), and the model when one is picked.
 */
function describeChoice(choice: CreateChoice, agents: AgentInfo[] | null, pipelineAgent: AgentId | null): { agent: string; model: string | null } {
  const agentId = agentOfChoice(choice, agents, pipelineAgent);
  const agent = agentId ? agentLabel(agentId) : 'Default agent';
  return { agent, model: choice.model && agentId ? pickName({ agentId, model: choice.model }, agents).model : null };
}

/** The agent's name gives way first in a narrow panel; the model, the part just chosen, always shows whole. */
function ChoiceLabel({ choice, agents, pipelineAgent }: { choice: CreateChoice; agents: AgentInfo[] | null; pipelineAgent: AgentId | null }) {
  const { agent, model } = describeChoice(choice, agents, pipelineAgent);
  return (
    <span className="flex min-w-0 items-baseline" title={model ? `${model} on ${agent}` : agent}>
      <span className="truncate">{agent}</span>
      {model && <span className="max-w-[60%] shrink-0 truncate whitespace-pre"> · {model}</span>}
    </span>
  );
}

/** The agent and model for a Create, in a popover. */
export function CreateOptions({
  choice,
  onChoice,
  agents,
  pipelineAgent,
  pipelineModels,
  disabled,
  trigger,
  footer,
}: {
  choice: CreateChoice;
  onChoice: (choice: CreateChoice) => void;
  agents: AgentInfo[] | null;
  /** The agent the pipeline's settings name (null: the app's default): what the job runs on when none is picked. */
  pipelineAgent: AgentId | null;
  /** The pipeline's own model picks: one for UI code (or all work) pins the job. */
  pipelineModels?: PipelineSettings['models'];
  disabled?: boolean;
  /** Replaces the default "Agent · model" button. */
  trigger?: ReactNode;
  /** An action under the choices, such as "Create again". */
  footer?: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const instant = useInstant();
  const select = useInstant();
  const installed = (agents ?? []).filter((agent) => agent.installed);
  const fallback = agents?.find((agent) => agent.isDefault);
  const { models } = useModels();
  const agentId = agentOfChoice(choice, agents, pipelineAgent);
  // Create and dashboard changes are UI code (M6b): Automatic names its pick when it runs on this agent.
  const auto = models?.roles.find((row) => row.role === 'code')?.auto ?? null;
  const autoHere = auto && agentId && (auto.movedFrom ?? auto.agentId) === agentId ? auto : null;
  // A pick of yours for UI code (this pipeline's, else Settings') pins Create and dashboard changes whatever Automatic
  // would choose, so the chooser names it rather than the automatic model.
  const ownPin = pipelineModels?.code ?? pipelineModels?.all ?? null;
  const pin = ownPin ?? models?.roles.find((row) => row.role === 'code')?.pick ?? null;
  const pinName = pin ? pickName(pin, agents) : null;
  const autoLabel = pinName ? `Your pick (${pinName.model})` : autoHere ? `Automatic (${autoHere.modelLabel})` : 'Automatic';
  const autoHint = pinName
    ? `${pinName.model} on ${pinName.agent}: your pick for ${ownPin ? 'this pipeline' : 'UI code'}`
    : autoHere
      ? `${modelOn(autoHere)}: ${autoHere.reason}`
      : 'The model this agent fits to UI code';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        {trigger ?? (
          <Button variant="ghost" size="sm" className="min-w-0 shrink" {...instant.trigger}>
            <ChoiceLabel choice={choice} agents={agents} pipelineAgent={pipelineAgent} />
            <ChevronDown strokeWidth={1.75} aria-hidden />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent instant={instant.instant} align="end" className="w-80 p-4" {...instant.content}>
        <p className="text-body font-medium text-fg">Who builds it</p>
        <p className="mt-0.5 text-caption text-fg-secondary">The agent and model that write the dashboard. A more capable model tailors it more, and costs more.</p>
        <label htmlFor="create-agent" className="mt-4 mb-1.5 block text-label text-fg">
          Agent
        </label>
        <Select
          value={choice.agentId ?? DEFAULT}
          onValueChange={(next) => onChoice({ ...choice, agentId: next === DEFAULT ? null : (next as AgentId), model: null })}
          disabled={!agents}
        >
          <SelectTrigger id="create-agent" {...select.trigger}>
            <SelectValue placeholder={agents ? 'Choose an agent' : 'Checking your agents'} />
          </SelectTrigger>
          <SelectContent instant={select.instant} {...select.content}>
            {pipelineAgent ? (
              <SelectItem value={DEFAULT} description="The agent set in this pipeline’s Settings.">
                This pipeline’s agent ({agentLabel(pipelineAgent)})
              </SelectItem>
            ) : (
              <SelectItem value={DEFAULT} description="Follows the default you set on the Agents page.">
                Default agent{fallback ? ` (${fallback.name})` : ''}
              </SelectItem>
            )}
            {installed.length > 0 && <SelectSeparator />}
            {installed.map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label htmlFor="create-model" className="mt-4 mb-1.5 block text-label text-fg">
          Model
        </label>
        <ModelPicker
          id="create-model"
          value={choice.model && agentId ? { agentId, model: choice.model } : null}
          onChange={(pick) => onChoice({ ...choice, model: pick?.model ?? null })}
          agents={agents}
          only={agentId}
          autoLabel={autoLabel}
          autoHint={autoHint}
          disabled={!agents || !agentId}
        />
        {footer && <div className="mt-4 flex justify-end">{footer(() => setOpen(false))}</div>}
      </PopoverContent>
    </Popover>
  );
}
