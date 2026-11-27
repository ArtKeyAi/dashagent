import type { AgentId, AgentInfo, ModelPick, ModelsState, PipelineDetail, PipelineSettings as Settings, Role, RunnerKind } from '@dashagent/types';
import { Check, FolderOpen, ListTree, Trash2, TriangleAlert } from 'lucide-react';
import { RadioGroup } from 'radix-ui';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button } from '@dashagent/ui';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@dashagent/ui';
import { Label } from '@dashagent/ui';
import { Notice } from '@dashagent/ui';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@dashagent/ui';
import { LoadingButton } from '@dashagent/ui';
import { Switch } from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call, errorMessage, listen } from '@/lib/data';
import { useInstant } from '@dashagent/ui';
import { cn } from '@dashagent/ui';
import { modes } from './describe';
import { SourceSection } from './source-section';
import { RulesSection } from './learning';
import { ModelPicker } from '@/agents/model-picker';
import { pickName, roleInfo, roleModelText, roleOrder } from '@/agents/models';
import { useModels } from '@/agents/use-models';

type Change = { mode?: PipelineDetail['settings']['mode']; runner?: RunnerKind; alwaysAsk?: boolean; agentId?: AgentId | null; models?: Settings['models'] };

const runners: Array<{ value: RunnerKind; label: string; hint: string }> = [
  { value: 'steps', label: 'Steps', hint: 'Each step runs as a fresh agent, in the order pipeline.yaml lists them.' },
  { value: 'coordinator', label: 'Coordinator', hint: 'One agent leads and runs each step through the app, as it sees fit.' },
];

const DEFAULT_AGENT = 'default';

