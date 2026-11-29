import type { ActionSpec, GateKind, SuiteProblem } from '@dashagent/types';
import { Check, Trash2, Zap } from 'lucide-react';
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
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
  Textarea,
} from '@dashagent/ui';
import { useHotkey } from '@/lib/use-hotkey';
import { useDirty, useEditor } from './context';
import { ACTION_NAME, actionChanges, actionFields, actionProblem, newActionFields, type ActionFields } from './definition-ops';
import { InputsEditor, inputProblem } from './inputs-editor';
import { workflowId } from './ops';
import { destructive, Detail, Group, ListHeader, ListRow, ProblemsNotice, SaveBar, TwoPane } from './parts';
import { useDefinition } from './use-definition';

const gateOptions: Array<{ value: GateKind | 'none'; label: string; caption: string }> = [
  { value: 'none', label: 'Never asks', caption: 'Runs as soon as it’s called.' },
  { value: 'approval', label: 'Needs your approval', caption: 'Asks before it runs.' },
  { value: 'money', label: 'Spends money', caption: 'Asks before it runs, and shows its price.' },
  { value: 'publish', label: 'Publishes', caption: 'Asks every time.' },
  { value: 'send', label: 'Sends a message', caption: 'Asks every time.' },
  { value: 'delete', label: 'Deletes', caption: 'Asks every time.' },
];
const gateLabel = (kind: GateKind) => gateOptions.find((option) => option.value === kind)!.label;

/** "Quick · helpers/check.mjs", "Publishes · helpers/publish.mjs", "Tracked · dataforseo · api_request". */
function captionOf(action: ActionSpec): string {
  const how = action.quick ? 'Quick' : action.gate ? gateLabel(action.gate.kind) : 'Tracked';
  const where = action.kind === 'mcp' && action.mcp ? `${action.mcp.server} · ${action.mcp.tool}` : (action.run ?? '');
  return [how, where].filter(Boolean).join(' · ');
}

interface Draft {
  name: string;
  fields: ActionFields;
}

/**
 * Actions (M6d): typed actions, a file of the suite folder or one MCP tool. The list on the left (N adds one), the
 * picked action's fields on the right. Every action is pinned, so saving a new or changed one ends in the save confirm.
 */
export function ActionsSection() {
  const { focus, confirmLeave } = useEditor();
  const { definition, error, retry } = useDefinition();
  const actions = useMemo(() => definition?.actions ?? [], [definition]);
  const [created, setCreated] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<string | null>(focus.target ?? null);
  const [naming, setNaming] = useState<{ instant: boolean } | null>(null);

  useEffect(() => {
    if (!definition) return;
    if (created && actions.some((action) => action.name === created.name)) setCreated(null);
    if (!created && (!selected || !actions.some((action) => action.name === selected))) setSelected(actions[0]?.name ?? null);
  }, [definition, actions, created, selected]);

  const pick = (name: string) => {
    if (name === selected) return;
    confirmLeave(() => {
      if (created && created.name !== name) setCreated(null);
      setSelected(name);
    });
  };
  const startNew = (instant: boolean) => confirmLeave(() => setNaming({ instant }));
  useHotkey('n', () => startNew(true), { enabled: naming === null && definition !== null });
  const onCreate = (draft: Draft) => {
    setCreated(draft);
    setSelected(draft.name);
    setNaming(null);
  };
  const dialog = <NewAction state={naming} taken={actions.map((action) => action.name)} onClose={() => setNaming(null)} onCreate={onCreate} />;

  if (!definition) return <Loading error={error} retry={retry} />;

  if (actions.length === 0 && !created) {
    return (
      <>
        <EmptyState
          icon={Zap}
          title="No actions yet"
          className="h-full items-center"
          action={
            <Button variant="primary" onClick={() => startNew(false)}>
              New action
              <Kbd variant="inherit">N</Kbd>
            </Button>
          }
        >
          An action runs a script from this suite or one MCP tool, with typed inputs. The dashboard, the agents, the chat and schedules all call it the same way.
        </EmptyState>
        {dialog}
      </>
    );
  }

  const current = actions.find((action) => action.name === selected) ?? null;
  const servers = definition.mcp.map((server) => server.name);
  const list = (
    <>
      <ListHeader label="Actions" count={actions.length} action="New action" onAdd={() => startNew(false)} />
      <div className="flex flex-col gap-0.5">
        {actions.map((action) => (
          <ListRow key={action.name} selected={action.name === selected} onClick={() => pick(action.name)} title={action.title} caption={captionOf(action)} />
        ))}
        {created && !actions.some((action) => action.name === created.name) && (
          <ListRow selected={created.name === selected} onClick={() => pick(created.name)} title={created.fields.title} caption="New · not saved yet" />
        )}
      </div>
    </>
  );

  return (
    <>
      <TwoPane label="Actions" list={list}>
        {created && created.name === selected ? (
          <ActionEditor
            key={`new-${created.name}`}
            original={null}
            initial={created}
            servers={servers}
            onDiscardNew={() => {
              setCreated(null);
              setSelected(actions[0]?.name ?? null);
            }}
          />
        ) : current ? (
          <ActionEditor key={current.name} original={current} initial={null} servers={servers} />
        ) : null}
      </TwoPane>
      {dialog}
    </>
  );
}

