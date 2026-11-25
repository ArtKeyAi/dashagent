import { KeyName, type AgentInfo, type KeyInfo } from '@dashagent/types';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { LoadingButton, Spinner } from '@/components/ui/spinner';
import { Segmented } from '@/components/ui/tabs';
import { call, errorMessage } from '@/lib/data';
import { useInstant } from '@/lib/use-instant';
import { connectableProviders, providerName, suggestedKeyName } from './describe';

const NEW_KEY = '__new__';

/**
 * Links a model provider to a key from the keychain: OpenCode's providers, or Codex on an API key.
 * Picks a stored key or adds one inline; a key's value is never shown back.
 */
export function ConnectForm({ agent, onDone }: { agent: AgentInfo; onDone: () => void }) {
  const providers = connectableProviders(agent.id);
  const [provider, setProvider] = useState(providers[0] ?? '');
  const [keys, setKeys] = useState<KeyInfo[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState('');
  const [newName, setNewName] = useState(suggestedKeyName(provider));
  const [newValue, setNewValue] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const instant = useInstant();
  const isCodex = agent.id === 'codex';

  useEffect(() => {
    call('keys.list', {}).then(setKeys, (cause: unknown) => setLoadError(errorMessage(cause)));
  }, []);

  // Default to the key already linked to this provider, else the one named for it, else the first, else a new one.
  useEffect(() => {
    if (!keys) return;
    const suggested = suggestedKeyName(provider);
    const linked = agent.connections.find((item) => item.provider === provider)?.keyName;
    setNewName(suggested);
    setChoice(
      (linked && keys.some((key) => key.name === linked) ? linked : null) ??
        keys.find((key) => key.name === suggested)?.name ??
        keys[0]?.name ??
        NEW_KEY,
    );
  }, [keys, provider, agent.connections]);

  // Providers linked to a stored key in the app. The user's own OpenCode sign-ins aren't listed, so they stay untouched.
  const connected = agent.connections;
  const linkedKey = connected.find((item) => item.provider === provider)?.keyName ?? null;

  const nameCheck = KeyName.safeParse(newName);
  const nameTaken = keys?.some((key) => key.name === newName) ?? false;
  const nameError =
    choice !== NEW_KEY || newName === ''
      ? null
      : !nameCheck.success
        ? 'Use capitals, digits and underscores, starting with a letter.'
        : nameTaken
          ? 'A key with this name exists. Pick it from the list instead.'
          : null;
  const ready =
    choice !== '' && (choice !== NEW_KEY || (newName !== '' && !nameError && newValue !== '')) &&
    choice !== linkedKey;

  const connect = async () => {
    setBusy('connect');
    setError(null);
    try {
      let keyName = choice;
      if (choice === NEW_KEY) {
        await call('keys.set', { name: newName, value: newValue, label: `${providerName(provider)} for ${agent.name}` });
        keyName = newName;
      }
      await call('agents.connect', { agentId: agent.id, provider, keyName });
      onDone();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(null);
    }
  };

  const disconnect = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await call('agents.connect', { agentId: agent.id, provider: id, keyName: null });
      onDone();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(null);
    }
  };


  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) void connect();
      }}
    >
      <h2 className="text-body font-medium text-fg">{isCodex ? 'Use an API key' : 'Connect a provider'}</h2>
      <p className="text-caption text-fg-secondary">
        {isCodex
          ? 'Pipelines run Codex on an OpenAI API key. Your ChatGPT sign-in stays as it is.'
          : `${agent.name} runs models from the providers you connect, with keys from your system keychain.`}
      </p>


      <div className="mt-4 flex flex-col gap-3">
        {providers.length > 1 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-label text-fg" id={`provider-${agent.id}`}>
              Provider
            </span>
            <Segmented
              aria-label="Provider"
              value={provider}
              onValueChange={setProvider}
              options={providers.map((id) => ({ value: id, label: providerName(id) }))}
              className="self-start"
            />
          </div>
        )}

        {loadError ? (
          <Notice tone="failed">Couldn't list your keys: {loadError}</Notice>
        ) : keys === null ? (
          <p className="flex h-8 items-center gap-2 text-caption text-fg-tertiary">
            <Spinner /> Loading your keys
          </p>
        ) : (
          <Field id={`connect-key-${agent.id}`} label="Key">
            <Select value={choice} onValueChange={setChoice}>
              <SelectTrigger id={`connect-key-${agent.id}`} autoFocus={providers.length === 1} {...instant.trigger}>
                <SelectValue placeholder="Choose a key" />
              </SelectTrigger>
              <SelectContent instant={instant.instant} {...instant.content}>
                {keys.map((key) => (
                  <SelectItem key={key.name} value={key.name} description={key.label}>
                    <span className="font-mono text-mono">{key.name}</span>
                  </SelectItem>
                ))}
                {keys.length > 0 && <SelectSeparator />}
                <SelectItem value={NEW_KEY}>Add a new key</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        )}

        {choice === NEW_KEY && keys && (
          <div className="appear flex flex-col gap-3">
            <Field id={`connect-name-${agent.id}`} label="Key name" error={nameError}>
              <Input
                id={`connect-name-${agent.id}`}
                value={newName}
                invalid={Boolean(nameError)}
                maxLength={64}
                className="font-mono text-mono"
                onChange={(event) => setNewName(event.target.value.toUpperCase().replace(/[\s-]+/g, '_'))}
              />
            </Field>
            <Field id={`connect-value-${agent.id}`} label="Value" hint="Stored in your system keychain. It won't be shown again.">
              <Input
                id={`connect-value-${agent.id}`}
                type="password"
                autoComplete="off"
                value={newValue}
                maxLength={4096}
                placeholder={`Paste your ${providerName(provider)} key`}
                onChange={(event) => setNewValue(event.target.value)}
              />
            </Field>
          </div>
        )}
      </div>

      {/* Linked keys come after the picker, so the popover's first focus never lands on Disconnect. */}
      {keys !== null && connected.length > 0 && (
        <ul aria-label="Connected providers" className="mt-4 flex flex-col border-y border-border">
          {connected.map(({ provider: id, keyName }) => (
            <li key={id} className="flex min-h-9 items-center gap-3 py-1 text-body">
              <span className="shrink-0 text-fg">{providerName(id)}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-caption text-fg-secondary" title={keyName}>
                {keyName}
              </span>
              <LoadingButton
                variant="ghost"
                size="sm"
                loading={busy === id}
                disabled={busy !== null && busy !== id}
                onClick={() => disconnect(id)}
              >
                Disconnect
              </LoadingButton>
            </li>
          ))}
        </ul>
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
        <LoadingButton
          type="submit"
          variant="primary"
          size="sm"
          loading={busy === 'connect'}
          disabled={!ready || (busy !== null && busy !== 'connect')}
        >
          {linkedKey ? 'Switch to this key' : isCodex ? 'Use this key' : `Connect ${providerName(provider)}`}
        </LoadingButton>
      </div>
    </form>
  );
}
