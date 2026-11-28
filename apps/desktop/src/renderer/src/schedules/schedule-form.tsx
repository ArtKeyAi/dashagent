import {
  DEFAULT_WORKFLOW,
  type DeclaredCollection,
  type InputField,
  type InputValues,
  type PipelineDetail,
  type PipelineId,
  type PipelineSummary,
  type RecordLink,
  type RecordRow,
  type Schedule,
  type SchedulePreview,
} from '@dashagent/types';
import { CalendarX2, ChevronRight } from 'lucide-react';
import { ToggleGroup } from 'radix-ui';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  Button,
  cn,
  Combobox,
  type ComboboxOption,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  Kbd,
  Label,
  LoadingButton,
  formatCount,
  Notice,
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useInstant,
} from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { leadField, recordValue } from '@/pipelines/describe';
import { fillFromRow, initialDraft, summarize, toValues, validate, type Draft } from '@/pipelines/inputs';
import { InputsForm } from '@/pipelines/inputs-form';
import { dayName, defaultWhen, fromCron, presets, toCron, whenError, type Preset, type When } from './cron';
import { formatFire } from './describe';

/** What the form opens on: a new schedule (prefilled from the Run tab, or picked here), or one to edit. */
export type ScheduleDraft =
  | {
      kind: 'new';
      /** Fixed when opened from a pipeline; picked in the form otherwise. */
      pipelineId?: PipelineId;
      workflow?: string;
      /** The Run tab's current inputs. */
      inputs?: InputValues;
      record?: RecordLink | null;
    }
  | { kind: 'edit'; schedule: Schedule };

/** What fills the inputs: values set in the form, or a data row's fields. */
type Source = 'inputs' | 'row';

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const modKey = platform === 'darwin' ? '⌘' : 'Ctrl';
/** Monday first, as calendars here read. */
const week = [1, 2, 3, 4, 5, 6, 0];

/**
 * The schedule form, in a dialog: what runs (the pipeline, the workflow and its inputs, typed or filled from a data row
 * its runs are linked to), when (presets, each composed
 * into a 5-field cron, or a cron of your own), the next three fire times live from `schedules.preview`, Skip approval
 * (only on schedules you make) and On. Save is the dialog's primary action (Ctrl+Enter).
 */
