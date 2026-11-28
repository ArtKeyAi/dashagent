import { KeyName, type KeyInfo, type McpServer, type RegistryEntry } from '@dashagent/types';
import { ArrowLeft, Check, LogIn, Search, SearchX, TriangleAlert, type LucideIcon } from 'lucide-react';
import { RadioGroup } from 'radix-ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input, LoadingButton, Notice, Skeleton, Spinner } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { BindingField } from './binding-field';
import {
  bindOption,
  canUseKey,
  describeTransport,
  initialBinding,
  isEmpty,
  placeholders,
  suggestServerName,
  type Binding,
} from './bindings';

const SERVER_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MIN_QUERY = 3;

/**
 * "Add from registry": search the official MCP Registry, pick a server and a way to run it, fill its variables. A remote
 * option is probed first (Connect round 2): when it offers sign-in, Sign in comes first and the key fields wait behind
 * "Use an API key instead". `onAdded` says whether the server was added for its sign-in, so the host opens it.
 */
export function RegistryDialog({
  open,
  onOpenChange,
  instant,
  returnFocus,
  existing,
  onAdded,
  onManual,
  initialQuery = '',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  instant: boolean;
  /** Where focus goes when it closes: the control that opened it (there's no Trigger). */
  returnFocus: () => void;
  existing: McpServer[];
  onAdded: (server: McpServer, signIn: boolean) => void;
  onManual: () => void;
  /** The search it opens with: Connect searches by the MCP need's name. */
  initialQuery?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent instant={instant} className="h-[min(680px,calc(100vh-64px))] max-w-[640px]" aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}>
        <RegistryBody existing={existing} onAdded={onAdded} onManual={onManual} onClose={() => onOpenChange(false)} initialQuery={initialQuery} />
      </DialogContent>
    </Dialog>
  );
}

function RegistryBody({
  existing,
  onAdded,
  onManual,
  onClose,
  initialQuery,
}: {
  existing: McpServer[];
  onAdded: (server: McpServer, signIn: boolean) => void;
  onManual: () => void;
  onClose: () => void;
  initialQuery: string;
}) {
  const [chosen, setChosen] = useState<RegistryEntry | null>(null);
  const [keys, setKeys] = useState<KeyInfo[]>([]);
  // The search survives going back from a server, so the user lands where they were.
  const search = useRegistrySearch(initialQuery);

  useEffect(() => {
    call('keys.list', {}).then(setKeys, () => {});
  }, []);

  if (chosen) {
    return (
      <Configure
        entry={chosen}
        keys={keys}
        existing={existing}
        onBack={() => setChosen(null)}
        onAdded={(server, signIn) => {
          onAdded(server, signIn);
          onClose();
        }}
        onClose={onClose}
      />
    );
  }

  return (
    <>
      <div className="px-6 pt-6">
        <DialogTitle>Add from the MCP Registry</DialogTitle>
        <DialogDescription className="mt-1">Search the official registry of MCP servers by name or what they do.</DialogDescription>
        <div className="relative mt-4">
          <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
          <Input
            autoFocus
            type="search"
            aria-label="Search the registry"
            value={search.query}
            maxLength={200}
            placeholder="github, notion, browser…"
            className="pl-8"
            onChange={(event) => search.setQuery(event.target.value)}
          />
          {search.loading && <Spinner className="absolute top-2.5 right-2.5 text-fg-tertiary" />}
        </div>
      </div>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto border-t border-border px-3 py-2" aria-live="polite">
        <SearchResults search={search} onChoose={setChosen} onManual={onManual} />
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border px-6 py-4">
        <Button variant="ghost" onClick={onManual}>
          Add one by hand
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </>
  );
}

type SearchState = ReturnType<typeof useRegistrySearch>;

