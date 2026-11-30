import type { ProviderInfo, ProvidersState } from '@dashagent/types';
import { ArrowUpRight } from 'lucide-react';
import { useState } from 'react';
import { Button, LoadingButton, Notice } from '@dashagent/ui';
import { KeyFields, suggestedKeyName, useKeyChoice } from '@/agents/key-choice';
import { call, errorMessage } from '@/lib/data';

/**
 * Connects a preset provider with a stored key, or switches its key (M6f). The first connect also downloads what the
 * app needs to run providers; its progress shows in the section, so this only says it will take a moment.
 */
export function ConnectProvider({
  provider,
  engineReady,
  onState,
  onDone,
}: {
  provider: ProviderInfo;
  engineReady: boolean;
  onState: (state: ProvidersState) => void;
  onDone: () => void;
}) {
  const key = useKeyChoice({ suggested: suggestedKeyName(provider.id), linked: provider.keyName, label: provider.name });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const switching = provider.keyName !== null;
  const ready = key.valid && key.choice !== provider.keyName;

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const keyName = await key.resolve();
      onState(await call('providers.connect', { providerId: provider.id, keyName }));
      onDone();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) void connect();
      }}
    >
      <h2 className="text-body font-medium text-fg [overflow-wrap:anywhere]">
        {switching ? `${provider.name}’s key` : `Connect ${provider.name}`}
      </h2>
      <p className="text-caption text-fg-secondary [overflow-wrap:anywhere]">
        {provider.description ? `${provider.description}. ` : ''}Its models join your pickers, named “on {provider.name}”.
      </p>
      {provider.keyUrl && /^https:\/\//.test(provider.keyUrl) && (
        <a
          href={provider.keyUrl}
          target="_blank"
          rel="noreferrer noopener"
          title={provider.keyUrl}
          className="mt-1 inline-flex items-baseline gap-0.5 text-caption text-fg-secondary underline decoration-border-strong underline-offset-2 hover:text-fg"
        >
          Get a key
          <ArrowUpRight className="size-3 translate-y-px" strokeWidth={1.75} aria-hidden />
        </a>
      )}

      <div className="mt-4 flex flex-col gap-3">
        <KeyFields id={`provider-key-${provider.id}`} state={key} forWhat={provider.name} autoFocus />
      </div>

      {!engineReady && !error && (
        <p className="mt-3 text-caption text-fg-tertiary">The first connect downloads what Dashagent needs to run providers. It takes a minute or so.</p>
      )}
      {error && (
        <Notice tone="failed" className="mt-3">
          {error}
        </Notice>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <LoadingButton type="submit" variant="primary" size="sm" loading={busy} disabled={!ready}>
          {switching ? 'Switch to this key' : 'Connect'}
        </LoadingButton>
      </div>
    </form>
  );
}
