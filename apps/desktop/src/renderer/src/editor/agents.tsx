import type { AgentDetail, GateSpec, PipelineDetail, PipelineProblem } from '@dashagent/types';
import { Bot, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  EmptyState,
  Field,
  Input,
  Kbd,
  LoadingButton,
  Notice,
  Skeleton,
  Textarea,
} from '@dashagent/ui';
import { pickName, roleInfo } from '@/agents/models';
import { call, errorMessage } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { Code } from './code';
import { useDirty, useEditor } from './context';
import { AGENT_NAME } from './ops';
import { destructive, Detail, Group, ListHeader, ListRow, ProblemsNotice, SaveBar, TwoPane } from './parts';
import { TargetModel, useEditorModels, type EditorModels } from './models';
import { GateBadge } from './steps';

/** The gates an agent runs behind: its own policy in `agents:`, and any step's gate that runs it. */
function gatesOf(pipeline: PipelineDetail, name: string): GateSpec[] {
  const gates: GateSpec[] = [];
  const policy = pipeline.declares.agentPolicies?.find((p) => p.agent === name)?.gate;
  if (policy) gates.push(policy);
  for (const workflow of pipeline.workflows ?? []) {
    for (const step of workflow.steps) if (!step.script && step.agent === name && step.gate) gates.push(step.gate);
  }
  const seen = new Set<string>();
  return gates.filter((gate) => {
    const key = `${gate.kind}-${gate.label}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** "Used by 2", "Not used", for the list: the workflows whose steps or subagent list name it. */
function usesOf(pipeline: PipelineDetail, name: string): string {
  const count = (pipeline.workflows ?? []).filter((w) => (w.kind === 'free' ? w.agents.includes(name) : w.steps.some((s) => !s.script && s.agent === name))).length;
  return count === 0 ? 'Not used' : `Used by ${count}`;
}

/**
 * Agents: every `agents/<name>.md`, with its description, model, gates and the workflows that use it. Its front matter
 * (description) and instructions save as one change; its model pin saves at once, in the app (M6b), and its `tier:`
 * stays as written. Delete is refused while a workflow uses the agent; the reason shows in the confirm.
 */
export function AgentsSection() {
  const { pipeline, focus, confirmLeave } = useEditor();
  const agents = pipeline.agents;
  const [selected, setSelected] = useState<string | null>(focus.target ?? agents[0]?.name ?? null);
  const [creating, setCreating] = useState<{ instant: boolean } | null>(null);
  const models = useEditorModels(pipeline);
  const modelOf = (name: string) => {
    const item = models.find({ kind: 'agent', agent: name });
    if (item?.pick) return pickName(item.pick, models.agents).model;
    return item?.route?.modelLabel ?? null;
  };

  useEffect(() => {
    if (selected && !agents.some((a) => a.name === selected)) setSelected(agents[0]?.name ?? null);
  }, [agents, selected]);

  const startNew = (instant: boolean) => confirmLeave(() => setCreating({ instant }));
  useHotkey('n', () => startNew(true), { enabled: creating === null });
  const created = (name: string) => {
    setCreating(null);
    setSelected(name);
  };

  if (agents.length === 0) {
    return (
      <>
        <EmptyState
          icon={Bot}
          title="No agents yet"
          className="h-full items-center"
          action={
            <Button variant="primary" onClick={() => startNew(false)}>
              New agent
              <Kbd variant="inherit">N</Kbd>
            </Button>
          }
        >
          An agent is a file in agents/ with its instructions. Steps hand their work to one; free workflows choose among them.
        </EmptyState>
        <NewAgent state={creating} taken={[]} onClose={() => setCreating(null)} onCreated={created} />
      </>
    );
  }

  return (
    <>
      <TwoPane
        label="Agents"
        list={
          <>
            <ListHeader label="Agents" count={agents.length} action="New agent" onAdd={() => startNew(false)} />
            <div className="flex flex-col gap-0.5">
              {agents.map((agent) => (
                <ListRow
                  key={agent.name}
                  selected={agent.name === selected}
                  onClick={() => agent.name !== selected && confirmLeave(() => setSelected(agent.name))}
                  title={agent.name}
                  caption={[usesOf(pipeline, agent.name), modelOf(agent.name), agent.description].filter(Boolean).join(' · ')}
                  aside={gatesOf(pipeline, agent.name).length > 0 ? <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-label="Gated" /> : null}
                />
              ))}
            </div>
          </>
        }
      >
        {selected && <AgentEditor key={selected} name={selected} models={models} />}
      </TwoPane>
      <NewAgent state={creating} taken={agents.map((a) => a.name)} onClose={() => setCreating(null)} onCreated={created} />
    </>
  );
}

interface Draft {
  description: string;
  instructions: string;
}

function AgentEditor({ name, models }: { name: string; models: EditorModels }) {
  const { pipeline, save, saving, go } = useEditor();
  const [detail, setDetail] = useState<AgentDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [base, setBase] = useState<AgentDetail | null>(null);
  const [problems, setProblems] = useState<PipelineProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Read again after every save (the pipeline object changes then).
  useEffect(() => {
    let live = true;
    setLoadError(null);
    call('pipelines.agent', { pipelineId: pipeline.id, name }).then(
      (next) => live && setDetail(next),
      (cause: unknown) => live && setLoadError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [pipeline, name, attempt]);

  if (detail !== base) {
    setBase(detail);
    if (detail) setDraft({ description: detail.description ?? '', instructions: detail.instructions });
  }

  const changes = useMemo(() => {
    if (!detail || !draft) return null;
    const agent: { description?: string | null; instructions?: string } = {};
    if (draft.description !== (detail.description ?? '')) agent.description = draft.description.trim() || null;
    if (draft.instructions !== detail.instructions) agent.instructions = draft.instructions;
    return Object.keys(agent).length > 0 ? agent : null;
  }, [detail, draft]);
  useDirty('agent', changes !== null);

  if (!detail || !draft) {
    return (
      <Detail>
        {loadError ? (
          <Notice tone="failed" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
            Couldn’t read agents/{name}.md: {loadError}
          </Notice>
        ) : (
          <div aria-busy aria-label="Loading the agent" className="flex flex-col gap-3">
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-3.5 w-64" />
            <Skeleton className="mt-6 h-8 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        )}
      </Detail>
    );
  }

  const workflows = pipeline.workflows ?? [];
  const usedBy = detail.usedBy.map((id) => workflows.find((w) => w.id === id)?.title ?? id);
  const gates = gatesOf(pipeline, name);
  const submit = async () => {
    if (!changes) return;
    setProblems(null);
    setError(null);
    const result = await save([{ op: 'agent.set', name, agent: changes }]);
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setError(result.error);
  };

  return (
    <>
      <Detail>
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="truncate text-title text-fg" title={name}>
              {name}
            </h2>
            <p className="mt-1 truncate font-mono text-caption text-fg-tertiary" title={detail.file}>
              {detail.file}
            </p>
          </div>
          <DeleteAgent name={name} usedBy={usedBy} />
        </header>

        <div className="mt-4 flex flex-col gap-1.5 text-caption text-fg-secondary">
          <p className="[overflow-wrap:anywhere]">
            {usedBy.length > 0 ? (
              <>
                <span className="text-fg-tertiary">Used by </span>
                {usedBy.join(', ')}
              </>
            ) : (
              <span className="text-fg-tertiary">No workflow names it yet. Free workflows without a subagent list may still use it.</span>
            )}
          </p>
          {gates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-fg-tertiary">Runs behind</span>
              {gates.map((gate, index) => (
                <GateBadge key={index} gate={gate} />
              ))}
            </div>
          )}
        </div>

        <ProblemsNotice problems={problems} error={error} className="mt-4" onOpen={(problem) => go({ section: 'files', target: problem.file })} />

        <Group title="Front matter" className="mt-8">
          <Field id="agent-description" label="Description" hint="What it’s for. Steps show it as their title." aside="Optional">
            <Input id="agent-description" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
          </Field>
        </Group>

        <AgentModel name={name} models={models} />

        <Group title="Instructions">
          <Code
            docKey={`agent-${name}`}
            value={draft.instructions}
            onChange={(instructions) => setDraft((current) => (current ? { ...current, instructions } : current))}
            language="markdown"
            label={`${name}’s instructions`}
            lineNumbers={false}
            grow
            minHeight={280}
            placeholder="What this agent does, step by step."
          />
        </Group>
      </Detail>
      <SaveBar
        dirty={changes !== null}
        saving={saving}
        onSave={() => void submit()}
        onDiscard={() => {
          setProblems(null);
          setError(null);
          setDraft({ description: detail.description ?? '', instructions: detail.instructions });
        }}
      />
    </>
  );
}

/** Where this subagent runs, wherever a step or free workflow uses it, and your pick for it. Saves at once. */
function AgentModel({ name, models }: { name: string; models: EditorModels }) {
  const target = { kind: 'agent', agent: name } as const;
  const item = models.find(target);
  const route = item?.route ?? null;
  const status = item?.pick
    ? 'Your pick: wherever it runs, it uses this model, even near a limit.'
    : route
      ? `Automatic: ${route.reason}.`
      : 'Automatic.';
  return (
    <Group title="Model" aside={<span className="text-caption text-fg-tertiary">Kept in the app, not in its file</span>}>
      <div className="flex max-w-[480px] flex-col gap-1.5">
        <TargetModel models={models} target={target} name={name} variant="field" id="agent-model" />
        <p className="text-caption text-fg-tertiary [overflow-wrap:anywhere]" aria-live="polite">
          {route && <span className="text-fg-secondary">{roleInfo[route.role].label} · </span>}
          {status}
        </p>
        {models.error && (
          <Notice tone="failed" className="mt-1">
            Couldn’t change the model: {models.error}
          </Notice>
        )}
      </div>
    </Group>
  );
}

function DeleteAgent({ name, usedBy }: { name: string; usedBy: string[] }) {
  const { save } = useEditor();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setRefusal(null);
    const result = await save([{ op: 'agent.remove', name }]);
    setBusy(false);
    if (result.status === 'applied' || result.status === 'cancelled') setOpen(false);
    if (result.status === 'refused') setRefusal(result.problems.map((p) => p.message).join(' '));
    if (result.status === 'failed') setRefusal(result.error);
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setRefusal(null);
      }}
    >
      <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setOpen(true)}>
        <Trash2 strokeWidth={1.75} aria-hidden />
        Delete
      </Button>
      <AlertDialogContent>
        <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
        <AlertDialogDescription>
          {usedBy.length > 0
            ? `${usedBy.join(', ')} ${usedBy.length === 1 ? 'uses' : 'use'} it, so the pipeline refuses this until it’s out of their steps and subagents.`
            : `agents/${name}.md is deleted. You can undo this from Changes.`}
        </AlertDialogDescription>
        {refusal && (
          <Notice tone="failed" className="mt-3">
            Not deleted: {refusal}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Keep it</Button>
          </AlertDialogCancel>
          <LoadingButton loading={busy} className={destructive} onClick={() => void remove()}>
            Delete agent
          </LoadingButton>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function NewAgent({ state, taken, onClose, onCreated }: { state: { instant: boolean } | null; taken: string[]; onClose: () => void; onCreated: (name: string) => void }) {
  const { save, saving } = useEditor();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [tried, setTried] = useState(false);
  const [problems, setProblems] = useState<PipelineProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nameProblem = !AGENT_NAME.test(name)
    ? 'Use letters, digits, - and _, starting with a letter or digit.'
    : taken.some((t) => t.toLowerCase() === name.toLowerCase())
      ? 'There’s already an agent with this name.'
      : null;
  const instructionsProblem = instructions.trim() ? null : 'Say what the agent does.';

  const reset = () => {
    setName('');
    setDescription('');
    setInstructions('');
    setTried(false);
    setProblems(null);
    setError(null);
  };
  const create = async () => {
    setTried(true);
    setProblems(null);
    setError(null);
    if (nameProblem || instructionsProblem) return;
    const result = await save([{ op: 'agent.set', name, agent: { description: description.trim() || null, instructions } }]);
    if (result.status === 'applied') {
      reset();
      onCreated(name);
    }
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setError(result.error);
  };

  return (
    <Dialog
      open={state !== null}
      onOpenChange={(open) => {
        if (!open) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent instant={state?.instant} className="max-w-[560px] p-6">
        <DialogTitle>New agent</DialogTitle>
        <DialogDescription className="mt-1">Saved as agents/{name || '<name>'}.md, as one change you can undo.</DialogDescription>
        <form
          className="mt-5 flex min-h-0 flex-col gap-4 overflow-y-auto"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <Field id="new-agent-name" label="Name" hint="Pick its model once it’s created." error={tried ? nameProblem : null}>
            <Input id="new-agent-name" autoFocus className="font-mono" value={name} invalid={tried && nameProblem !== null} onChange={(event) => setName(event.target.value.trim())} placeholder="link-checker" />
          </Field>
          <Field id="new-agent-description" label="Description" aside="Optional">
            <Input id="new-agent-description" value={description} onChange={(event) => setDescription(event.target.value)} />
          </Field>
          <Field id="new-agent-instructions" label="Instructions" error={tried ? instructionsProblem : null}>
            <Textarea
              id="new-agent-instructions"
              className="min-h-36 font-mono text-mono"
              value={instructions}
              invalid={tried && instructionsProblem !== null}
              onChange={(event) => setInstructions(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void create();
                }
              }}
            />
          </Field>
          <ProblemsNotice problems={problems} error={error} />
          <div className="mt-1 flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                reset();
                onClose();
              }}
            >
              Cancel
            </Button>
            <LoadingButton type="submit" variant="primary" loading={saving}>
              Create agent
            </LoadingButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