/** A debounced search: nothing under three characters, and a late answer never replaces a newer one. */
function useRegistrySearch(initialQuery: string) {
  const [query, setQuery] = useState(initialQuery);
  const [entries, setEntries] = useState<RegistryEntry[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const trimmed = query.trim();

  useEffect(() => {
    const id = ++seq.current;
    if (trimmed.length < MIN_QUERY) {
      setEntries(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    const timer = setTimeout(() => {
      call('mcp.search', { query: trimmed, cursor: null }).then(
        (page) => {
          if (id !== seq.current) return;
          setEntries(page.entries);
          setCursor(page.nextCursor);
          setError(null);
          setLoading(false);
        },
        (cause: unknown) => {
          if (id !== seq.current) return;
          setError(errorMessage(cause));
          setLoading(false);
        },
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [trimmed]);

  const loadMore = async () => {
    if (!cursor) return;
    const id = seq.current;
    setLoadingMore(true);
    try {
      const page = await call('mcp.search', { query: trimmed, cursor });
      if (id !== seq.current) return;
      setEntries((current) => [...(current ?? []), ...page.entries]);
      setCursor(page.nextCursor);
    } catch (cause) {
      if (id === seq.current) setError(errorMessage(cause));
    } finally {
      setLoadingMore(false);
    }
  };

  return { query, setQuery, trimmed, entries, cursor, loading, loadingMore, error, loadMore };
}

function SearchResults({
  search,
  onChoose,
  onManual,
}: {
  search: SearchState;
  onChoose: (entry: RegistryEntry) => void;
  onManual: () => void;
}) {
  if (search.trimmed.length < MIN_QUERY) {
    return (
      <Hint icon={Search} title="Search by name or purpose">
        Type at least {MIN_QUERY} characters, like <span className="font-mono text-fg">git</span> or{' '}
        <span className="font-mono text-fg">browser</span>.
      </Hint>
    );
  }
  if (search.error && !search.entries) {
    return (
      <Hint icon={TriangleAlert} title="The registry didn't answer">
        {search.error}
      </Hint>
    );
  }
  if (!search.entries) {
    return (
      <ul aria-label="Searching" aria-busy className="flex flex-col">
        {[0, 1, 2, 3].map((row) => (
          <li key={row} className="flex flex-col gap-1.5 px-3 py-3">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-full max-w-[420px]" />
          </li>
        ))}
      </ul>
    );
  }
  if (search.entries.length === 0) {
    return (
      <Hint
        icon={SearchX}
        title={`No servers match “${search.trimmed}”`}
        action={
          <Button size="sm" onClick={onManual}>
            Add one by hand
          </Button>
        }
      >
        Try another word, or add the server yourself if you know its command or URL.
      </Hint>
    );
  }
  return (
    <>
      <ul aria-label="Registry servers" className={cn('flex flex-col', search.loading && 'opacity-60')}>
        {search.entries.map((entry) => (
          <li key={`${entry.name}@${entry.version}`}>
            <button
              type="button"
              onClick={() => onChoose(entry)}
              className="flex w-full min-w-0 flex-col gap-0.5 rounded-sm px-3 py-2.5 text-left transition-colors duration-120 ease-out hover:bg-bg-muted"
            >
              <span className="flex min-w-0 items-baseline gap-3">
                <span className="min-w-0 truncate text-body font-medium text-fg">{entry.title ?? entry.name}</span>
                <span className="ml-auto max-w-[40%] shrink-0 truncate font-mono text-caption text-fg-tertiary" title={entry.version}>
                  {entry.version}
                </span>
              </span>
              <span className="line-clamp-2 text-caption text-fg-secondary [overflow-wrap:anywhere]">{entry.description}</span>
              {entry.title && (
                <span className="truncate font-mono text-caption text-fg-tertiary" title={entry.name}>
                  {entry.name}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {search.error && (
        <Notice tone="failed" className="px-3 py-2">
          {search.error}
        </Notice>
      )}
      {search.cursor && (
        <div className="flex justify-center py-3">
          <LoadingButton size="sm" variant="ghost" loading={search.loadingMore} onClick={() => void search.loadMore()}>
            Show more
          </LoadingButton>
        </div>
      )}
    </>
  );
}

function Hint({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <Icon className="size-5 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
      <p className="mt-3 text-body font-medium text-balance text-fg [overflow-wrap:anywhere]">{title}</p>
      <p className="mt-1 max-w-[400px] text-body text-balance text-fg-secondary [overflow-wrap:anywhere]">{children}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Step two: the name agents see, how to run it, and where each variable's value comes from. */
function Configure({
  entry,
  keys,
  existing,
  onBack,
  onAdded,
  onClose,
}: {
  entry: RegistryEntry;
  keys: KeyInfo[];
  existing: McpServer[];
  onBack: () => void;
  onAdded: (server: McpServer, signIn: boolean) => void;
  onClose: () => void;
}) {
  const [optionIndex, setOptionIndex] = useState(0);
  const option = entry.options[optionIndex];
  const keyNames = useMemo(() => keys.map((key) => key.name), [keys]);
  const startBindings = (index: number) => {
    const chosen = entry.options[index];
    if (!chosen) return {};
    return Object.fromEntries(
      chosen.variables.map((variable) => [variable.name, initialBinding(variable, canUseKey(chosen, variable.name), keyNames)]),
    );
  };
  const [name, setName] = useState(() => suggestServerName(entry.name));
  const [bindings, setBindings] = useState<Record<string, Binding>>(() => startBindings(0));
  const [tried, setTried] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sign in first: the remote options whose URL has nothing left to fill are asked whether they offer a sign-in,
  // before any key is asked for. A "Checking" line holds the answer's place, so nothing jumps.
  const probeable = useMemo(
    () =>
      entry.options.flatMap((item, index) =>
        item.kind === 'remote' && item.transport.type === 'http' && placeholders(item.transport.url).length === 0 ? [{ index, url: item.transport.url }] : [],
      ),
    [entry],
  );
  const [probe, setProbe] = useState<'checking' | number | null>(probeable.length > 0 ? 'checking' : null);
  const [keyInstead, setKeyInstead] = useState(false);
  useEffect(() => {
    if (probeable.length === 0) return;
    let live = true;
    void Promise.all(probeable.map(({ index, url }) => call('mcp.probe', { url }).then((answer) => (answer.signIn ? index : null), () => null))).then((answers) => {
      if (!live) return;
      const index = answers.find((answer) => answer !== null) ?? null;
      setProbe(index);
      if (index !== null) {
        setOptionIndex(index);
        setBindings(startBindings(index));
      }
    });
    return () => {
      live = false;
    };
  }, [probeable]);
  const signInOffered = typeof probe === 'number' && probe === optionIndex;
  const signInFirst = signInOffered && !keyInstead;

  const nameError = !SERVER_NAME.test(name)
    ? 'Use lowercase letters, digits, - and _, starting with a letter or digit.'
    : existing.some((server) => server.name === name)
      ? 'You already have a server with this name. Pick another.'
      : null;

  const variableError = (variableName: string): string | null => {
    const variable = option?.variables.find((v) => v.name === variableName);
    const binding = bindings[variableName];
    if (!variable || !binding) return null;
    // An optional new key with no value is simply skipped; its name only matters once there's a value to store.
    if (binding.kind === 'newKey' && binding.value !== '') {
      if (binding.keyName === '') return 'Give the new key a name.';
      if (!KeyName.safeParse(binding.keyName).success) return 'Key names use capitals, digits and underscores, starting with a letter.';
      if (keyNames.includes(binding.keyName)) return 'A key with this name exists. Choose it under Stored key.';
    }
    if (variable.required && isEmpty(binding)) return 'Required.';
    return null;
  };
  const errors = option ? option.variables.map((v) => variableError(v.name)) : [];
  const valid = option !== undefined && !nameError && (signInFirst || errors.every((e) => e === null));

  const add = async () => {
    setTried(true);
    if (!valid || !option) return;
    setAdding(true);
    setError(null);
    try {
      const transport = bindOption(option, bindings);
      for (const binding of Object.values(bindings)) {
        if (binding.kind === 'newKey' && binding.value !== '') {
          await call('keys.set', { name: binding.keyName, value: binding.value, label: `${entry.title ?? name} MCP server` });
        }
      }
      onAdded(await call('mcp.add', { name, title: entry.title, registryName: entry.name, transport }), false);
    } catch (cause) {
      setError(errorMessage(cause));
      setAdding(false);
    }
  };

  /** Added as `oauth`, with no key: secret variables and the header entries that held them are left out. */
  const signIn = async () => {
    setTried(true);
    if (!option || nameError) return;
    setAdding(true);
    setError(null);
    try {
      const plain = Object.fromEntries(Object.entries(bindings).filter(([, binding]) => binding.kind === 'value'));
      const transport = bindOption(option, plain);
      onAdded(await call('mcp.add', { name, title: entry.title, registryName: entry.name, transport, auth: 'oauth' }), true);
    } catch (cause) {
      setError(errorMessage(cause));
      setAdding(false);
    }
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (adding || probe === 'checking') return;
        void (signInFirst ? signIn() : add());
      }}
    >
      <div className="flex items-start gap-2 px-6 pt-6">
        <Button variant="ghost" size="sm" className="-ml-2 w-7 px-0" aria-label="Back to search" onClick={onBack}>
          <ArrowLeft strokeWidth={1.75} />
        </Button>
        <div className="min-w-0">
          <DialogTitle className="[overflow-wrap:anywhere]">{entry.title ?? entry.name}</DialogTitle>
          <p className="truncate font-mono text-caption text-fg-tertiary" title={`${entry.name} ${entry.version}`}>
            {entry.title ? `${entry.name} · ${entry.version}` : entry.version}
          </p>
        </div>
      </div>
      <p className="mt-2 line-clamp-2 px-6 text-body text-fg-secondary [overflow-wrap:anywhere]">{entry.description}</p>

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto border-t border-border px-6 py-5">
        {!option ? (
          <Notice tone="failed">This server has no way to run on this computer.</Notice>
        ) : (
          <div className="flex flex-col gap-6">
            <Field
              id="registry-name"
              label="Name"
              hint="The short name your agents see for this server."
              error={tried || name !== suggestServerName(entry.name) ? nameError : null}
            >
              <Input
                id="registry-name"
                value={name}
                maxLength={64}
                invalid={Boolean(nameError) && tried}
                className="font-mono text-mono"
                onChange={(event) => setName(event.target.value.toLowerCase())}
              />
            </Field>

            {probe === 'checking' ? (
              <div className="flex min-h-16 flex-col gap-1" aria-live="polite">
                <span className="text-label text-fg">How it connects</span>
                <p className="flex items-center gap-2 text-body text-fg-secondary">
                  <Spinner className="text-fg-tertiary" />
                  Checking whether it offers a sign-in
                </p>
              </div>
            ) : (
              <>
            {entry.options.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-label text-fg" id="registry-options">
                  How to run it
                </span>
                <RadioGroup.Root
                  aria-labelledby="registry-options"
                  value={String(optionIndex)}
                  onValueChange={(value) => {
                    setOptionIndex(Number(value));
                    setBindings(startBindings(Number(value)));
                  }}
                  className="flex flex-col gap-1.5"
                >
                  {entry.options.map((item, index) => (
                    <RadioGroup.Item
                      key={`${item.kind}-${index}`}
                      value={String(index)}
                      className="flex w-full min-w-0 items-start gap-3 rounded-sm border border-border px-3 py-2 text-left transition-colors duration-120 ease-out hover:bg-bg-muted data-[state=checked]:border-border-strong data-[state=checked]:bg-bg-emphasis"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-body text-fg [overflow-wrap:anywhere]">{item.label}</span>
                        <span className="block truncate font-mono text-caption text-fg-tertiary" title={describeTransport(item.transport)}>
                          {describeTransport(item.transport)}
                        </span>
                      </span>
                      <Check
                        className={cn('mt-0.5 size-4 shrink-0 text-fg', index !== optionIndex && 'opacity-0')}
                        strokeWidth={1.75}
                        aria-hidden
                      />
                    </RadioGroup.Item>
                  ))}
                </RadioGroup.Root>
              </div>
            )}
            {entry.options.length === 1 && (
              <div className="flex flex-col gap-1">
                <span className="text-label text-fg">Runs with</span>
                <p className="font-mono text-caption text-fg-secondary [overflow-wrap:anywhere]">{describeTransport(option.transport)}</p>
              </div>
            )}

            {signInFirst ? (
              <div className="appear flex flex-col gap-1">
                <span className="text-label text-fg">Sign-in</span>
                <p className="text-body text-fg-secondary [overflow-wrap:anywhere]">
                  {entry.title ?? name} offers its own sign-in, so no key is stored. Dashagent adds it and opens the sign-in page in your browser.
                </p>
                {option.variables.some((variable) => variable.secret) && (
                  <button
                    type="button"
                    onClick={() => setKeyInstead(true)}
                    className="mt-1 self-start text-caption text-fg-secondary underline decoration-border-strong underline-offset-2 transition-colors duration-120 ease-out hover:text-fg"
                  >
                    Use an API key instead
                  </button>
                )}
              </div>
            ) : (
            option.variables.length > 0 && (
              <div className="flex flex-col gap-5">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-label text-fg">Settings</p>
                  {signInOffered && (
                    <button
                      type="button"
                      onClick={() => setKeyInstead(false)}
                      className="text-caption text-fg-secondary underline decoration-border-strong underline-offset-2 transition-colors duration-120 ease-out hover:text-fg"
                    >
                      Sign in instead
                    </button>
                  )}
                </div>
                {option.variables.map((variable, index) => (
                  <BindingField
                    key={`${optionIndex}-${variable.name}`}
                    id={`registry-var-${index}`}
                    variable={variable}
                    keyable={canUseKey(option, variable.name)}
                    keys={keys}
                    binding={bindings[variable.name] ?? { kind: 'value', value: '' }}
                    onChange={(binding) => setBindings((current) => ({ ...current, [variable.name]: binding }))}
                    error={tried || errors[index] !== 'Required.' ? errors[index] : null}
                  />
                ))}
              </div>
            )
            )}
              </>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-6 py-4">
        {error && (
          <Notice tone="failed" className="mr-auto min-w-0 flex-1">
            Couldn't add it: {error}
          </Notice>
        )}
        <Button onClick={onClose}>Cancel</Button>
        <LoadingButton type="submit" variant="primary" loading={adding} disabled={!option || probe === 'checking' || (tried && !valid)}>
          {signInFirst ? (
            <>
              <LogIn strokeWidth={1.75} aria-hidden />
              Sign in
            </>
          ) : (
            'Add server'
          )}
        </LoadingButton>
      </div>
    </form>
  );
}
