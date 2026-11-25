import type { BoundValue, KeyInfo, McpServer, McpTransport } from '@dashagent/types';
import { Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { LoadingButton } from '@/components/ui/spinner';
import { Segmented } from '@/components/ui/tabs';
import { call, errorMessage } from '@/lib/data';

const SERVER_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

type Row = { id: number; name: string; kind: 'key' | 'value'; keyName: string; format: string; value: string };

/** A server that isn't in the registry: a command to start (stdio) or a URL (http), with its variables or headers. */
export function ManualServerDialog({
  open,
  onOpenChange,
  instant,
  returnFocus,
  existing,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  instant: boolean;
  /** Where focus goes when it closes: the control that opened it (there's no Trigger). */
  returnFocus: () => void;
  existing: McpServer[];
  onAdded: (server: McpServer) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent instant={instant} className="max-w-[600px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}>
        <ManualBody existing={existing} onAdded={onAdded} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ManualBody({ existing, onAdded, onClose }: { existing: McpServer[]; onAdded: (server: McpServer) => void; onClose: () => void }) {
  const [keys, setKeys] = useState<KeyInfo[]>([]);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [type, setType] = useState<'stdio' | 'http'>('stdio');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [url, setUrl] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [tried, setTried] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call('keys.list', {}).then(setKeys, () => {});
  }, []);

  const what = type === 'stdio' ? 'variable' : 'header';
  const nameError =
    name === ''
      ? 'Give it a short name, such as github.'
      : !SERVER_NAME.test(name)
        ? 'Use lowercase letters, digits, - and _, starting with a letter or digit.'
        : existing.some((server) => server.name === name)
          ? 'You already have a server with this name.'
          : null;
  const targetError =
    type === 'stdio'
      ? command.trim() === ''
        ? 'Enter the command that starts the server, such as npx.'
        : null
      : !URL.canParse(url.trim())
        ? 'Enter the full URL, starting with https://.'
        : null;
  const rowError = (row: Row): string | null => {
    if (row.name.trim() === '') return `Give the ${what} a name.`;
    if (rows.filter((other) => other.name.trim() === row.name.trim()).length > 1) return `Two ${what}s have this name.`;
    if (row.kind === 'key' && row.keyName === '') return 'Choose a stored key.';
    if (row.kind === 'key' && row.format !== '' && !row.format.includes('{key}')) return 'The format needs {key} where the key goes.';
    return null;
  };
  const valid = !nameError && !targetError && rows.every((row) => rowError(row) === null);

  const update = (id: number, change: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...change } : row)));

  const add = async () => {
    setTried(true);
    if (!valid) return;
    setAdding(true);
    setError(null);
    const values: Record<string, BoundValue> = Object.fromEntries(
      rows.map((row) => [
        row.name.trim(),
        row.kind === 'value'
          ? { value: row.value }
          : row.format !== '' && row.format !== '{key}'
            ? { key: row.keyName, template: row.format }
            : { key: row.keyName },
      ]),
    );
    const transport: McpTransport =
      type === 'stdio'
        ? {
            type,
            command: command.trim(),
            args: args.split('\n').map((line) => line.trim()).filter(Boolean),
            env: values,
          }
        : { type, url: url.trim(), headers: values };
    try {
      onAdded(await call('mcp.add', { name, title: title.trim() || null, registryName: null, transport }));
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setAdding(false);
    }
  };

  return (
    <form noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (!adding) void add();
      }}
    >
      <div className="px-6 pt-6">
        <DialogTitle>Add a server by hand</DialogTitle>
        <DialogDescription className="mt-1">For a server that isn't in the registry, or one you run yourself.</DialogDescription>
      </div>

      <div className="mt-4 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto border-t border-border px-6 py-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="manual-name" label="Name" hint="The short name your agents see." error={tried ? nameError : null}>
            <Input
              id="manual-name"
              autoFocus
              value={name}
              maxLength={64}
              invalid={tried && Boolean(nameError)}
              placeholder="github"
              className="font-mono text-mono"
              onChange={(event) => setName(event.target.value.toLowerCase().replace(/\s+/g, '-'))}
            />
          </Field>
          <Field id="manual-title" label="Title" aside="Optional">
            <Input id="manual-title" value={title} maxLength={200} placeholder="GitHub" onChange={(event) => setTitle(event.target.value)} />
          </Field>
        </div>

        <Segmented
          aria-label="How the server runs"
          value={type}
          onValueChange={setType}
          options={[
            { value: 'stdio', label: 'Command (stdio)' },
            { value: 'http', label: 'URL (http)' },
          ]}
          className="self-start"
        />

        {type === 'stdio' ? (
          <>
            <Field id="manual-command" label="Command" error={tried ? targetError : null}>
              <Input
                id="manual-command"
                value={command}
                invalid={tried && Boolean(targetError)}
                placeholder="npx"
                className="font-mono text-mono"
                onChange={(event) => setCommand(event.target.value)}
              />
            </Field>
            <Field id="manual-args" label="Arguments" aside="One per line">
              <Textarea
                id="manual-args"
                rows={3}
                value={args}
                placeholder={'-y\n@modelcontextprotocol/server-github'}
                className="font-mono text-mono"
                onChange={(event) => setArgs(event.target.value)}
              />
            </Field>
          </>
        ) : (
          <Field id="manual-url" label="URL" error={tried ? targetError : null}>
            <Input
              id="manual-url"
              type="url"
              value={url}
              invalid={tried && Boolean(targetError)}
              placeholder="https://example.com/mcp"
              className="font-mono text-mono"
              onChange={(event) => setUrl(event.target.value)}
            />
          </Field>
        )}

        <div className="flex flex-col gap-2">
          <span className="text-label text-fg">{type === 'stdio' ? 'Environment variables' : 'Headers'}</span>
          {rows.map((row) => (
            <ValueRow
              key={row.id}
              row={row}
              keys={keys}
              what={what}
              error={tried ? rowError(row) : null}
              onChange={(change) => update(row.id, change)}
              onRemove={() => setRows((current) => current.filter((item) => item.id !== row.id))}
            />
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 self-start"
            onClick={() =>
              setRows((current) => [
                ...current,
                { id: Date.now(), name: '', kind: keys.length ? 'key' : 'value', keyName: '', format: '', value: '' },
              ])
            }
          >
            <Plus strokeWidth={1.75} aria-hidden />
            Add {what}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-6 py-4">
        {error && (
          <Notice tone="failed" className="mr-auto min-w-0 flex-1">
            Couldn't add it: {error}
          </Notice>
        )}
        <Button onClick={onClose}>Cancel</Button>
        <LoadingButton type="submit" variant="primary" loading={adding} disabled={tried && !valid}>
          Add server
        </LoadingButton>
      </div>
    </form>
  );
}

function ValueRow({
  row,
  keys,
  what,
  error,
  onChange,
  onRemove,
}: {
  row: Row;
  keys: KeyInfo[];
  what: string;
  error: string | null;
  onChange: (change: Partial<Row>) => void;
  onRemove: () => void;
}) {
  return (
    <div className="appear flex flex-col gap-1.5">
      <div className="grid grid-cols-[minmax(0,10rem)_auto_minmax(0,1fr)_auto] items-center gap-2">
        <Input
          aria-label={`${what} name`}
          value={row.name}
          placeholder={what === 'variable' ? 'API_TOKEN' : 'Authorization'}
          className="font-mono text-mono"
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <Segmented
          aria-label={`Where the ${what} comes from`}
          value={row.kind}
          onValueChange={(kind) => onChange({ kind })}
          options={[
            { value: 'key', label: 'Key' },
            { value: 'value', label: 'Value' },
          ]}
        />
        {row.kind === 'key' ? (
          <Select value={row.keyName} onValueChange={(keyName) => onChange({ keyName })}>
            <SelectTrigger aria-label="Stored key">
              <SelectValue placeholder={keys.length ? 'Choose a key' : 'No stored keys yet'} />
            </SelectTrigger>
            <SelectContent>
              {keys.map((key) => (
                <SelectItem key={key.name} value={key.name} description={key.label}>
                  <span className="font-mono text-mono">{key.name}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            aria-label={`${what} value`}
            value={row.value}
            className="font-mono text-mono"
            onChange={(event) => onChange({ value: event.target.value })}
          />
        )}
        <Button variant="ghost" size="sm" className="w-7 px-0" aria-label={`Remove ${row.name || what}`} onClick={onRemove}>
          <X strokeWidth={1.75} />
        </Button>
      </div>
      {/* A header often wraps its key, as in "Bearer {key}". */}
      {row.kind === 'key' && what === 'header' && (
        <div className="flex items-center gap-2 pl-0.5">
          <label htmlFor={`format-${row.id}`} className="text-caption text-fg-secondary">
            Format
          </label>
          <Input
            id={`format-${row.id}`}
            value={row.format}
            placeholder="Bearer {key}"
            className="h-7 max-w-56 font-mono text-mono"
            onChange={(event) => onChange({ format: event.target.value })}
          />
          <span className="text-caption text-fg-tertiary">Leave empty to send the key alone.</span>
        </div>
      )}
      {error && (
        <p className="text-caption text-fg [overflow-wrap:anywhere]">
          <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-status-failed align-middle" />
          {error}
        </p>
      )}
    </div>
  );
}
