import type { InputField, InputValues, KeyInfo, PipelineDetail, PipelineSetup } from '@dashagent/types';
import { Check, Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, LoadingButton, Notice, Skeleton, StatusDot, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { Connect } from '@/onboarding/connect';
import { missingLine } from '@/onboarding/describe';
import { useRequirements } from '@/onboarding/use-requirements';
import { SetupForm } from './setup-form';
import { SetupKeys } from './setup-keys';
import { describeMissing, initialData, toValues, type SetupData } from './setup-schema';

/** True when the pipeline asks for anything before a run (fields, keys, MCP servers, tools or files): it gets a Setup tab. */
export const hasSetup = (pipeline: PipelineDetail) => {
  const { setup, keys, requirements } = pipeline.declares;
  return setup.length > 0 || keys.length > 0 || requirements.tools.length > 0 || (requirements.mcp?.length ?? 0) > 0 || (requirements.files?.length ?? 0) > 0;
};

const bindingsOf = (setup: PipelineSetup) => Object.fromEntries(setup.keys.map((key) => [key.name, key.boundTo]));

/**
 * The pipeline's onboarding, loaded once for the panel: what a run needs (`pipelines.requirements`) and the setup it
 * edits. The Setup tab shows it as Connect and the Run tab says what's missing. `needsSetup` comes only with the
 * pipeline's detail, so every change reads the pipeline again and Run follows.
 */
export function usePipelineSetup(pipeline: PipelineDetail, onPipeline: (pipeline: PipelineDetail) => void) {
  const enabled = hasSetup(pipeline);
  const reload = useCallback(() => {
    call('pipelines.get', { pipelineId: pipeline.id }).then(onPipeline, () => {});
  }, [pipeline.id, onPipeline]);
  const requirements = useRequirements(pipeline.id, { enabled, onChanged: reload });
  // An update from source can change what the pipeline asks for.
  const declared = JSON.stringify([pipeline.declares.setup, pipeline.declares.keys, pipeline.declares.requirements]);
  const lastDeclared = useRef(declared);
  useEffect(() => {
    if (lastDeclared.current === declared) return;
    lastDeclared.current = declared;
    if (enabled) void requirements.refresh();
  }, [declared]);

  const save = (values: InputValues, keys: Record<string, string | null>) => requirements.save({ values, keys });
  return { enabled, setup: requirements.setup, error: requirements.error, retry: requirements.retry, save, requirements };
}

export type SetupState = ReturnType<typeof usePipelineSetup>;

/**
 * The Run tab while setup is missing: what's missing, and Run disabled until it's there. R opens Setup instead.
 */
export function SetupGate({ setup, items, onShowSetup }: { setup: PipelineSetup | null; items?: SetupState['requirements']['items']; onShowSetup: () => void }) {
  useHotkey('r', onShowSetup);
  const missing = items ? missingLine(items) : null;
  return (
    <section aria-label="New run" className="flex items-start justify-between gap-3">
      <div className="min-w-0 pt-0.5 text-caption">
        <p className="flex items-center gap-2 text-fg">
          <StatusDot tone="waiting" />
          Connect what it needs to run it
        </p>
        <p className="mt-0.5 text-fg-secondary [overflow-wrap:anywhere]">
          {missing ? `${missing.charAt(0).toUpperCase()}${missing.slice(1)}.` : setup ? describeMissing(setup) : 'A required key or detail is missing.'}{' '}
          <button type="button" onClick={onShowSetup} className="text-fg underline underline-offset-2">
            Open Setup
          </button>
        </p>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* A disabled button gets no pointer events, so the wrapper carries the tooltip that says why. */}
          <span className="inline-flex shrink-0" tabIndex={0}>
            <Button disabled>
              <Play strokeWidth={1.75} aria-hidden />
              Run
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end" className="max-w-64">
          Runs can start once what it needs is connected.
        </TooltipContent>
      </Tooltip>
    </section>
  );
}

/**
 * The Setup tab is Connect's home: what a run needs, as one checklist (import gaps). Setup fields that the check
 * doesn't list (optional ones) follow under "Other details". `onRun` starts a run through the Run form; `focus` and
 * `reason` come with a refused run.
 */
export function SetupTab({
  pipeline,
  state,
  onRun,
  focus,
  reason,
}: {
  pipeline: PipelineDetail;
  state: SetupState;
  onRun?: (fromKeyboard: boolean) => void;
  focus?: { id: string | null; seq: number } | null;
  reason?: string | null;
}) {
  const { requirements } = state;
  // An orchestrator without the check still has its setup: show the setup form as it was.
  if (requirements.error && requirements.items === null && requirements.setup) return <LegacySetup pipeline={pipeline} state={state} />;

  const listed = new Set((requirements.items ?? []).filter((item) => item.kind === 'setup').map((item) => item.name));
  const others = requirements.items && requirements.setup ? requirements.setup.fields.filter((field) => !listed.has(field.id)) : [];

  return (
    <div className="flex flex-col gap-8 px-4 pt-4 pb-8">
      <Connect pipelineId={pipeline.id} pipelineName={pipeline.name} data={requirements} focus={focus} reason={reason} onRun={onRun} />
      {others.length > 0 && requirements.setup && <OtherDetails fields={others} setup={requirements.setup} state={state} />}
    </div>
  );
}

