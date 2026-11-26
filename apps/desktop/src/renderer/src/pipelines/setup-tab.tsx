import type { InputValues, KeyInfo, PipelineDetail, PipelineSetup } from '@dashagent/types';
import { Check, Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, LoadingButton, Notice, Skeleton, StatusDot, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { SetupForm } from './setup-form';
import { SetupKeys } from './setup-keys';
import { describeMissing, initialData, toValues, type SetupData } from './setup-schema';

/** True when the pipeline asks for setup fields or keys: it gets a Setup tab. */
export const hasSetup = (pipeline: PipelineDetail) => pipeline.declares.setup.length > 0 || pipeline.declares.keys.length > 0;

const bindingsOf = (setup: PipelineSetup) => Object.fromEntries(setup.keys.map((key) => [key.name, key.boundTo]));

/**
 * The pipeline's onboarding, loaded once for the panel: the Setup tab edits it and the Run tab says what's missing.
 * `needsSetup` comes only with the pipeline's detail, so every save reads the pipeline again and Run follows.
 */
export function usePipelineSetup(pipeline: PipelineDetail, onPipeline: (pipeline: PipelineDetail) => void) {
  const enabled = hasSetup(pipeline);
  const [setup, setSetup] = useState<PipelineSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // An update from source can change what the pipeline asks for.
  const declared = JSON.stringify([pipeline.declares.setup, pipeline.declares.keys]);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setError(null);
    call('pipelines.setup', { pipelineId: pipeline.id }).then(
      (next) => live && setSetup(next),
      (cause: unknown) => live && setError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [pipeline.id, enabled, declared, attempt]);

  const save = async (values: InputValues, keys: Record<string, string | null>) => {
    const next = await call('pipelines.setSetup', { pipelineId: pipeline.id, values, keys });
    setSetup(next);
    onPipeline(await call('pipelines.get', { pipelineId: pipeline.id }));
    return next;
  };

  return { enabled, setup, error, retry: () => setAttempt((n) => n + 1), save };
}

export type SetupState = ReturnType<typeof usePipelineSetup>;

/**
 * The Run tab while setup is missing: what's missing, and Run disabled until it's there. R opens Setup instead.
 */
export function SetupGate({ setup, onShowSetup }: { setup: PipelineSetup | null; onShowSetup: () => void }) {
  useHotkey('r', onShowSetup);
  return (
    <section aria-label="New run" className="flex items-start justify-between gap-3">
      <div className="min-w-0 pt-0.5 text-caption">
        <p className="flex items-center gap-2 text-fg">
          <StatusDot tone="waiting" />
          Finish setup to run it
        </p>
        <p className="mt-0.5 text-fg-secondary [overflow-wrap:anywhere]">
          {setup ? describeMissing(setup) : 'A required key or detail is missing.'}{' '}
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
          Runs can start once the required keys and details are set up.
        </TooltipContent>
      </Tooltip>
    </section>
  );
}

/** The Setup tab: the keys, then the details form (RJSF). Asked once; every step sees the answers under "Setup". */
export function SetupTab({ pipeline, state }: { pipeline: PipelineDetail; state: SetupState }) {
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