/** How the pipeline runs: mode, agent, models, runner and the always-ask gates. Every change saves at once. */
export function PipelineSettings({
  pipeline,
  running,
  onPipeline,
  onRemoved,
}: {
  pipeline: PipelineDetail;
  running: boolean;
  onPipeline: (pipeline: PipelineDetail) => void;
  onRemoved: () => void;
}) {
  const [saving, setSaving] = useState<keyof Change | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [optimizing, setOptimizing] = useState<'sending' | 'sent' | null>(null);
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  const settings = pipeline.settings;
  const bothRunners = pipeline.hasManifest && pipeline.steps.length > 0;

  useEffect(() => {
    const stop = listen((event) => {
      if (event.name === 'agents.changed') setAgents(event.payload);
    });
    call('agents.list', {}).then(setAgents, () => setAgents([]));
    return stop;
  }, []);

  const save = async (change: Change) => {
    const key = Object.keys(change)[0] as keyof Change;
    setSaving(key);
    setError(null);
    try {
      onPipeline(await call('pipelines.update', { pipelineId: pipeline.id, ...change }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(null);
    }
  };

  const optimize = async () => {
    setOptimizing('sending');
    setError(null);
    try {
      await call('pipelines.optimize', { pipelineId: pipeline.id });
      setOptimizing('sent');
    } catch (cause) {
      setError(`Couldn't start: ${errorMessage(cause)}`);
      setOptimizing(null);
    }
  };

  const defaultAgent = agents?.find((agent) => agent.isDefault);
  const installed = (agents ?? []).filter((agent) => agent.installed);

  return (
    <div className="flex flex-col gap-6 px-4 pt-4 pb-8">
      {running && <p className="text-caption text-fg-tertiary">A run is going. Changes apply from the next run.</p>}
      {error && <Notice tone="failed">{error}</Notice>}

      <Setting title="Mode" busy={saving === 'mode'}>
        <OptionList
          label="Mode"
          value={settings.mode}
          options={modes}
          disabled={saving !== null}
          onChange={(mode) => void save({ mode })}
        />
      </Setting>

      <Setting title="Agent" busy={saving === 'agentId'} htmlFor="pipeline-agent">
        <AgentPicker
          value={settings.agentId}
          defaultName={defaultAgent?.name ?? null}
          agents={installed}
          loading={agents === null}
          disabled={saving !== null}
          onChange={(agentId) => void save({ agentId })}
        />
        <p className="mt-1.5 text-caption text-fg-tertiary">Automatic picks run on this agent. A model pick below, or in Settings → Models, wins over it.</p>
      </Setting>

      <Setting title="Models" busy={saving === 'models'}>
        <PipelineModels
          settings={settings}
          agents={agents}
          disabled={saving !== null}
          onChange={(models) => void save({ models })}
        />
      </Setting>

      <Setting title="Runner" busy={saving === 'runner'}>
        {bothRunners ? (
          <OptionList
            label="Runner"
            value={settings.runner}
            options={runners}
            disabled={saving !== null}
            onChange={(runner) => void save({ runner })}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-body text-fg-secondary">
              {pipeline.hasManifest
                ? 'Runs with a coordinator, because pipeline.yaml lists no steps.'
                : 'Runs with a coordinator: one agent leads and runs each step through the app, because this pipeline has no pipeline.yaml.'}
            </p>
            {!pipeline.hasManifest && (
              <div className="flex flex-col items-start gap-2">
                <LoadingButton size="sm" loading={optimizing === 'sending'} disabled={optimizing === 'sent'} onClick={() => void optimize()}>
                  <ListTree strokeWidth={1.75} aria-hidden />
                  Optimize into steps
                </LoadingButton>
                <p className="text-caption text-fg-tertiary" aria-live="polite">
                  {optimizing === 'sent'
                    ? 'The agent is writing pipeline.yaml in the chat. Steps appear here once it loads.'
                    : 'Asks the agent to write a pipeline.yaml, so runs go step by step with known costs.'}
                </p>
              </div>
            )}
          </div>
        )}
      </Setting>

      <Setting title="Always ask" busy={saving === 'alwaysAsk'}>
        <div className="flex items-start justify-between gap-4">
          <label htmlFor="pipeline-always-ask" className="text-body text-fg-secondary">
            Wait for your approval before a step spends money, publishes, sends or deletes.
          </label>
          <Switch
            id="pipeline-always-ask"
            className="mt-0.5"
            checked={settings.alwaysAsk}
            disabled={saving !== null}
            onCheckedChange={(alwaysAsk) => void save({ alwaysAsk })}
          />
        </div>
        {!settings.alwaysAsk && (
          <Notice icon={TriangleAlert} className="mt-2">
            Steps that spend money, publish, send or delete run without asking you first, on every agent and in every mode.
            Approval gates still wait.
          </Notice>
        )}
      </Setting>

      <Setting title="Rules">
        <RulesSection pipelineId={pipeline.id} />
      </Setting>

      {pipeline.source && <SourceSection pipeline={pipeline} source={pipeline.source} running={running} onPipeline={onPipeline} />}

      <Setting title="Folder">
        <p className="font-mono text-caption text-fg-secondary [overflow-wrap:anywhere] select-text">{pipeline.folder}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void call('files.reveal', { path: pipeline.folder }).catch((cause: unknown) => setError(errorMessage(cause)))}>
            <FolderOpen strokeWidth={1.75} aria-hidden />
            {platform === 'darwin' ? 'Show in Finder' : platform === 'win32' ? 'Show in Explorer' : 'Show folder'}
          </Button>
          <RemovePipeline pipeline={pipeline} onRemoved={onRemoved} />
        </div>
      </Setting>
    </div>
  );
}

function Setting({ title, busy, htmlFor, children }: { title: string; busy?: boolean; htmlFor?: string; children: ReactNode }) {
  return (
    <section className="min-w-0" aria-busy={busy || undefined}>
      {htmlFor ? (
        <Label htmlFor={htmlFor} className="mb-2 block">
          {title}
        </Label>
      ) : (
        <h3 className="mb-2 text-label text-fg">{title}</h3>
      )}
      {children}
    </section>
  );
}

/** One of a few options, each with a line on what it means. The chosen one shows a check at its end. */
function OptionList<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; hint: string }>;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <RadioGroup.Root
      aria-label={label}
      value={value}
      disabled={disabled}
      onValueChange={(next) => next !== value && onChange(next as T)}
      className="flex flex-col gap-1.5"
    >
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          aria-describedby={`${id}-${option.value}`}
          className="flex w-full min-w-0 items-start gap-3 rounded-sm border border-border px-3 py-2 text-left transition-colors duration-120 ease-out enabled:hover:bg-bg-muted data-[state=checked]:border-border-strong data-[state=checked]:bg-bg-emphasis"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-body text-fg">{option.label}</span>
            <span id={`${id}-${option.value}`} className="block text-caption text-fg-secondary">
              {option.hint}
            </span>
          </span>
          <Check
            className={cn('mt-0.5 size-4 shrink-0 text-fg transition-opacity duration-120 ease-out', option.value !== value && 'opacity-0')}
            strokeWidth={1.75}
            aria-hidden
          />
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}

