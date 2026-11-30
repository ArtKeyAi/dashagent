import type { EndpointModel, ProviderInfo, ProvidersState, Tier } from '@dashagent/types';
import { Plus, Search, X } from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  Kbd,
  LoadingButton,
  Notice,
  plural,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useInstant,
} from '@dashagent/ui';
import { KeyFields, suggestedKeyName, useKeyChoice } from '@/agents/key-choice';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { strengthOptions } from './describe';

/** The contract's limit on a provider's models. */
const MAX_MODELS = 200;
/** From this many models, a filter sits above the list. */
const FILTER_FROM = 10;
const saveKeys = platform === 'darwin' ? ['⌘', 'Enter'] : ['Ctrl', 'Enter'];

/**
 * Adds or edits an OpenAI-compatible endpoint (M6f), or sets up a local server (its address prefilled, no key): a
 * name, the base URL (checked as it's typed), an optional stored key, and its models, found at the address or added by
 * id, each with a strength. A strength lets automatic picks use the model; without one it runs only where it's picked.
 */
export function EndpointDialog({
  open,
  onOpenChange,
  instant,
  provider,
  others,
  onState,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  instant: boolean;
  /** The local server or custom endpoint to edit; null adds a new endpoint. */
  provider: ProviderInfo | null;
  /** Every provider, so a new name never repeats one. */
  others: ProviderInfo[];
  onState: (state: ProvidersState) => void;
  /** Where focus goes when it closes: the control that opened it. */
  returnFocus: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        instant={instant}
        className="max-w-[600px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <EndpointForm provider={provider} others={others} onState={onState} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

type Row = EndpointModel & { found?: boolean };

function urlProblem(url: string): string | null {
  const value = url.trim();
  if (value === '') return 'Enter its address, such as https://api.example.com/v1.';
  if (!URL.canParse(value)) return 'This isn’t a full address. Start it with https:// or http://.';
  const { protocol } = new URL(value);
  return protocol === 'https:' || protocol === 'http:' ? null : 'Use an https:// or http:// address.';
}

function EndpointForm({
  provider,
  others,
  onState,
  onClose,
}: {
  provider: ProviderInfo | null;
  others: ProviderInfo[];
  onState: (state: ProvidersState) => void;
  onClose: () => void;
}) {
  const local = provider?.kind === 'local';
  const [name, setName] = useState(provider?.name ?? '');
  const [url, setUrl] = useState(provider?.baseUrl ?? '');
  const [urlTouched, setUrlTouched] = useState(Boolean(provider?.baseUrl));
  const [models, setModels] = useState<Row[]>(provider?.endpointModels ?? []);
  const [filter, setFilter] = useState('');
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState<{ text: string; failed: boolean } | null>(null);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const manualInput = useRef<HTMLInputElement>(null);
  // Picked once, so typing the name never resets the key choice.
  const [suggested] = useState(() => suggestedKeyName(provider?.name ?? 'endpoint'));
  const key = useKeyChoice({ suggested, linked: provider?.keyName ?? null, optional: true, label: provider?.name ?? 'Model provider' });

  const trimmedName = name.trim();
  const nameError = local
    ? null
    : trimmedName === ''
      ? 'Give it a name, such as Team gateway.'
      : others.some((other) => other.id !== provider?.id && other.name.toLocaleLowerCase() === trimmedName.toLocaleLowerCase())
        ? 'Another provider has this name.'
        : null;
  const urlError = urlProblem(url);
  const modelsError = models.length === 0 ? 'Add at least one model: find them at its address, or add one by its id.' : null;
  const valid = !nameError && !urlError && !modelsError && (local || key.valid);
  // Checked once the field is left; an empty one only says so after a Save.
  const showUrlError = tried || (urlTouched && url.trim() !== '') ? urlError : null;

  const find = async () => {
    setUrlTouched(true);
    if (urlError) return;
    setFinding(true);
    setFound(null);
    try {
      // A new key is stored first, so the address can be asked with it.
      const keyName = local ? null : key.adding ? await key.resolve() : key.stored;
      const result = await call('providers.discover', { baseUrl: url.trim(), keyName });
      const known = new Set(models.map((model) => model.id));
      const fresh = result.models.filter((model) => !known.has(model.id));
      const room = Math.max(0, MAX_MODELS - models.length);
      const added = fresh.slice(0, room).map<Row>((model) => ({ id: model.id, ...(model.name ? { name: model.name } : {}), strength: null, found: true }));
      setModels((current) => [...current, ...added]);
      setFound({
        failed: false,
        text:
          result.models.length === 0
            ? 'It lists no models. Add one by its id below.'
            : fresh.length === 0
              ? `Found ${plural(result.models.length, 'model', 'models')}, all already listed.`
              : fresh.length > room
                ? `Found ${plural(result.models.length, 'model', 'models')}. A provider holds ${MAX_MODELS}, so ${plural(added.length, 'was', 'were')} added.`
                : `Found ${plural(result.models.length, 'model', 'models')}${added.length < result.models.length ? `, ${added.length} new` : ''}.`,
      });
    } catch (cause) {
      setFound({ failed: true, text: `Couldn’t list its models: ${errorMessage(cause)}` });
    } finally {
      setFinding(false);
    }
  };

  const addManual = () => {
    const id = manual.trim();
    if (id === '') return;
    if (models.some((model) => model.id === id)) {
      setManualError('It’s already in the list.');
      return;
    }
    if (models.length >= MAX_MODELS) {
      setManualError(`A provider holds up to ${MAX_MODELS} models.`);
      return;
    }
    setModels((current) => [...current, { id, strength: null, found: true }]);
    setManual('');
    setManualError(null);
    manualInput.current?.focus();
  };

  const save = async () => {
    setTried(true);
    setUrlTouched(true);
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const keyName = local ? null : await key.resolve();
      const next = await call('providers.save', {
        provider: {
          ...(provider ? { id: provider.id } : {}),
          name: local ? provider!.name : trimmedName,
          baseUrl: url.trim(),
          keyName,
          models: models.map(({ id, name: label, strength }) => ({ id, ...(label ? { name: label } : {}), strength })),
        },
      });
      onState(next);
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setSaving(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
  };

  const needle = filter.trim().toLocaleLowerCase();
  const shown = needle ? models.filter((model) => `${model.id} ${model.name ?? ''}`.toLocaleLowerCase().includes(needle)) : models;
  const strong = models.filter((model) => model.strength !== null).length;
  const title = local ? (provider!.connected ? provider!.name : `Set up ${provider!.name}`) : provider ? provider.name : 'Add a provider';
  const action = local && !provider!.connected ? `Connect ${provider!.name}` : provider ? 'Save' : 'Add provider';

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="px-6 pt-6">
        <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
        <DialogDescription className="mt-1">
          {local
            ? `${provider!.name} runs models on this computer. Check its address, then find its models.`
            : 'Any OpenAI-compatible endpoint: its address, a key if it needs one, and the models it serves.'}
        </DialogDescription>
      </div>

      <div className="mt-4 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto border-t border-border px-6 py-5">
        {!local && (
          <Field id="endpoint-name" label="Name" hint={`How its models read: “Qwen 3 on ${trimmedName || 'Team gateway'}”.`} error={tried ? nameError : null}>
            <Input
              id="endpoint-name"
              autoFocus={!provider}
              value={name}
              maxLength={60}
              invalid={tried && Boolean(nameError)}
              placeholder="Team gateway"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        )}

        <Field id="endpoint-url" label="Base URL" hint="The address before /models. It usually ends in /v1." error={showUrlError}>
          <Input
            id="endpoint-url"
            type="url"
            value={url}
            maxLength={500}
            invalid={Boolean(showUrlError)}
            placeholder="https://api.example.com/v1"
            className="font-mono text-mono"
            onChange={(event) => {
              setUrl(event.target.value);
              setFound(null);
            }}
            onBlur={() => setUrlTouched(true)}
          />
        </Field>

        {!local && (
          <div className="flex flex-col gap-3">
            <KeyFields id="endpoint-key" state={key} aside="Optional" hint="Sent with every request to this address." forWhat={trimmedName || 'endpoint’s'} />
          </div>
        )}

        <section aria-labelledby="endpoint-models" className="flex flex-col gap-2">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <h3 id="endpoint-models" className="text-label text-fg">
                Models
              </h3>
              <p className="mt-0.5 text-caption text-fg-tertiary">
                Give one a strength and Dashagent may pick it for work of that kind. Without one, it runs only where you pick it.
              </p>
            </div>
            <LoadingButton size="sm" loading={finding} aria-label="Find models" disabled={Boolean(urlError)} onClick={() => void find()}>
              <Search strokeWidth={1.75} aria-hidden />
              Find models
            </LoadingButton>
          </div>

          {found && (
            <Notice tone={found.failed ? 'failed' : 'neutral'} className="mt-1">
              {found.text}
            </Notice>
          )}

          {models.length >= FILTER_FROM && (
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
              <Input
                aria-label="Filter models"
                placeholder={`Filter ${models.length} models`}
                value={filter}
                className="h-7 pl-8"
                onChange={(event) => setFilter(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && filter) {
                    event.preventDefault();
                    event.stopPropagation();
                    setFilter('');
                  }
                }}
              />
            </div>
          )}

          {models.length > 0 && (
            <ul aria-label="Models" className="mt-1 border-t border-border">
              {shown.map((model) => (
                <ModelRow
                  key={model.id}
                  model={model}
                  onStrength={(strength) => setModels((current) => current.map((row) => (row.id === model.id ? { ...row, strength } : row)))}
                  onRemove={() => setModels((current) => current.filter((row) => row.id !== model.id))}
                />
              ))}
              {shown.length === 0 && (
                <li className="border-b border-border py-3 text-caption text-fg-tertiary [overflow-wrap:anywhere]">No model’s id has “{filter.trim()}”.</li>
              )}
            </ul>
          )}

          <div className="mt-1 flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Input
                ref={manualInput}
                aria-label="Add a model by its id"
                value={manual}
                maxLength={200}
                placeholder="Add a model by its id, such as qwen3:32b"
                className="h-7 font-mono text-mono"
                invalid={Boolean(manualError)}
                onChange={(event) => {
                  setManual(event.target.value);
                  setManualError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return;
                  event.preventDefault();
                  addManual();
                }}
              />
              <Button size="sm" disabled={manual.trim() === ''} onClick={addManual}>
                <Plus strokeWidth={1.75} aria-hidden />
                Add
              </Button>
            </div>
            {manualError && (
              <p className="text-caption text-fg">
                <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-status-failed align-middle" />
                {manualError}
              </p>
            )}
            {tried && modelsError && (
              <p className="text-caption text-fg">
                <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-status-failed align-middle" />
                {modelsError}
              </p>
            )}
          </div>
        </section>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-6 py-4">
        {error ? (
          <Notice tone="failed" className="mr-auto min-w-0 flex-1">
            Couldn’t save it: {error}
          </Notice>
        ) : (
          models.length > 0 && (
            <p className="mr-auto text-caption text-fg-tertiary tabular-nums">
              {plural(models.length, 'model', 'models')}
              {strong > 0 ? `, ${strong} used automatically` : ', none used automatically'}
            </p>
          )
        )}
        <Button onClick={onClose}>Cancel</Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <LoadingButton type="submit" variant="primary" loading={saving} aria-label={action} disabled={tried && !valid}>
              {action}
            </LoadingButton>
          </TooltipTrigger>
          <TooltipContent side="top" align="end" className="flex items-center gap-1">
            {saveKeys.map((part) => (
              <Kbd key={part} variant="inverse">
                {part}
              </Kbd>
            ))}
          </TooltipContent>
        </Tooltip>
      </div>
    </form>
  );
}

/** One model: its name (or id), and its strength. */
function ModelRow({ model, onStrength, onRemove }: { model: Row; onStrength: (strength: Tier | null) => void; onRemove: () => void }) {
  const instant = useInstant();
  const label = model.name ?? model.id;
  return (
    <li className={cn('grid grid-cols-[minmax(0,1fr)_10.5rem_auto] items-center gap-2 border-b border-border py-1.5', model.found && 'appear')}>
      <div className="min-w-0">
        <p className={cn('truncate text-body text-fg', !model.name && 'font-mono text-mono')} title={label}>
          {label}
        </p>
        {model.name && model.name !== model.id && (
          <p className="truncate font-mono text-caption text-fg-tertiary" title={model.id}>
            {model.id}
          </p>
        )}
      </div>
      <Select value={model.strength ?? 'none'} onValueChange={(value) => onStrength(value === 'none' ? null : (value as Tier))}>
        <SelectTrigger aria-label={`Strength of ${label}`} className={cn('h-7', model.strength === null && 'text-fg-secondary')} {...instant.trigger}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent instant={instant.instant} align="end" {...instant.content}>
          {strengthOptions.map((option) => (
            <SelectItem key={option.value} value={option.value} description={option.hint}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="ghost" size="sm" className="w-7 px-0" aria-label={`Remove ${label}`} onClick={onRemove}>
        <X strokeWidth={1.75} />
      </Button>
    </li>
  );
}