export function Loading({ error, retry }: { error: string | null; retry: () => void }) {
  if (error) {
    return (
      <Detail>
        <Notice tone="failed" action={<Button size="sm" onClick={retry}>Try again</Button>}>
          Couldn’t read this suite’s definition: {error}
        </Notice>
      </Detail>
    );
  }
  return (
    <div aria-busy aria-label="Loading" className="grid h-full grid-cols-[240px_minmax(0,1fr)]">
      <div className="flex flex-col gap-2 border-r border-border px-4 py-4">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
      <div className="flex flex-col gap-3 px-6 pt-5">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-8 w-full max-w-[480px]" />
        <Skeleton className="h-8 w-full max-w-[480px]" />
      </div>
    </div>
  );
}

function ActionEditor({ original, initial, servers, onDiscardNew }: { original: ActionSpec | null; initial: Draft | null; servers: string[]; onDiscardNew?: () => void }) {
  const { suite, save, saving, go } = useEditor();
  const fresh = useMemo<Draft>(() => (original ? { name: original.name, fields: actionFields(original) } : initial!), [original, initial]);
  const [draft, setDraft] = useState<Draft>(fresh);
  const [base, setBase] = useState(fresh);
  if (base !== fresh) {
    setBase(fresh);
    setDraft(fresh);
  }
  const [problems, setProblems] = useState<SuiteProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const isNew = original === null;
  const fields = draft.fields;
  const changes = useMemo(() => actionChanges(original ? actionFields(original) : null, fields), [original, fields]);
  const dirty = isNew || changes !== null;
  useDirty('action', dirty);
  const set = (change: Partial<ActionFields>) => setDraft((current) => ({ ...current, fields: { ...current.fields, ...change } }));

  const inputsBroken = fields.inputs.some((field) => inputProblem(field, fields.inputs) !== null);
  const blocked = actionProblem(fields) ?? (inputsBroken ? 'Fix the inputs marked below.' : null);
  const declaredKeys = suite.declares.keys;
  const gated = fields.gate !== 'none';

  const submit = async () => {
    setTried(true);
    setProblems(null);
    setError(null);
    if (blocked || !changes) return;
    const result = await save([{ op: 'action.set', name: draft.name, action: changes }]);
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setError(result.error);
  };
  const discard = () => {
    setProblems(null);
    setError(null);
    setTried(false);
    if (isNew) onDiscardNew?.();
    else setDraft(fresh);
  };
  const id = (part: string) => `action-${draft.name}-${part}`;

  return (
    <>
      <Detail>
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="line-clamp-2 text-title text-fg [overflow-wrap:anywhere]" title={fields.title}>
              {fields.title || 'Untitled action'}
            </h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-fg-tertiary">
              <span className="font-mono">action_{draft.name}</span>
              <span>{isNew ? 'Not saved yet' : 'Agents call it by this name.'}</span>
            </p>
          </div>
          {!isNew && <DeleteAction action={original!} />}
        </header>

        <ProblemsNotice problems={problems} error={error} className="mt-4" onOpen={(problem) => go({ section: 'files', target: problem.file })} />
        {tried && blocked && (
          <Notice tone="failed" className="mt-4">
            {blocked}
          </Notice>
        )}

        <Group title="Details" className="mt-6">
          <div className="flex flex-col gap-4">
            <Field id={id('title')} label="Title" hint="The button’s label, in your field’s words.">
              <Input id={id('title')} value={fields.title} maxLength={100} invalid={tried && !fields.title.trim()} onChange={(event) => set({ title: event.target.value })} />
            </Field>
            <Field id={id('description')} label="Description" aside="Optional">
              <Textarea id={id('description')} value={fields.description} maxLength={500} className="min-h-16" onChange={(event) => set({ description: event.target.value })} />
            </Field>
          </div>
        </Group>

        <Group title="What it runs">
          <Segmented
            aria-label="What it runs"
            className="self-start"
            value={fields.kind}
            onValueChange={(kind) => set({ kind })}
            options={[
              { value: 'script', label: 'Runs a file' },
              { value: 'mcp', label: 'Calls an MCP tool' },
            ]}
          />
          {fields.kind === 'script' ? (
            <div className="mt-4 flex flex-col gap-4">
              <Field id={id('run')} label="File" hint="Any file in the suite folder, in any language.">
                <Input id={id('run')} className="font-mono" value={fields.run} placeholder="helpers/check.mjs" invalid={tried && !fields.run.trim()} onChange={(event) => set({ run: event.target.value })} />
              </Field>
              <Field id={id('args')} label="Arguments" aside="Optional" hint="One per line. {{inputs.slug}} and {{record.field}} are filled in when it runs.">
                <Textarea id={id('args')} className="min-h-16 font-mono text-mono" value={fields.args} placeholder="posts/{{inputs.slug}}" onChange={(event) => set({ args: event.target.value })} />
              </Field>
            </div>
          ) : (
            <div className="mt-4 flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-4">
                <Field id={id('server')} label="Server" hint={servers.length === 0 ? 'Declare a server under mcp: in suite.yaml first.' : undefined}>
                  <Select value={fields.server || undefined} disabled={servers.length === 0} onValueChange={(server) => set({ server })}>
                    <SelectTrigger id={id('server')} className="font-mono" invalid={tried && !fields.server}>
                      <SelectValue placeholder="Pick a server" />
                    </SelectTrigger>
                    <SelectContent>
                      {[...new Set([...servers, ...(fields.server ? [fields.server] : [])])].map((server) => (
                        <SelectItem key={server} value={server} className="font-mono">
                          {server}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field id={id('tool')} label="Tool">
                  <Input id={id('tool')} className="font-mono" value={fields.tool} placeholder="api_request" invalid={tried && !fields.tool.trim()} onChange={(event) => set({ tool: event.target.value })} />
                </Field>
              </div>
              <Field id={id('mcp-args')} label="Arguments" aside="Optional" hint="A JSON object. Text values may hold {{inputs.keyword}}.">
                <Textarea id={id('mcp-args')} className="min-h-20 font-mono text-mono" value={fields.mcpArgs} placeholder={'{ "keyword": "{{inputs.keyword}}" }'} onChange={(event) => set({ mcpArgs: event.target.value })} />
              </Field>
            </div>
          )}
        </Group>

        <Group title="Inputs" aside={<span className="text-caption text-fg-tertiary">A form, a row’s fields, or the agent’s arguments</span>}>
          <InputsEditor fields={fields.inputs} idPrefix={id('inputs')} onChange={(inputs) => set({ inputs })} />
        </Group>

        <Group title="When it asks">
          <div className="flex flex-col gap-5">
            <div className="flex items-start justify-between gap-6">
              <div className="min-w-0">
                <label htmlFor={id('quick')} className="text-label text-fg">
                  Quick
                </label>
                <p className="text-caption text-fg-tertiary">
                  {gated ? 'A gated action is always tracked, so it can be undone from History.' : 'Answers inline and leaves no trace: no run, History or undo.'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-caption text-fg-secondary">{fields.quick ? 'On' : 'Off'}</span>
                <Switch id={id('quick')} checked={fields.quick} disabled={gated} onCheckedChange={(quick) => set({ quick })} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field id={id('gate')} label="Gate" hint={gateOptions.find((option) => option.value === fields.gate)?.caption}>
                <Select value={fields.gate} onValueChange={(gate) => set({ gate: gate as ActionFields['gate'], ...(gate !== 'none' ? { quick: false } : {}) })}>
                  <SelectTrigger id={id('gate')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {gateOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {gated && (
                <Field id={id('gate-label')} label="What you approve" aside="Optional" hint="In your field’s words, as the approval card says it.">
                  <Input id={id('gate-label')} value={fields.gateLabel} maxLength={200} placeholder="Publish the post" onChange={(event) => set({ gateLabel: event.target.value })} />
                </Field>
              )}
            </div>
            <div>
              <p className="text-label text-fg">Keys</p>
              <p className="mb-2 text-caption text-fg-tertiary">
                {declaredKeys.length === 0 ? 'This suite declares no keys.' : gated ? 'Only this action gets the ones you tick, after its gate.' : 'It gets the ones you tick when it runs.'}
              </p>
              {declaredKeys.length > 0 && (
                <div role="group" aria-label="Keys" className="flex flex-wrap gap-1.5">
                  {declaredKeys.map((key) => {
                    const on = fields.keys.includes(key.name);
                    return (
                      <button
                        key={key.name}
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        title={key.title}
                        onClick={() => set({ keys: on ? fields.keys.filter((name) => name !== key.name) : [...fields.keys, key.name] })}
                        className={cn(
                          'flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-xs border px-2 font-mono text-caption transition-colors duration-120 ease-out',
                          on ? 'border-border-strong bg-bg-emphasis text-fg' : 'border-border text-fg-secondary hover:bg-bg-muted hover:text-fg',
                        )}
                      >
                        <Check className={cn('size-3.5 shrink-0', !on && 'hidden')} strokeWidth={1.75} aria-hidden />
                        <span className="truncate">{key.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <Field id={id('timeout')} label="Time limit" aside="Optional" hint="Seconds. It stops after 600 when left blank." className="max-w-[220px]">
              <Input id={id('timeout')} inputMode="numeric" className="tabular-nums" value={fields.timeout} placeholder="600" onChange={(event) => set({ timeout: event.target.value.replace(/[^\d]/g, '') })} />
            </Field>
          </div>
        </Group>
      </Detail>
      <SaveBar dirty={dirty} saving={saving} onSave={() => void submit()} onDiscard={discard} label={isNew ? 'New action, not saved' : 'Unsaved changes'} />
    </>
  );
}

function DeleteAction({ action }: { action: ActionSpec }) {
  const { save } = useEditor();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setError(null);
    const result = await save([{ op: 'action.remove', name: action.name }]);
    setBusy(false);
    if (result.status === 'applied' || result.status === 'cancelled') setOpen(false);
    if (result.status === 'refused') setError(result.problems.map((p) => p.message).join(' '));
    if (result.status === 'failed') setError(result.error);
  };
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setError(null);
      }}
    >
      <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setOpen(true)}>
        <Trash2 strokeWidth={1.75} aria-hidden />
        Delete
      </Button>
      <AlertDialogContent>
        <AlertDialogTitle className="[overflow-wrap:anywhere]">Delete “{action.title}”?</AlertDialogTitle>
        <AlertDialogDescription>
          It goes from suite.yaml{action.run ? `; ${action.run} stays in the folder` : ''}. Buttons, agents and schedules that call it stop working until you add it back. You can undo this from Changes.
        </AlertDialogDescription>
        {error && (
          <Notice tone="failed" className="mt-3">
            {error}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Keep it</Button>
          </AlertDialogCancel>
          <LoadingButton loading={busy} className={destructive} onClick={() => void remove()}>
            Delete action
          </LoadingButton>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Names a new action. It opens as a draft; nothing is written until Save. */
function NewAction({ state, taken, onClose, onCreate }: { state: { instant: boolean } | null; taken: string[]; onClose: () => void; onCreate: (draft: Draft) => void }) {
  const [title, setTitle] = useState('');
  const [name, setName] = useState('');
  const [edited, setEdited] = useState(false);
  const [tried, setTried] = useState(false);
  const shown = edited ? name : workflowId(title || 'action', taken);
  const nameProblem = !ACTION_NAME.test(shown) ? 'Lowercase letters, digits and -, starting with a letter.' : taken.includes(shown) ? 'Another action has this name.' : null;
  const titleProblem = title.trim() ? null : 'Give it a title.';

  const create = () => {
    setTried(true);
    if (nameProblem || titleProblem) return;
    onCreate({ name: shown, fields: newActionFields(title.trim()) });
    setTitle('');
    setName('');
    setEdited(false);
    setTried(false);
  };

  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent instant={state?.instant} className="p-6">
        <DialogTitle>New action</DialogTitle>
        <DialogDescription className="mt-1">It opens as a draft. Say what it runs, then save.</DialogDescription>
        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <Field id="new-action-title" label="Title" error={tried ? titleProblem : null}>
            <Input id="new-action-title" autoFocus value={title} maxLength={100} invalid={tried && titleProblem !== null} onChange={(event) => setTitle(event.target.value)} placeholder="Check post" />
          </Field>
          <Field id="new-action-name" label="Name" hint="Agents call it as action_<name>." error={tried ? nameProblem : null}>
            <Input
              id="new-action-name"
              className="font-mono"
              value={shown}
              invalid={tried && nameProblem !== null}
              onChange={(event) => {
                setEdited(true);
                setName(event.target.value.trim());
              }}
            />
          </Field>
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create draft
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
