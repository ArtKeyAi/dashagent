import type { KeyInfo, McpVariable } from '@dashagent/types';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Segmented } from '@/components/ui/tabs';
import { useInstant } from '@/lib/use-instant';
import { cn } from '@/lib/utils';
import { suggestKeyName, type Binding } from './bindings';

const kinds: Array<{ value: Binding['kind']; label: string }> = [
  { value: 'key', label: 'Stored key' },
  { value: 'newKey', label: 'New key' },
  { value: 'value', label: 'Value' },
];

/** Where one registry variable gets its value: a stored key, a new key, or plain text. */
export function BindingField({
  id,
  variable,
  keyable,
  keys,
  binding,
  onChange,
  error,
}: {
  id: string;
  variable: McpVariable;
  keyable: boolean;
  keys: KeyInfo[];
  binding: Binding;
  onChange: (binding: Binding) => void;
  error?: string | null;
}) {
  const instant = useInstant();
  const suggested = suggestKeyName(variable.name);

  const switchTo = (kind: Binding['kind']) => {
    if (kind === 'key') onChange({ kind, keyName: keys.some((k) => k.name === suggested) ? suggested : (keys[0]?.name ?? '') });
    else if (kind === 'newKey') onChange({ kind, keyName: suggested, value: '' });
    else onChange({ kind, value: variable.default ?? '' });
  };

  return (
    <div role="group" aria-labelledby={`${id}-label`} className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label id={`${id}-label`} htmlFor={id} className="min-w-0 font-mono text-mono text-fg [overflow-wrap:anywhere]">
          {variable.name}
        </label>
        <span className="shrink-0 text-caption text-fg-tertiary">
          {variable.required ? 'Required' : 'Optional'}
          {variable.secret ? ' · Secret' : ''}
        </span>
      </div>
      {variable.description && (
        <p className="text-caption text-fg-secondary [overflow-wrap:anywhere]">{variable.description}</p>
      )}
      <div className="mt-0.5 flex flex-col items-start gap-2">
        {keyable && (variable.secret || binding.kind !== 'value') && (
          <Segmented
            aria-label={`Where ${variable.name} comes from`}
            value={binding.kind}
            onValueChange={switchTo}
            options={kinds}
          />
        )}
        {binding.kind === 'key' &&
          (keys.length === 0 ? (
            <p className="flex h-8 items-center text-caption text-fg-tertiary">No stored keys yet. Add a new one.</p>
          ) : (
            <Select value={binding.keyName} onValueChange={(keyName) => onChange({ kind: 'key', keyName })}>
              <SelectTrigger id={id} invalid={Boolean(error)} className="w-full" {...instant.trigger}>
                <SelectValue placeholder="Choose a key" />
              </SelectTrigger>
              <SelectContent instant={instant.instant} {...instant.content}>
                {keys.map((key) => (
                  <SelectItem key={key.name} value={key.name} description={key.label}>
                    <span className="font-mono text-mono">{key.name}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ))}
        {binding.kind === 'newKey' && (
          <div className="grid w-full gap-2 sm:grid-cols-2">
            <Input
              aria-label="New key name"
              value={binding.keyName}
              maxLength={64}
              invalid={Boolean(error)}
              className="font-mono text-mono"
              onChange={(event) =>
                onChange({ ...binding, keyName: event.target.value.toUpperCase().replace(/[\s-]+/g, '_') })
              }
            />
            <Input
              id={id}
              aria-label="New key value"
              type="password"
              autoComplete="off"
              value={binding.value}
              maxLength={4096}
              placeholder="Paste the key"
              className=""
              onChange={(event) => onChange({ ...binding, value: event.target.value })}
            />
          </div>
        )}
        {binding.kind === 'value' && (
          <Input
            id={id}
            type={variable.secret ? 'password' : 'text'}
            autoComplete="off"
            value={binding.value}
            invalid={Boolean(error)}
            placeholder={variable.default ?? (variable.required ? '' : 'Leave empty to skip')}
            className={cn(!variable.secret && 'font-mono text-mono')}
            onChange={(event) => onChange({ kind: 'value', value: event.target.value })}
          />
        )}
      </div>
      {error && (
        <p className="text-caption text-fg [overflow-wrap:anywhere]">
          <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-status-failed align-middle" />
          {error}
        </p>
      )}
    </div>
  );
}
