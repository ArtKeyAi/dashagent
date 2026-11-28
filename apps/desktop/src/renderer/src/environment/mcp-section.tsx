import type { McpServer, McpTestResult } from '@dashagent/types';
import { Check, ChevronRight, KeyRound, LogIn, Plus, Server, Trash2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger, Button, cn, EmptyState, Kbd, LoadingButton, Notice, plural, Skeleton, Spinner, StatusDot, Tooltip, TooltipContent, TooltipTrigger, useInstant } from '@dashagent/ui';
import { call, errorMessage, listen } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { describeTransport, missingKey } from './bindings';
import { ManualServerDialog } from './manual-server-dialog';
import { RegistryDialog } from './registry-dialog';
import { SectionHeader, ShortcutHint } from './section-header';

type TestState = { state: 'testing' } | { state: 'done'; result: McpTestResult } | { state: 'error'; message: string };

/**
 * MCP servers every pipeline can use: the list, Test (start once, list tools) and Remove; add from the registry or by
 * hand. A server you sign in to shows its sign-in with Sign in or Sign out, and each server says which pipelines use it.
 */
export function McpSection({ onAddKey }: { onAddKey: (name: string) => void }) {
  const [servers, setServers] = useState<McpServer[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [dialog, setDialog] = useState<'registry' | 'manual' | null>(null);
  const [instant, setInstant] = useState(false);
  // Added from the registry for its sign-in: the new row opens the sign-in itself, so it shows it waiting.
  const [signInOnAdd, setSignInOnAdd] = useState<Set<string>>(new Set());

  const load = useCallback(() => {
    setLoadError(null);
    call('mcp.list', {}).then(setServers, (cause: unknown) => setLoadError(errorMessage(cause)));
  }, []);
  useEffect(load, [load]);
  // A sign-in finished, a server was added from Connect or the chat: the list follows.
  useEffect(
    () =>
      listen((event) => {
        if (event.name === 'mcp.changed') setServers(event.payload);
      }),
    [],
  );

  // The dialogs have no Trigger, so remember what opened them and give focus back to it on close.
  const opener = useRef<HTMLElement | null>(null);
  const openDialog = (which: 'registry' | 'manual', fromKeyboard = false) => {
    if (dialog === null) {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    setInstant(fromKeyboard);
    setDialog(which);
  };
  const openNow = useRef(dialog);
  openNow.current = dialog;
  const returnFocus = () => {
    // Going from the registry to "add by hand" closes one dialog as the other opens: keep focus where it is.
    if (openNow.current !== null) return;
    if (opener.current?.isConnected) opener.current.focus();
    opener.current = null;
  };
  useHotkey('n', () => openDialog('registry', true), { enabled: servers !== null && dialog === null });

  const test = async (server: McpServer) => {
    setTests((current) => ({ ...current, [server.id]: { state: 'testing' } }));
    try {
      const result = await call('mcp.test', { id: server.id });
      setTests((current) => ({ ...current, [server.id]: { state: 'done', result } }));
    } catch (cause) {
      setTests((current) => ({ ...current, [server.id]: { state: 'error', message: errorMessage(cause) } }));
    }
  };

  const added = (server: McpServer, signIn = false) => {
    setServers((current) => [...(current ?? []).filter((item) => item.id !== server.id), server]);
    if (signIn) setSignInOnAdd((current) => new Set([...current, server.id]));
  };

  const empty = servers !== null && servers.length === 0;

  return (
    <section aria-labelledby="mcp-title">
      <SectionHeader
        title="MCP servers"
        actions={
          servers !== null &&
          !empty && (
            <>
              <Button onClick={() => openDialog('manual')}>Add by hand</Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="primary" onClick={() => openDialog('registry')}>
                    <Plus strokeWidth={1.75} aria-hidden />
                    Add from registry
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" align="end">
                  <ShortcutHint label="Search the MCP Registry" keys={<Kbd variant="inverse">N</Kbd>} />
                </TooltipContent>
              </Tooltip>
            </>
          )
        }
      >
        Tools your agents can call, like GitHub or a browser. Every pipeline can use them.
      </SectionHeader>
      <span id="mcp-title" className="sr-only">
        MCP servers
      </span>

      {loadError ? (
        <EmptyState icon={TriangleAlert} title="Couldn't load your MCP servers" action={<Button onClick={load}>Try again</Button>}>
          {loadError}
        </EmptyState>
      ) : servers === null ? (
        <ul aria-label="Loading servers" aria-busy className="mt-5 border-t border-border">
          {[0, 1, 2].map((row) => (
            <li key={row} className="flex h-14 items-center gap-6 border-b border-border">
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="h-3 w-64" />
              </div>
            </li>
          ))}
        </ul>
      ) : empty ? (
        <EmptyState
          icon={Server}
          title="No MCP servers yet"
          action={
            <>
              <Button variant="primary" onClick={() => openDialog('registry')}>
                <Plus strokeWidth={1.75} aria-hidden />
                Add from registry
                <Kbd variant="inherit" className="ml-1">
                  N
                </Kbd>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => openDialog('manual')}>
                Or add one by hand
              </Button>
            </>
          }
        >
          MCP servers give your agents tools beyond the files on this computer. Find one in the official MCP Registry.
        </EmptyState>
      ) : (
        <ul aria-label="MCP servers" className="mt-5 grid grid-cols-[minmax(0,1fr)_minmax(0,13rem)_auto] gap-x-6 border-t border-border">
          {servers.map((server) => (
            <ServerRow
              key={server.id}
              server={server}
              signInNow={signInOnAdd.has(server.id)}
              test={tests[server.id] ?? null}
              onTest={() => test(server)}
              onRemoved={() => setServers((current) => (current ?? []).filter((item) => item.id !== server.id))}
              onAddKey={onAddKey}
            />
          ))}
        </ul>
      )}

      <RegistryDialog
        open={dialog === 'registry'}
        onOpenChange={(open) => setDialog(open ? 'registry' : null)}
        instant={instant}
        returnFocus={returnFocus}
        existing={servers ?? []}
        onAdded={added}
        onManual={() => openDialog('manual')}
      />
      <ManualServerDialog
        open={dialog === 'manual'}
        onOpenChange={(open) => setDialog(open ? 'manual' : null)}
        instant={instant}
        returnFocus={returnFocus}
        existing={servers ?? []}
        onAdded={added}
      />
    </section>
  );
}

function ServerRow({
  server,
  signInNow,
  test,
  onTest,
  onRemoved,
  onAddKey,
}: {
  server: McpServer;
  /** Just added for its sign-in (sign in first): start it at once. */
  signInNow: boolean;
  test: TestState | null;
  onTest: () => void;
  onRemoved: () => void;
  onAddKey: (name: string) => void;
}) {
  const [showTools, setShowTools] = useState(false);
  const [signIn, setSignIn] = useState<'starting' | 'waiting' | 'cancelling' | 'out' | null>(null);
  const [signInError, setSignInError] = useState<string | null>(null);
  const summary = describeTransport(server.transport);
  const oauth = server.auth === 'oauth';
  const uses = server.usedBy ?? [];

  // The browser answers through `mcp.changed`: once it says signed in (or out), the row stops waiting.
  useEffect(() => {
    setSignIn((current) => (current === 'waiting' && server.signedIn ? null : current === 'out' && !server.signedIn ? null : current));
  }, [server.signedIn]);

  const startSignIn = async () => {
    setSignIn('starting');
    setSignInError(null);
    try {
      await call('mcp.signIn', { id: server.id });
      setSignIn('waiting');
    } catch (cause) {
      setSignIn(null);
      setSignInError(errorMessage(cause));
    }
  };
  useEffect(() => {
    if (signInNow && !server.signedIn) void startSignIn();
  }, [signInNow]);
  const cancelSignIn = async () => {
    setSignIn('cancelling');
    try {
      await call('mcp.signInCancel', { id: server.id });
    } finally {
      setSignIn(null);
    }
  };
  const signOut = async () => {
    setSignIn('out');
    setSignInError(null);
    try {
      await call('mcp.signOut', { id: server.id });
    } catch (cause) {
      setSignIn(null);
      setSignInError(errorMessage(cause));
    }
  };
  const failure =
    test?.state === 'error' ? test.message : test?.state === 'done' && !test.result.ok ? (test.result.error ?? 'The test failed.') : null;
  const tools = test?.state === 'done' && test.result.ok ? test.result.tools : null;
  const keyToAdd = missingKey(failure);
  const needsSignIn = test?.state === 'done' && test.result.needsSignIn === true;

  return (
    <li className="col-span-3 grid grid-cols-subgrid border-b border-border py-3">
      <div className="min-w-0 self-center">
        <p className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate text-body font-medium text-fg" title={server.title ?? server.name}>
            {server.title ?? server.name}
          </span>
          {server.title && (
            <span className="min-w-0 shrink truncate font-mono text-caption text-fg-tertiary" title={server.name}>
              {server.name}
            </span>
          )}
        </p>
        <p className="truncate font-mono text-caption text-fg-tertiary" title={summary}>
          {summary}
        </p>
        {oauth && (
          <p className="mt-0.5 flex items-center gap-1.5 text-caption text-fg-secondary">
            {signIn === 'waiting' || signIn === 'starting' ? (
              <>
                <Spinner className="text-fg-tertiary" />
                Waiting for your browser sign-in
              </>
            ) : server.signedIn ? (
              <>
                <Check className="size-3.5 text-status-running" strokeWidth={2} aria-hidden />
                Signed in
              </>
            ) : (
              'Not signed in'
            )}
          </p>
        )}
        {uses.length > 0 && (
          <p className="mt-0.5 truncate text-caption text-fg-tertiary" title={uses.map((use) => `${use.name}: ${use.needs.join(', ')}`).join('\n')}>
            Used by {usedByNames(uses, 2, server.name)}
          </p>
        )}
      </div>

      <div className="min-w-0 self-center">
        {test?.state === 'testing' ? (
          <>
            <p className="flex items-center gap-2 text-body text-fg-secondary">
              <Spinner className="text-fg-tertiary" />
              Testing
            </p>
            <p className="pl-5.5 text-caption text-fg-tertiary">Can take up to 30 seconds</p>
          </>
        ) : tools ? (
          <button
            type="button"
            aria-expanded={showTools}
            onClick={() => setShowTools((current) => !current)}
            className="-ml-1 flex items-center gap-2 rounded-sm px-1 text-body text-fg-secondary hover:text-fg"
          >
            <StatusDot tone="running" />
            {plural(tools.length, 'tool', 'tools')}
            <ChevronRight
              className={cn('size-3.5 text-fg-tertiary transition-transform duration-180 ease-out motion-reduce:transition-none', showTools && 'rotate-90')}
              strokeWidth={1.75}
              aria-hidden
            />
          </button>
        ) : failure ? (
          <p className="flex items-center gap-2 text-body text-fg-secondary">
            <StatusDot tone="failed" />
            Test failed
          </p>
        ) : (
          <p className="flex items-center gap-2 text-body text-fg-tertiary">
            <StatusDot tone="idle" />
            Not tested
          </p>
        )}
      </div>

      <div className="flex items-center justify-end gap-1 self-center">
        {oauth &&
          (signIn === 'waiting' || signIn === 'cancelling' ? (
            <LoadingButton size="sm" variant="ghost" loading={signIn === 'cancelling'} onClick={() => void cancelSignIn()}>
              Cancel
            </LoadingButton>
          ) : server.signedIn ? (
            <LoadingButton size="sm" variant="ghost" loading={signIn === 'out'} onClick={() => void signOut()}>
              Sign out
            </LoadingButton>
          ) : (
            <LoadingButton size="sm" loading={signIn === 'starting'} onClick={() => void startSignIn()}>
              <LogIn strokeWidth={1.75} aria-hidden />
              Sign in
            </LoadingButton>
          ))}
        <LoadingButton size="sm" loading={test?.state === 'testing'} onClick={onTest}>
          {test ? 'Test again' : 'Test'}
        </LoadingButton>
        <RemoveServer server={server} onRemoved={onRemoved} />
      </div>

      {signInError && (
        <div className="col-span-3 mt-2">
          <Notice tone="failed">Couldn’t sign in: {signInError}</Notice>
        </div>
      )}
      {failure && (
        <div className="col-span-3 mt-2">
          <Notice
            action={
              // A server already marked for sign-in has Sign in on its row; one the test just found out about gets it here.
              needsSignIn && !oauth && signIn !== 'waiting' ? (
                <LoadingButton size="sm" className="-my-1" loading={signIn === 'starting'} onClick={() => void startSignIn()}>
                  <LogIn strokeWidth={1.75} aria-hidden />
                  Sign in
                </LoadingButton>
              ) : (
                keyToAdd && (
                <Button size="sm" className="-my-1" onClick={() => onAddKey(keyToAdd)}>
                  <KeyRound strokeWidth={1.75} aria-hidden />
                  Add {keyToAdd.length > 24 ? 'the key' : keyToAdd}
                </Button>
                )
              )
            }
          >
            {failure}
          </Notice>
        </div>
      )}
      {tools && showTools && (
        <div className="appear col-span-3 mt-2">
          {tools.length === 0 ? (
            <p className="text-caption text-fg-tertiary">It started but offers no tools.</p>
          ) : (
            <ul
              aria-label={`Tools in ${server.title ?? server.name}`}
              className="grid max-h-60 grid-cols-[fit-content(18rem)_minmax(0,1fr)] gap-x-4 gap-y-1 overflow-y-auto rounded-sm bg-bg-subtle px-3 py-2 select-text"
            >
              {tools.map((tool) => (
                <li key={tool.name} className="col-span-2 grid grid-cols-subgrid">
                  <span className="truncate font-mono text-caption text-fg" title={tool.name}>
                    {tool.name}
                  </span>
                  <span className="truncate text-caption text-fg-tertiary" title={tool.description ?? undefined}>
                    {tool.description}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

function RemoveServer({ server, onRemoved }: { server: McpServer; onRemoved: () => void }) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instant = useInstant();

  const remove = async () => {
    setRemoving(true);
    setError(null);
    try {
      await call('mcp.remove', { id: server.id });
      setOpen(false);
      onRemoved();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setError(null);
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" size="sm" className="w-7 px-0" aria-label={`Remove ${server.name}`} {...instant.trigger}>
              <Trash2 strokeWidth={1.75} />
            </Button>
          </AlertDialogTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Remove</TooltipContent>
      </Tooltip>
      <AlertDialogContent instant={instant.instant} onEscapeKeyDown={() => instant.setInstant(true)}>
        <AlertDialogTitle>Remove {server.title ?? server.name}?</AlertDialogTitle>
        <AlertDialogDescription className="[overflow-wrap:anywhere]">
          {(server.usedBy ?? []).length > 0
            ? `${usedByNames(server.usedBy ?? [], 3)} ${(server.usedBy ?? []).length === 1 ? 'uses' : 'use'} it, and won’t run until another server is connected in its place. Keys it used stay under Keys${server.auth === 'oauth' ? ', and its sign-in is forgotten' : ''}.`
            : `Pipelines stop getting its tools. Keys it used stay under Keys${server.auth === 'oauth' ? ', and its sign-in is forgotten' : ''}. You can add it again at any time.`}
        </AlertDialogDescription>
        {error && (
          <Notice tone="failed" className="mt-3">
            Couldn't remove it: {error}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Cancel</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <LoadingButton
              loading={removing}
              className="text-status-failed"
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
            >
              <Trash2 strokeWidth={1.75} aria-hidden />
              Remove server
            </LoadingButton>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * "Blog studio", "Blog studio (search) and SEO studio", "Blog studio, SEO studio and 3 more". A need named
 * differently from the server shows in brackets, so it's clear what the server stands in for.
 */
function usedByNames(uses: NonNullable<McpServer['usedBy']>, shown = 2, server?: string): string {
  const names = uses.map((use) => (server && use.needs.some((need) => need !== server) ? `${use.name} (${use.needs.join(', ')})` : use.name));
  if (names.length <= shown + 1) return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
  return `${names.slice(0, shown).join(', ')} and ${names.length - shown} more`;
}