export function ScheduleForm({
  draft,
  instant,
  onClose,
  onSaved,
}: {
  /** Null while closed. */
  draft: ScheduleDraft | null;
  /** Opened from the keyboard: appear at once. */
  instant?: boolean;
  onClose: () => void;
  onSaved?: (schedule: Schedule) => void;
}) {
  // The last draft stays while the dialog animates out.
  const [shown, setShown] = useState(draft);
  useEffect(() => {
    if (draft) setShown(draft);
  }, [draft]);
  const [key, setKey] = useState(0);
  useEffect(() => {
    if (draft) setKey((n) => n + 1);
  }, [draft]);

  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent instant={instant} className="max-w-[520px]">
        {shown && <FormBody key={key} draft={shown} onClose={onClose} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

function FormBody({ draft, onClose, onSaved }: { draft: ScheduleDraft; onClose: () => void; onSaved?: (schedule: Schedule) => void }) {
  const id = useId();
  const editing = draft.kind === 'edit' ? draft.schedule : null;
  const fixedPipeline = editing?.pipelineId ?? (draft.kind === 'new' ? draft.pipelineId : undefined);
  const [pipelineId, setPipelineId] = useState<PipelineId | null>(fixedPipeline ?? null);
  const [pipelines, setPipelines] = useState<PipelineSummary[] | null>(null);
  const [pipeline, setPipeline] = useState<PipelineDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [workflowId, setWorkflowId] = useState<string | null>(editing?.target.workflow ?? (draft.kind === 'new' ? (draft.workflow ?? null) : null));
  const startInputs = editing?.target.inputs ?? (draft.kind === 'new' ? draft.inputs : undefined);
  const startRecord = editing?.target.record ?? (draft.kind === 'new' ? (draft.record ?? null) : null);
  // A row's fields fill the inputs when it's picked; a fire runs on the inputs saved here, linked to the row.
  const [source, setSource] = useState<Source>(startRecord ? 'row' : 'inputs');
  const [collectionName, setCollectionName] = useState<string | null>(startRecord?.collection ?? null);
  const [rowId, setRowId] = useState<string | null>(startRecord?.id ?? null);
  // Inputs carried over from the Run tab (or the schedule) start folded to one line; picked here, they start open.
  const [inputsOpen, setInputsOpen] = useState(startInputs === undefined);
  const [edits, setEdits] = useState<Record<string, Draft>>({});
  const [title, setTitle] = useState<string | null>(editing?.title ?? null);
  const [when, setWhen] = useState<When>(() => (editing ? fromCron(editing.cron) : defaultWhen()));
  const [skip, setSkip] = useState(editing?.preApproved ?? false);
  const [all, setAll] = useState(editing?.approveAll ?? false);
  // A proposal starts off: switching it on here accepts it, as `setOn` does.
  const wasOn = editing ? editing.on && editing.proposal === null : true;
  const [on, setOn] = useState(wasOn);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const yours = !editing || editing.createdBy === 'you';

  // The pipelines to pick from, when the form wasn't opened from one.
  useEffect(() => {
    if (fixedPipeline) return;
    call('pipelines.list', {}).then(
      (list) => setPipelines(list.filter((p) => p.problems.length === 0)),
      (cause: unknown) => setLoadError(errorMessage(cause)),
    );
  }, [fixedPipeline]);

  // The chosen pipeline's workflows and inputs.
  useEffect(() => {
    if (!pipelineId) return;
    let live = true;
    setPipeline(null);
    call('pipelines.get', { pipelineId }).then(
      (detail) => {
        if (!live) return;
        setPipeline(detail);
        setLoadError(null);
        setWorkflowId((current) => current ?? detail.workflows?.[0]?.id ?? DEFAULT_WORKFLOW);
      },
      (cause: unknown) => live && setLoadError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [pipelineId]);

  const workflows = pipeline?.workflows ?? [];
  const workflow = workflows.find((w) => w.id === workflowId) ?? null;
  const fieldsOf = (id: string | null): InputField[] => workflows.find((w) => w.id === id)?.inputs ?? pipeline?.inputs ?? [];
  const fields = fieldsOf(workflowId);
  const workflowName = workflow?.title ?? pipeline?.name ?? '';
  const draftKey = workflowId ?? '';
  const carriedWorkflow = editing?.target.workflow ?? (draft.kind === 'new' ? draft.workflow : undefined);
  // A workflow's inputs: its defaults, then what was carried in for it, then what was typed or filled here.
  const draftOf = (id: string | null, current = edits): Draft => ({
    ...initialDraft(fieldsOf(id)),
    ...(id === carriedWorkflow && startInputs ? toDraft(startInputs) : {}),
    ...current[id ?? ''],
  });
  const inputs = draftOf(workflowId);
  const inputErrors = validate(fields, inputs);

  const collections = pipeline?.declares.collections ?? [];
  const named = collections.find((c) => c.name === collectionName);
  const collection = named ?? collections[0] ?? null;
  const fromRow = source === 'row' && collection !== null;
  // A saved row whose collection is gone isn't carried over to another collection: it asks for a row again.
  const chosenRow = collectionName === null || named ? rowId : null;
  const rows = useRowList(pipelineId, fromRow ? collection.name : null);
  const record: RecordLink | null = fromRow && chosenRow ? { collection: collection.name, id: chosenRow } : null;
  // Only picking a row (or a workflow while a row is chosen) fills the inputs, never opening the form, so a save that
  // changes something else keeps the inputs as they were.
  const fill = (id: string | null, row: RecordRow) =>
    setEdits((current) => ({ ...current, [id ?? '']: fillFromRow(fieldsOf(id), row.fields, draftOf(id, current)) }));
  const pickRow = (row: RecordRow) => {
    if (collection) setCollectionName(collection.name);
    setRowId(row.id);
    fill(workflowId, row);
  };
  const pickWorkflow = (id: string) => {
    setWorkflowId(id);
    const row = fromRow ? rows.list?.find((r) => r.id === chosenRow) : undefined;
    if (row) fill(id, row);
  };
  const name = title ?? workflowName;
  const cron = toCron(when);
  const preset = whenError(when);
  const preview = usePreview(preset ? '' : cron, editing?.timezone ?? zone);

  const problems = {
    pipeline: !pipelineId ? 'Pick the pipeline to run.' : null,
    name: name.trim() ? null : 'Give the schedule a name.',
    when: preset ?? (preview.result && !preview.result.valid ? (preview.result.error ?? 'That cron doesn’t parse.') : null),
    inputs: Object.keys(inputErrors).length > 0,
    row: fromRow && !chosenRow ? 'Pick the row it runs with.' : null,
  };
  const blocked = problems.pipeline || problems.name || problems.when || problems.inputs || problems.row || !pipeline;

  const save = async () => {
    if (saving) return;
    setShowErrors(true);
    if (problems.inputs) setInputsOpen(true);
    // A preview still on its way doesn't hold the save back: the orchestrator checks the cron itself.
    if (blocked || !pipelineId) return;
    setSaving(true);
    setSaveError(null);
    const target = { workflow: workflowId ?? DEFAULT_WORKFLOW, inputs: toValues(fields, inputs), record };
    try {
      let saved: Schedule;
      if (editing) {
        saved = await call('schedules.update', {
          scheduleId: editing.id,
          title: name.trim(),
          target,
          cron,
          ...(yours && (skip !== editing.preApproved || (skip && editing.preApprovalPaused)) ? { skipApproval: skip } : {}),
          ...(yours && all !== (editing.approveAll ?? false) ? { approveAll: all } : {}),
        });
        if (on !== wasOn) saved = await call('schedules.setOn', { scheduleId: editing.id, on });
      } else {
        saved = await call('schedules.create', { pipelineId, title: name.trim(), target, cron, timezone: zone, on, skipApproval: skip, ...(all ? { approveAll: true } : {}) });
      }
      onSaved?.(saved);
      onClose();
    } catch (cause) {
      setSaveError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
  };

  const heading = editing ? 'Edit schedule' : fixedPipeline && workflowName ? `Schedule “${workflowName}”` : 'New schedule';

  return (
    <form
      className="flex min-h-0 flex-col"
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <header className="px-6 pt-6 pb-4">
        <DialogTitle className="line-clamp-2 [overflow-wrap:anywhere]">{heading}</DialogTitle>
        <DialogDescription className="mt-1">
          It runs on its own, also while the window is closed. Each run shows in History, marked “on a schedule”.
        </DialogDescription>
      </header>

      <div className="flex min-h-0 flex-col gap-5 overflow-y-auto border-t border-border px-6 pt-5 pb-6">
        {loadError && <Notice tone="failed">Couldn’t load the pipeline: {loadError}</Notice>}

        {!fixedPipeline && (
          <PipelinePicker id={`${id}-pipeline`} pipelines={pipelines} value={pipelineId} error={showErrors ? problems.pipeline : null} onChange={(next) => {
            setPipelineId(next);
            setWorkflowId(null);
            setEdits({});
            setSource('inputs');
            setCollectionName(null);
            setRowId(null);
          }} />
        )}

        {pipeline && workflows.length > 1 && (
          <WorkflowSelect id={`${id}-workflow`} value={workflowId ?? workflows[0]!.id} workflows={workflows} onChange={pickWorkflow} />
        )}

        <Field id={`${id}-name`} label="Name" error={showErrors ? problems.name : null} hint="Shown on the Schedules page and in each run.">
          <Input id={`${id}-name`} value={name} maxLength={200} invalid={showErrors && Boolean(problems.name)} onChange={(event) => setTitle(event.target.value)} />
        </Field>

        {pipeline && collections.length > 0 && (
          <RowSource
            id={`${id}-source`}
            source={source}
            onSource={setSource}
            collections={collections}
            collection={collection}
            onCollection={(name) => {
              setCollectionName(name);
              setRowId(null);
            }}
            rows={rows}
            rowId={chosenRow}
            onRow={pickRow}
            error={showErrors ? problems.row : null}
          />
        )}

        {pipeline && fields.length > 0 && (
          <div className="min-w-0">
            <button
              type="button"
              aria-expanded={inputsOpen}
              onClick={() => setInputsOpen((open) => !open)}
              className="-mx-2 flex h-8 w-[calc(100%+16px)] min-w-0 items-center gap-2 rounded-sm px-2 text-left transition-colors duration-120 ease-out hover:bg-bg-muted"
            >
              <ChevronRight
                className={cn('size-4 shrink-0 text-fg-tertiary transition-transform duration-180 ease-out motion-reduce:transition-none', inputsOpen && 'rotate-90')}
                strokeWidth={1.75}
                aria-hidden
              />
              <span className="shrink-0 text-label text-fg">Inputs</span>
              {!inputsOpen && <span className="min-w-0 truncate text-caption text-fg-secondary">{summarize(fields, inputs)}</span>}
            </button>
            {inputsOpen && (
              <div className="appear mt-2">
                <InputsForm
                  fields={fields}
                  draft={inputs}
                  errors={showErrors ? inputErrors : {}}
                  disabled={saving}
                  onChange={(field, value) => setEdits((current) => ({ ...current, [draftKey]: { ...inputs, [field]: value } }))}
                />
              </div>
            )}
          </div>
        )}

        <WhenFields id={id} when={when} onChange={setWhen} error={showErrors || when.preset === 'cron' ? problems.when : preset} />

        <NextFires preview={preview} timezone={editing?.timezone ?? zone} />

        <div className="flex flex-col gap-4 border-t border-border pt-5">
          {yours && (
            <div className="flex flex-col gap-3">
              <ToggleRow
                id={`${id}-skip`}
                label="Skip approval"
                checked={skip}
                disabled={saving}
                onChange={(next) => {
                  setSkip(next);
                  if (!next) setAll(false);
                }}
                hint={
                  editing?.preApproved && editing.preApprovalPaused && skip
                    ? 'Paused, because the workflow changed since you turned this on. Saving turns it back on for the workflow as it is now.'
                    : 'Its publish, send, pay and delete gates go ahead without asking. Each run records them as pre-approved by you.'
                }
              />
              <ToggleRow
                id={`${id}-all`}
                label="Approve everything"
                checked={all}
                disabled={saving}
                onChange={(next) => {
                  setAll(next);
                  if (next) setSkip(true);
                }}
                hint="Gates, the agents’ permission prompts and script prompts all go ahead without asking you."
              />
            </div>
          )}
          {!yours && (
            <p className="text-caption text-fg-tertiary">Proposed by {editing?.createdBy === 'agent' ? 'an agent' : 'the dashboard'}, so its gates always wait for your approval.</p>
          )}
          <ToggleRow id={`${id}-on`} label="On" checked={on} disabled={saving} onChange={setOn} hint="Off keeps the schedule without firing it." />
        </div>

        {saveError && <Notice tone="failed">Couldn’t save the schedule: {saveError}</Notice>}
      </div>

      <footer className="flex items-center justify-end gap-2 border-t border-border px-6 py-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <LoadingButton type="submit" variant="primary" loading={saving}>
              Save schedule
            </LoadingButton>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="end" className="flex items-center gap-2">
            Save <Kbd variant="inverse">{modKey}</Kbd>
            <Kbd variant="inverse">Enter</Kbd>
          </TooltipContent>
        </Tooltip>
      </footer>
    </form>
  );
}

/** The rows offered at most: the ones changed most recently. */
const ROWS = 1000;

interface RowList {
  list: RecordRow[] | null;
  total: number;
  error: string | null;
}

/** A collection's rows for the picker, newest change first. A null `collection` loads nothing. */
function useRowList(pipelineId: PipelineId | null, collection: string | null): RowList {
  const [rows, setRows] = useState<RowList>({ list: null, total: 0, error: null });
  useEffect(() => {
    setRows({ list: null, total: 0, error: null });
    if (!pipelineId || !collection) return;
    let live = true;
    call('records.list', { pipelineId, collection, limit: ROWS }).then(
      (page) => live && setRows({ list: page.rows, total: page.total, error: null }),
      (cause: unknown) => live && setRows({ list: null, total: 0, error: errorMessage(cause) }),
    );
    return () => {
      live = false;
    };
  }, [pipelineId, collection]);
  return rows;
}

/** Runs with: inputs set here, or a row of one of the pipeline's collections, picked from a searchable list. */
function RowSource({
  id,
  source,
  onSource,
  collections,
  collection,
  onCollection,
  rows,
  rowId,
  onRow,
  error,
}: {
  id: string;
  source: Source;
  onSource: (source: Source) => void;
  collections: DeclaredCollection[];
  collection: DeclaredCollection | null;
  onCollection: (name: string) => void;
  rows: RowList;
  rowId: string | null;
  onRow: (row: RecordRow) => void;
  error: string | null;
}) {
  const instant = useInstant();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p aria-hidden className="text-label text-fg">
        Runs with
      </p>
      <Segmented
        aria-label="Runs with"
        value={source}
        onValueChange={onSource}
        options={[
          { value: 'inputs', label: 'Inputs' },
          { value: 'row', label: 'A data row' },
        ]}
        className="w-fit"
      />
      {source === 'row' && collection && (
        <div className="appear mt-2 flex min-w-0 flex-col gap-4">
          {collections.length > 1 && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={`${id}-collection`}>Collection</Label>
              <Select value={collection.name} onValueChange={onCollection}>
                <SelectTrigger id={`${id}-collection`} {...instant.trigger}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent instant={instant.instant} {...instant.content}>
                  {collections.map((c) => (
                    <SelectItem key={c.name} value={c.name}>
                      {c.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <RowPicker
            id={`${id}-row`}
            label={collections.length > 1 ? 'Row' : `Row in ${collection.title}`}
            collection={collection}
            rows={rows}
            rowId={rowId}
            onRow={onRow}
            error={error}
          />
        </div>
      )}
    </div>
  );
}

/** The row: named by its key (or first text) field, with up to two short fields under it, as the Data tab's table. */
function RowPicker({
  id,
  label,
  collection,
  rows,
  rowId,
  onRow,
  error,
}: {
  id: string;
  label: string;
  collection: DeclaredCollection;
  rows: RowList;
  rowId: string | null;
  onRow: (row: RecordRow) => void;
  error: string | null;
}) {
  if (rows.error) return <Notice tone="failed">Couldn’t load {collection.title}: {rows.error}</Notice>;
  if (!rows.list) {
    return (
      <Field id={id} label={label}>
        <Skeleton className="h-8 w-full" />
      </Field>
    );
  }
  const list = rows.list;
  const lead = leadField(collection);
  const side = collection.fields.filter((f) => f !== lead && (f.type === 'choice' || f.type === 'number' || f.type === 'toggle')).slice(0, 2);
  const options: ComboboxOption[] = list.map((row) => ({
    value: row.id,
    label: (lead && recordValue(row.fields[lead.id])) || row.id,
    description:
      side
        .map((f) => {
          const value = recordValue(row.fields[f.id]);
          return value ? `${f.title}: ${value}` : null;
        })
        .filter(Boolean)
        .join(' · ') || null,
  }));
  const complete = list.length >= rows.total;
  // The saved row stays chosen when it's past the rows listed, or was removed since.
  if (rowId && !options.some((option) => option.value === rowId)) {
    options.unshift({ value: rowId, label: rowId, description: complete ? `No longer in ${collection.title}` : null });
  }
  if (options.length === 0) {
    return (
      <Field id={id} label={label} error={error}>
        <p className="text-caption text-fg-tertiary">
          No rows in {collection.title} yet. They appear when a run, a script, the chat or the dashboard adds them.
        </p>
      </Field>
    );
  }
  return (
    <Field
      id={id}
      label={label}
      error={error}
      hint={`${complete ? '' : `Lists the ${formatCount(list.length)} rows changed most recently. `}Picking one fills the inputs below. Each run is linked to the row.`}
    >
      <Combobox
        id={id}
        value={rowId ?? ''}
        onValueChange={(next) => {
          const row = list.find((r) => r.id === next);
          if (row) onRow(row);
        }}
        options={options}
        placeholder="Choose a row"
        searchLabel={`Find a row in ${collection.title}`}
        noun={['row', 'rows']}
        invalid={Boolean(error)}
      />
    </Field>
  );
}

function toDraft(values: InputValues): Draft {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, typeof value === 'boolean' ? value : String(value)]));
}

function PipelinePicker({
  id,
  pipelines,
  value,
  error,
  onChange,
}: {
  id: string;
  pipelines: PipelineSummary[] | null;
  value: PipelineId | null;
  error: string | null;
  onChange: (pipelineId: PipelineId) => void;
}) {
  const instant = useInstant();
  return (
    <Field id={id} label="Pipeline" error={error}>
      {pipelines === null ? (
        <Skeleton className="h-8 w-full" />
      ) : (
        <Select value={value ?? ''} onValueChange={onChange}>
          <SelectTrigger id={id} invalid={Boolean(error)} {...instant.trigger}>
            <SelectValue placeholder={pipelines.length ? 'Choose a pipeline' : 'No pipelines can run yet'} />
          </SelectTrigger>
          <SelectContent instant={instant.instant} {...instant.content}>
            {pipelines.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}

function WorkflowSelect({
  id,
  value,
  workflows,
  onChange,
}: {
  id: string;
  value: string;
  workflows: NonNullable<PipelineDetail['workflows']>;
  onChange: (id: string) => void;
}) {
  const instant = useInstant();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>Workflow</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} {...instant.trigger}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent instant={instant.instant} {...instant.content}>
          {workflows.map((w) => (
            <SelectItem key={w.id} value={w.id} description={w.kind === 'free' ? 'A saved task' : undefined}>
              {w.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Repeats: a preset and its few values, or a cron. The composed cron shows under it, so the presets teach cron. */
function WhenFields({ id, when, onChange, error }: { id: string; when: When; onChange: (when: When) => void; error: string | null }) {
  const instant = useInstant();
  const set = (change: Partial<When>) => onChange({ ...when, ...change });
  const pick = (preset: Preset) => {
    // Switching to Custom starts from the cron the preset made, so it can be adjusted rather than retyped.
    if (preset === 'cron') onChange({ ...when, preset, cron: toCron(when) || when.cron });
    else onChange({ ...when, preset });
  };
  const timed = when.preset === 'daily' || when.preset === 'weekdays' || when.preset === 'weekly' || when.preset === 'monthly';
  const cron = toCron(when);

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={`${id}-repeats`}>Repeats</Label>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="min-w-48 flex-1">
          <Select value={when.preset} onValueChange={(value) => pick(value as Preset)}>
            <SelectTrigger id={`${id}-repeats`} {...instant.trigger}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent instant={instant.instant} {...instant.content}>
              {presets.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {when.preset === 'minutes' && (
          <Inline label="every" after="minutes">
            <Input aria-label="Minutes between runs" value={when.every} inputMode="numeric" className="w-16 tabular-nums" invalid={Boolean(error)} onChange={(event) => set({ every: event.target.value })} />
          </Inline>
        )}
        {when.preset === 'hourly' && (
          <Inline label="at" after="minutes past">
            <Input aria-label="Minutes past the hour" value={when.minute} inputMode="numeric" className="w-16 tabular-nums" invalid={Boolean(error)} onChange={(event) => set({ minute: event.target.value })} />
          </Inline>
        )}
        {when.preset === 'monthly' && (
          <Inline label="on day">
            <Input aria-label="Day of the month" value={when.dayOfMonth} inputMode="numeric" className="w-16 tabular-nums" invalid={Boolean(error)} onChange={(event) => set({ dayOfMonth: event.target.value })} />
          </Inline>
        )}
        {timed && (
          <Inline label="at">
            <Input aria-label="Time" type="time" value={when.time} className="w-28 tabular-nums" invalid={Boolean(error)} onChange={(event) => set({ time: event.target.value })} />
          </Inline>
        )}
      </div>
      {when.preset === 'weekly' && (
        <ToggleGroup.Root
          type="multiple"
          aria-label="Days"
          value={when.days.map(String)}
          onValueChange={(days) => set({ days: days.map(Number) })}
          className="mt-1 inline-flex h-8 w-fit items-center gap-0.5 rounded-sm border border-border-strong bg-bg p-0.5"
        >
          {week.map((day) => (
            <ToggleGroup.Item
              key={day}
              value={String(day)}
              aria-label={dayName(day)}
              className="h-6 min-w-10 rounded-xs px-1.5 text-label text-fg-secondary transition-colors duration-120 ease-out hover:text-fg data-[state=on]:bg-bg-emphasis data-[state=on]:text-fg"
            >
              {dayName(day).slice(0, 3)}
            </ToggleGroup.Item>
          ))}
        </ToggleGroup.Root>
      )}
      {when.preset === 'cron' ? (
        <Input
          aria-label="Cron expression"
          value={when.cron}
          placeholder="minute hour day month weekday, such as 0 9 * * 1-5"
          className="mt-1 font-mono text-mono"
          invalid={Boolean(error)}
          onChange={(event) => set({ cron: event.target.value })}
        />
      ) : (
        cron && (
          <p className="text-caption text-fg-tertiary">
            As cron: <span className="font-mono text-fg-secondary">{cron}</span>
          </p>
        )
      )}
      {error && (
        <p className="text-caption text-fg [overflow-wrap:anywhere]">
          <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-status-failed align-middle" />
          {error}
        </p>
      )}
      {when.preset === 'monthly' && Number(when.dayOfMonth) > 28 && !error && (
        <p className="text-caption text-fg-tertiary">Months without a {when.dayOfMonth}th day are skipped.</p>
      )}
    </div>
  );
}

function Inline({ label, after, children }: { label: string; after?: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2 text-body text-fg-secondary">
      {label}
      {children}
      {after}
    </span>
  );
}

/** The cron's next fire times, checked by the orchestrator. Late or out-of-order answers are dropped. */
function usePreview(cron: string, timezone: string) {
  const [result, setResult] = useState<SchedulePreview | null>(null);
  const [pending, setPending] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    if (!cron.trim()) {
      setResult(null);
      setPending(false);
      return;
    }
    setPending(true);
    const timer = setTimeout(() => {
      call('schedules.preview', { cron, timezone, count: 3 }).then(
        (next) => {
          if (seq.current !== mine) return;
          setResult(next);
          setPending(false);
        },
        (cause: unknown) => {
          if (seq.current !== mine) return;
          setResult({ valid: false, error: errorMessage(cause), next: [] });
          setPending(false);
        },
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [cron, timezone]);
  return { result, pending };
}

/** Three rows are always reserved, so the form doesn't jump while the times come in. */
function NextFires({ preview, timezone }: { preview: ReturnType<typeof usePreview>; timezone: string }) {
  const { result, pending } = preview;
  const fires = result?.valid ? result.next : [];
  const never = result?.valid === true && fires.length === 0;
  return (
    <section aria-label="Next runs" aria-busy={pending || undefined} className="min-w-0">
      <h3 className="text-label text-fg">Next runs</h3>
      <div className="mt-1.5 min-h-[60px]">
        {never ? (
          <Notice icon={CalendarX2}>This cron never fires: no date matches it. Check the day of the month and the month.</Notice>
        ) : fires.length > 0 ? (
          <ol className={cn('flex flex-col text-body text-fg-secondary tabular-nums transition-opacity duration-120 ease-out', pending && 'opacity-60')}>
            {fires.map((at) => (
              <li key={at} className="h-5">
                {formatFire(at)}
              </li>
            ))}
          </ol>
        ) : pending ? (
          <div aria-hidden className="flex flex-col gap-2 pt-1">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-3 w-32" />
          </div>
        ) : (
          <p className="text-caption text-fg-tertiary">
            {result?.valid === false ? 'Fix the cron above to see when it runs.' : 'Set when it repeats to see the next three runs.'}
          </p>
        )}
      </div>
      <p className="mt-1 text-caption text-fg-tertiary [overflow-wrap:anywhere]">
        Times in {timezone}{timezone === zone ? ', this computer’s time zone' : ''}.
      </p>
    </section>
  );
}

function ToggleRow({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className="text-label text-fg">
          {label}
        </label>
        <p id={`${id}-hint`} className="text-caption text-fg-tertiary">
          {hint}
        </p>
      </div>
      <Switch id={id} aria-describedby={`${id}-hint`} className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}