function AgentPicker({
  value,
  defaultName,
  agents,
  loading,
  disabled,
  onChange,
}: {
  value: AgentId | null;
  defaultName: string | null;
  agents: AgentInfo[];
  loading: boolean;
  disabled: boolean;
  onChange: (agentId: AgentId | null) => void;
}) {
  const instant = useInstant();
  // A pipeline set to an agent that's no longer installed still shows it, so the setting never looks blank.
  const listed = value && !agents.some((agent) => agent.id === value) ? [...agents, { id: value, name: `${value} (not installed)` } as AgentInfo] : agents;
  return (
    <Select
      value={value ?? DEFAULT_AGENT}
      disabled={disabled || loading}
      onValueChange={(next) => onChange(next === DEFAULT_AGENT ? null : (next as AgentId))}
    >
      <SelectTrigger id="pipeline-agent" {...instant.trigger}>
        <SelectValue placeholder={loading ? 'Checking your agents' : 'Choose an agent'} />
      </SelectTrigger>
      <SelectContent instant={instant.instant} {...instant.content}>
        <SelectItem value={DEFAULT_AGENT} description="Follows the default you set on the Agents page.">
          Default agent{defaultName ? ` (${defaultName})` : ''}
        </SelectItem>
        {listed.length > 0 && <SelectSeparator />}
        {listed.map((agent) => (
          <SelectItem key={agent.id} value={agent.id}>
            {agent.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const pipelineRows: Array<{ key: Role | 'all'; label: string }> = [
  { key: 'all', label: 'All work' },
  ...roleOrder.map((role) => ({ key: role, label: roleInfo[role].short })),
];

/**
 * This pipeline's model picks (M6b): one for all its work, or one per kind of work. A pick pins that work here, before
 * your picks in Settings → Models. Without one, each row says what it follows. Kept in app data, not in the folder.
 */
function PipelineModels({
  settings,
  agents,
  disabled,
  onChange,
}: {
  settings: Settings;
  agents: AgentInfo[] | null;
  disabled: boolean;
  onChange: (models: Settings['models']) => void;
}) {
  const { models } = useModels();
  const picks = settings.models ?? {};
  const set = (key: Role | 'all', pick: ModelPick | null) => {
    const next = { ...picks };
    if (pick) next[key] = pick;
    else delete next[key];
    onChange(next);
  };
  return (
    <>
      <p className="mb-2.5 text-caption text-fg-tertiary">A pick pins this pipeline’s work of that kind to one model, even near a limit.</p>
      <ul aria-label="Models for this pipeline" className="flex flex-col gap-1.5">
        {pipelineRows.map(({ key, label }) => {
          const pick = picks[key] ?? null;
          const name = pick && agents ? pickName(pick, agents) : null;
          return (
          <li key={key} className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-x-3 gap-y-1">
            <label htmlFor={`pipeline-model-${key}`} className="truncate text-body text-fg-secondary">
              {label}
            </label>
            <ModelPicker
              id={`pipeline-model-${key}`}
              value={picks[key] ?? null}
              onChange={(pick) => set(key, pick)}
              agents={agents}
              autoLabel={inheritedLabel(key, picks, models, agents, settings.agentId)}
              autoHint={key === 'all' ? 'Each kind of work follows its own row' : 'No pick of this pipeline’s own'}
              disabled={disabled || agents === null}
            />
            {name && !name.listed && (
              <p className="col-start-2 text-caption text-fg [overflow-wrap:anywhere]">
                <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-status-failed align-middle" />
                {name.agent} doesn’t list it now. Pick another model, or go back to Automatic.
              </p>
            )}
          </li>
          );
        })}
      </ul>
    </>
  );
}

/** What a row without a pick follows: all work's pick, your pick in Settings, or Automatic. Short: the panel is narrow. */
function inheritedLabel(key: Role | 'all', picks: NonNullable<Settings['models']>, models: ModelsState | null, agents: AgentInfo[] | null, agentId: AgentId | null): string {
  if (key === 'all') return 'Automatic, by kind of work';
  if (picks.all) return `As all work (${pickName(picks.all, agents).model})`;
  const { short, pinned } = roleModelText(key, models, agents, { agentId });
  if (pinned) return `As in Settings (${short})`;
  return short ? `Automatic (${short})` : 'Automatic';
}

function RemovePipeline({ pipeline, onRemoved }: { pipeline: PipelineDetail; onRemoved: () => void }) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instant = useInstant();

  const remove = async () => {
    setRemoving(true);
    setError(null);
    try {
      await call('pipelines.remove', { pipelineId: pipeline.id });
      setOpen(false);
      onRemoved();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setError(null);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button size="sm" className="text-status-failed" {...instant.trigger}>
          <Trash2 strokeWidth={1.75} aria-hidden />
          Remove from Dashagent
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent instant={instant.instant} onEscapeKeyDown={() => instant.setInstant(true)}>
        <AlertDialogTitle>Remove {pipeline.name}?</AlertDialogTitle>
        <AlertDialogDescription>
          It leaves the Pipelines list. Its folder and every file in it stay on disk, so you can add it again later.
        </AlertDialogDescription>
        {error && (
          <Notice tone="failed" className="mt-3">
            Couldn't remove it: {error}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Cancel</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <LoadingButton
              loading={removing}
              className="text-status-failed"
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
            >
              <Trash2 strokeWidth={1.75} aria-hidden />
              Remove pipeline
            </LoadingButton>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