/** Setup fields the check doesn't list, because nothing waits on them. */
function OtherDetails({ fields, setup, state }: { fields: InputField[]; setup: PipelineSetup; state: SetupState }) {
  const [data, setData] = useState<SetupData | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formData = data ?? initialData(fields, setup.values);

  const submit = async (next: SetupData) => {
    setSaving(true);
    setError(null);
    try {
      // The edited fields are replaced as a whole, so one saved empty is cleared.
      const kept = Object.fromEntries(Object.entries(setup.values).filter(([id]) => !fields.some((field) => field.id === id)));
      await state.requirements.save({ values: { ...kept, ...toValues(fields, next) } });
      setData(null);
      setSaved(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="setup-other" className="min-w-0 border-t border-border pt-5">
      <h3 id="setup-other" className="text-label text-fg">
        Other details
      </h3>
      <p className="mt-0.5 mb-3 text-caption text-fg-tertiary">Optional. Every step sees them under “Setup”.</p>
      <SetupForm
        fields={fields}
        data={formData}
        disabled={saving}
        onChange={(next) => {
          setData(next);
          setSaved(false);
        }}
        onSubmit={(next) => void submit(next)}
      >
        <div className="flex items-center justify-end gap-3">
          {saved && <span className="appear text-caption text-fg-tertiary">Saved</span>}
          <LoadingButton type="submit" loading={saving}>
            Save
          </LoadingButton>
        </div>
        {error && <Notice tone="failed">Couldn’t save: {error}</Notice>}
      </SetupForm>
    </section>
  );
}

/** The M4 Setup tab, for an orchestrator that can't check requirements yet: the keys, then the details form. */
function LegacySetup({ pipeline, state }: { pipeline: PipelineDetail; state: SetupState }) {
  const { setup, error, retry, save } = state;
  const [stored, setStored] = useState<KeyInfo[] | null>(null);
  const [data, setData] = useState<SetupData | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const loadKeys = () => call('keys.list', {}).then(setStored, () => setStored((current) => current ?? []));
  useEffect(() => {
    void loadKeys();
  }, []);

  if (!setup) {
    return error ? (
      <div className="px-4 pt-4">
        <Notice tone="failed" action={<Button size="sm" onClick={retry}>Try again</Button>}>
          Couldn’t load the setup: {error}
        </Notice>
      </div>
    ) : (
      <div aria-busy aria-label="Loading the setup" className="flex flex-col gap-3 px-4 pt-4">
        <Skeleton className="h-3.5 w-48" />
        <Skeleton className="mt-3 h-3.5 w-24" />
        <Skeleton className="h-8 w-full" />
      </div>
    );
  }

  const formData = data ?? initialData(setup.fields, setup.values);

  const bind = async (name: string, keyName: string | null) => {
    await save(setup.values, { ...bindingsOf(setup), [name]: keyName });
    void loadKeys();
  };

  const submit = async (next: SetupData) => {
    setSaving(true);
    setSaveError(null);
    try {
      await save(toValues(setup.fields, next), bindingsOf(setup));
      setData(null);
      setSaved(true);
    } catch (cause) {
      setSaveError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 px-4 pt-4 pb-8">
      {setup.complete ? (
        <p className="flex items-start gap-2 text-caption text-fg-secondary">
          <Check className="size-3.5 shrink-0 text-status-running" strokeWidth={2} aria-hidden />
          Set up. Every step sees these; change them any time.
        </p>
      ) : (
        <div className="text-caption">
          <p className="flex items-center gap-2 text-fg">
            <StatusDot tone="waiting" />
            Needed before it can run
          </p>
          <p className="mt-0.5 text-fg-secondary [overflow-wrap:anywhere]">{describeMissing(setup)}</p>
        </div>
      )}

      {setup.keys.length > 0 && (
        <section aria-labelledby="setup-keys" className="min-w-0">
          <h3 id="setup-keys" className="text-label text-fg">
            Keys
          </h3>
          <p className="mt-0.5 mb-3 text-caption text-fg-tertiary">
            Each links to a key in your keychain. A new value for a key, on the Environment page, reaches every pipeline that uses it.
          </p>
          <SetupKeys keys={setup.keys} stored={stored} pipelineId={pipeline.id} pipelineName={pipeline.name} onBind={bind} />
        </section>
      )}

      {setup.fields.length > 0 && (
        <section aria-labelledby="setup-details" className={setup.keys.length > 0 ? 'min-w-0 border-t border-border pt-5' : 'min-w-0'}>
          <h3 id="setup-details" className="mb-3 text-label text-fg">
            Details
          </h3>
          <SetupForm
            fields={setup.fields}
            data={formData}
            disabled={saving}
            onChange={(next) => {
              setData(next);
              setSaved(false);
            }}
            onSubmit={(next) => void submit(next)}
          >
            <div className="flex items-center justify-end gap-3">
              {saved && <span className="appear text-caption text-fg-tertiary">Saved</span>}
              <LoadingButton type="submit" variant="primary" loading={saving}>
                Save
              </LoadingButton>
            </div>
            {saveError && <Notice tone="failed">Couldn’t save: {saveError}</Notice>}
          </SetupForm>
        </section>
      )}
    </div>
  );
}
