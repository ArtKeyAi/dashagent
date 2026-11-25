import type { KeyInfo, PipelineSetup } from '@dashagent/types';
import { Check, KeyRound } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { LoadingButton } from '@/components/ui/spinner';
import { call, errorMessage } from '@/lib/data';
import { freeKeyName, keyNameFor } from './setup-schema';

type SetupKey = PipelineSetup['keys'][number];

/**
 * The keys a pipeline declares, each with where its value comes from. A stored key with the same name is offered
 * first; otherwise the value is typed here, goes straight to the keychain with `keys.set`, and only its name is bound
 * to the pipeline. The value never leaves this field any other way, and the field clears once it's stored.
 */
export function SetupKeys({
  keys,
  stored,
  pipelineName,
  onBind,
}: {
  keys: SetupKey[];
  /** The keychain's keys, names only. Null while loading. */
  stored: KeyInfo[] | null;
  pipelineName: string;
  onBind: (name: string, keyName: string | null) => Promise<void>;
}) {
  return (
    <ul aria-label="Keys" className="flex flex-col gap-4">
      {keys.map((key) => (
        <KeyRow key={key.name} entry={key} stored={stored} pipelineName={pipelineName} onBind={onBind} />
      ))}
    </ul>
  );
}

function KeyRow({
  entry,
  stored,
  pipelineName,
  onBind,
}: {
  entry: SetupKey;
  stored: KeyInfo[] | null;
  pipelineName: string;
  onBind: (name: string, keyName: string | null) => Promise<void>;
}) {
  const fieldId = useId();
  const [changing, setChanging] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState<'use' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const names = new Set((stored ?? []).map((key) => key.name));
  const wanted = keyNameFor(entry.name);
  const sameName = names.has(wanted) ? wanted : null;
  // A new value never replaces a stored key other pipelines may use: it gets a free name.
  const saveAs = freeKeyName(wanted, names);
  const ready = entry.boundTo !== null && entry.stored && !changing;

  const use = async (keyName: string) => {
    setBusy('use');
    setError(null);
    try {
      await onBind(entry.name, keyName);
      setChanging(false);
      setPasting(false);
    } catch (cause) {
      setError(`Couldn’t use it: ${errorMessage(cause)}`);
    } finally {
      setBusy(null);
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!value || busy) return;
    setBusy('save');
    setError(null);
    try {
      await call('keys.set', { name: saveAs, value, label: `${pipelineName}: ${entry.title}`.slice(0, 200) });
      setValue('');
      await onBind(entry.name, saveAs);
      setChanging(false);
      setPasting(false);
    } catch (cause) {
      setError(`Couldn’t save it: ${errorMessage(cause)}`);
    } finally {
      setBusy(null);
    }
  };

  const showPaste = !sameName || pasting || changing;

  return (
    <li className="min-w-0">
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="min-w-0 font-mono text-mono text-fg [overflow-wrap:anywhere]">{entry.name}</span>
        <span className="shrink-0 text-caption text-fg-tertiary">{entry.required ? 'Required' : 'Optional'}</span>
      </div>
      {(entry.title !== entry.name || entry.description) && (
        <p
          dir="auto"
          className="line-clamp-3 text-caption text-fg-secondary [overflow-wrap:anywhere]"
          title={[entry.title !== entry.name ? entry.title : null, entry.description].filter(Boolean).join(' · ')}
        >
          {entry.title !== entry.name && entry.title}
          {entry.title !== entry.name && entry.description && ' · '}
          {entry.description}
        </p>
      )}

      {ready ? (
        <div className="mt-2 flex min-w-0 items-center gap-2">
          <Check className="size-4 shrink-0 text-status-running" strokeWidth={1.75} aria-hidden />
          <p className="min-w-0 flex-1 text-caption text-fg-secondary [overflow-wrap:anywhere]">
            Uses <span className="font-mono text-fg">{entry.boundTo}</span> from your keychain
          </p>
          <Button variant="ghost" size="sm" className="-mr-2 shrink-0" onClick={() => setChanging(true)}>
            Change
          </Button>
        </div>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          {entry.boundTo && !entry.stored && (
            <p className="text-caption text-fg-secondary [overflow-wrap:anywhere]">
              It used <span className="font-mono text-fg">{entry.boundTo}</span>, which isn’t in your keychain any more.
            </p>
          )}
          {sameName && !showPaste && (
            <>
              <p className="text-caption text-fg-secondary [overflow-wrap:anywhere]">
                Your keychain already has <span className="font-mono text-fg">{sameName}</span>.
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <LoadingButton size="sm" loading={busy === 'use'} aria-label={`Use stored key ${sameName}`} onClick={() => void use(sameName)}>
                  <KeyRound strokeWidth={1.75} aria-hidden />
                  Use stored key
                </LoadingButton>
                <button type="button" onClick={() => setPasting(true)} className="text-caption text-fg-secondary underline underline-offset-2 hover:text-fg">
                  Paste a new key instead
                </button>
              </div>
            </>
          )}
          {showPaste && (
            <form onSubmit={save} className="flex flex-col gap-1.5">
              <label htmlFor={fieldId} className="sr-only">
                Value for {entry.name}
              </label>
              <div className="flex gap-2">
                <Input
                  id={fieldId}
                  type="password"
                  autoComplete="off"
                  value={value}
                  maxLength={4096}
                  placeholder="Paste the key"
                  disabled={busy !== null}
                  invalid={Boolean(error)}
                  onChange={(event) => setValue(event.target.value)}
                />
                <LoadingButton type="submit" loading={busy === 'save'} disabled={!value}>
                  Save
                </LoadingButton>
              </div>
              <p className="text-caption text-fg-tertiary [overflow-wrap:anywhere]">
                Goes straight to your keychain as <span className="font-mono">{saveAs}</span>. Agents get it only while a step runs.
              </p>
              {(pasting || changing) && (
                <button
                  type="button"
                  onClick={() => {
                    setPasting(false);
                    setChanging(false);
                    setValue('');
                  }}
                  className="self-start text-caption text-fg-secondary underline underline-offset-2 hover:text-fg"
                >
                  Cancel
                </button>
              )}
            </form>
          )}
        </div>
      )}
      {error && (
        <Notice tone="failed" className="mt-2">
          {error}
        </Notice>
      )}
    </li>
  );
}
