import { ToolId, type KeyInfo, type McpServer, type RequirementFix, type RequirementItem } from '@dashagent/types';
import { ArrowDownToLine, Check, CircleCheck, Info, Play } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Button, cn, EmptyState, Input, Kbd, LoadingButton, Notice, Skeleton, Spinner, StatusDot, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { ManualServerDialog } from '@/environment/manual-server-dialog';
import { RegistryDialog } from '@/environment/registry-dialog';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { SetupForm } from '@/pipelines/setup-form';
import { KeyLink } from '@/pipelines/setup-keys';
import { initialData, keyNameFor, toValues, type SetupData } from '@/pipelines/setup-schema';
import { canSkip, groups, isMissing, isOpen, missingLine, names, primaryFix, sourceLabel, stateLine } from './describe';
import type { RequirementsState } from './use-requirements';

const RUN_KEY = platform === 'darwin' ? '⌘ Enter' : 'Ctrl Enter';
/** First show: each row settles 30ms after the one above, and the eighth onwards together, so it's done in 450ms. */
const STAGGER_MS = 30;
const STAGGER_ROWS = 8;
/** A sign-in that's still waiting after this long gets a hint: the browser may have opened behind the window. */
const SIGN_IN_HINT_MS = 45_000;

type Editor = 'fill' | 'key' | 'token' | 'source';
type Offer = 'dashagent' | 'source';

/**
 * Connect (import gaps, decision 4): what a pipeline needs before a run, as one calm checklist. Groups follow the plan's
 * order (MCP servers, keys, setup, tools, files). Each row has one state, one action from its first fix and a quiet
 * "Run without it"; a skipped row says so with Undo. When Dashagent or the source project already has some of it, a
 * banner offers to import it first. A row changes only from the orchestrator's answer, in place.
 *
 * The parent gives it its width: the Setup tab's 360px, the dashboard's setup column, or the full review page. Rows
 * put their action under the text when narrow and beside it when wide. ↑/↓ move between rows, Enter runs a row's
 * action, and Ctrl+Enter runs the pipeline once nothing required is missing (when `onRun` is given).
 */
export function Connect({
  pipelineId,
  pipelineName,
  data,
  focus,
  reason,
  instant = false,
  onRun,
  runBusy = false,
}: {
  pipelineId: string;
  pipelineName: string;
  data: RequirementsState;
  /** A row to focus, with a sequence number so the same row can be asked for twice; null id means the first missing row. */
  focus?: { id: string | null; seq: number } | null;
  /** Why it opened, shown above the checklist ("The run didn't start…"). */
  reason?: string | null;
  /** Opened from the keyboard: no first-show stagger. */
  instant?: boolean;
  /** Starts a run; when absent, the host draws its own Run. */
  onRun?: (fromKeyboard: boolean) => void;
  runBusy?: boolean;
}) {
  const { items, error, ready } = data;
  // An editor opened from the keyboard appears at once (DESIGN.md: keyboard actions don't animate).
  const [expanded, setExpanded] = useState<{ id: string; editor: Editor; instant?: boolean } | null>(null);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [rowNotes, setRowNotes] = useState<Record<string, string>>({});
  const [signing, setSigning] = useState<Record<string, { serverId: string; since: number }>>({});
  const [offerBusy, setOfferBusy] = useState<Offer | null>(null);
  const [confirmingSource, setConfirmingSource] = useState(false);
  const [offerNote, setOfferNote] = useState<{ text: string; failed: boolean } | null>(null);
  const [stored, setStored] = useState<KeyInfo[] | null>(null);
  const [servers, setServers] = useState<McpServer[]>([]);
  const [dialog, setDialog] = useState<{ which: 'registry' | 'manual'; need: string; instant: boolean } | null>(null);
  const [active, setActive] = useState(0);
  // Only the first show staggers: opening the Setup tab again, with the rows already read, shows them at once.
  const [stagger, setStagger] = useState(!instant && data.items === null);
  const list = useRef<HTMLDivElement>(null);
  const dialogFrom = useRef<HTMLElement | null>(null);

  const loadKeys = () => call('keys.list', {}).then(setStored, () => setStored((current) => current ?? []));
  useEffect(() => {
    void loadKeys();
  }, []);

  // The stagger runs once, on the first rows; later changes happen in place.
  const shown = items !== null;
  useEffect(() => {
    if (!shown || !stagger) return;
    const timer = setTimeout(() => setStagger(false), STAGGER_MS * STAGGER_ROWS + 240);
    return () => clearTimeout(timer);
  }, [shown, stagger]);

  // A row that's met by the server's answer stops waiting for a sign-in and closes its editor.
  useEffect(() => {
    if (!items) return;
    const met = new Set(items.filter((item) => !isOpen(item)).map((item) => item.id));
    setSigning((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([id]) => !met.has(id)));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
    if (expanded && met.has(expanded.id) && expanded.editor !== 'fill' && expanded.editor !== 'key') setExpanded(null);
  }, [items]);

  const ordered = useMemo(
    () => (items ? groups.flatMap((group) => items.filter((item) => group.kinds.includes(item.kind))) : []),
    [items],
  );
  const skipList = data.setup?.skip ?? (items ?? []).filter((item) => item.state === 'skipped').map((item) => item.id);
  const sharedRows = (items ?? []).filter((item) => isOpen(item) && item.fixes.some((fix) => fix.action === 'useShared'));
  const sourceRows = (items ?? []).filter((item) => isOpen(item) && item.fixes.some((fix) => fix.action === 'importSource'));
  const firstMissing = ordered.find(isMissing) ?? null;
  // One primary on the screen: the import offer while there is one, then the first row to fix, then Run.
  const primary = confirmingSource
    ? 'source-confirm'
    : sharedRows.length > 0
      ? 'offer-dashagent'
      : sourceRows.length > 0
        ? 'offer-source'
        : (firstMissing?.id ?? (ready ? 'run' : null));

  // Focus a row when asked (a refused run opens here at the first missing row).
  useEffect(() => {
    if (!focus || !items) return;
    const id = focus.id ?? firstMissing?.id ?? null;
    const index = ordered.findIndex((item) => item.id === id);
    if (index < 0) return;
    setActive(index);
    requestAnimationFrame(() => {
      const row = list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id!)}"]`);
      row?.scrollIntoView({ block: 'nearest' });
      row?.focus({ preventScroll: true });
    });
  }, [focus?.seq, shown]);

  useHotkey(
    'enter',
    () => {
      if (!document.querySelector('[role="dialog"],[role="alertdialog"]')) onRun?.(true);
    },
    { mod: true, enabled: Boolean(onRun) && ready && !runBusy },
  );

  const mark = (map: 'busy' | 'error' | 'note', id: string, value: string | null) => {
    const set = map === 'busy' ? setBusy : map === 'error' ? setRowErrors : setRowNotes;
    set((current) => {
      const next = { ...current };
      if (value === null) delete next[id];
      else next[id] = value;
      return next;
    });
  };

  /** Runs one call for a row: the button waits, a failure stays under the row, the rows are read again either way. */
  const act = async (item: RequirementItem, action: string, work: () => Promise<void>) => {
    if (busy[item.id]) return;
    mark('busy', item.id, action);
    mark('error', item.id, null);
    mark('note', item.id, null);
    try {
      await work();
    } catch (cause) {
      mark('error', item.id, errorMessage(cause));
    } finally {
      mark('busy', item.id, null);
    }
  };

  const openDialog = async (which: 'registry' | 'manual', need: string, fromKeyboard: boolean) => {
    const current = document.activeElement;
    dialogFrom.current = current instanceof HTMLElement && current !== document.body ? current : null;
    setDialog({ which, need, instant: fromKeyboard });
    call('mcp.list', {}).then(setServers, () => {});
  };

  const runFix = (item: RequirementItem, fix: RequirementFix, fromKeyboard: boolean) => {
    switch (fix.action) {
      case 'useShared':
        return act(item, fix.action, async () => {
          if (!fix.target) throw new Error('Nothing in Dashagent to link.');
          await data.save(item.kind === 'mcp' ? { mcp: { [item.name]: fix.target } } : { keys: { [item.name]: fix.target } });
          if (item.kind === 'key') void loadKeys();
        });
      case 'signIn':
        return act(item, fix.action, async () => {
          if (!fix.target) throw new Error('This server has nothing to sign in to yet. Add it first.');
          // Main opens the browser (`mcp.openUrl`); the row waits for `mcp.changed` to say it's signed in.
          await call('mcp.signIn', { id: fix.target });
          setSigning((current) => ({ ...current, [item.id]: { serverId: fix.target!, since: Date.now() } }));
        });
      case 'registry':
        return openDialog('registry', item.name, fromKeyboard);
      case 'install':
        return act(item, fix.action, async () => {
          const launch =
            item.kind === 'deps'
              ? await call('pipelines.installDeps', { pipelineId, folder: fix.target ?? item.name })
              : ToolId.safeParse(fix.target ?? item.name).success
                ? await call('tools.install', { id: ToolId.parse(fix.target ?? item.name) })
                : null;
          if (!launch) throw new Error(`Dashagent has no installer for ${item.title}. Install it yourself, then come back: this list checks again.`);
          if (!launch.started) throw new Error(launch.error ?? 'The terminal didn’t open.');
          mark('note', item.id, `A terminal opened and runs ${launch.command}. Come back when it’s done.`);
        });
      case 'include':
        return act(item, fix.action, async () => {
          const result = await call('imports.includeFromSource', { pipelineId, paths: [fix.target ?? item.name] });
          await data.settle();
          if (result.missing.length > 0) throw new Error(`Not at the source any more: ${result.missing.join(', ')}.`);
        });
      case 'importSource':
        setExpanded({ id: item.id, editor: 'source', instant: fromKeyboard });
        return;
      case 'pasteKey':
        setExpanded({ id: item.id, editor: item.kind === 'key' ? 'key' : 'token', instant: fromKeyboard });
        return;
      case 'fill':
        setExpanded({ id: item.id, editor: 'fill', instant: fromKeyboard });
        return;
      case 'skip':
        return act(item, 'skip', async () => {
          await data.save({ skip: [...new Set([...skipList, item.id])] });
        });
    }
  };

  const undoSkip = (item: RequirementItem) =>
    act(item, 'undo', async () => {
      await data.save({ skip: skipList.filter((id) => id !== item.id) });
    });

  const cancelSignIn = (item: RequirementItem) =>
    act(item, 'cancel', async () => {
      const waiting = signing[item.id];
      setSigning((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      if (waiting) await call('mcp.signInCancel', { id: waiting.serverId });
    });

  const importFromDashagent = async () => {
    if (offerBusy) return;
    setOfferBusy('dashagent');
    setOfferNote(null);
    const before = sharedRows.length;
    try {
      await call('env.importFromDashagent', { pipelineId });
      await data.settle();
      void loadKeys();
      setOfferNote({ text: `Linked ${before === 1 ? 'it' : 'them'} from Dashagent. A new value on the Environment page reaches this pipeline too.`, failed: false });
    } catch (cause) {
      setOfferNote({ text: `Couldn’t import from Dashagent: ${errorMessage(cause)}`, failed: true });
    } finally {
      setOfferBusy(null);
    }
  };

  const importFromSource = async (rows: RequirementItem[]) => {
    const ids = rows.map((item) => item.id);
    if (ids.length === 0) return;
    const result = await call('env.importFromSource', { pipelineId, items: ids });
    await data.settle();
    void loadKeys();
    return result;
  };

  const confirmSource = async () => {
    if (offerBusy) return;
    setOfferBusy('source');
    setOfferNote(null);
    try {
      const result = await importFromSource(sourceRows);
      setConfirmingSource(false);
      if (result) setOfferNote(sourceNote(result.imported, result.missing));
    } catch (cause) {
      setOfferNote({ text: `Couldn’t import from the project: ${errorMessage(cause)}`, failed: true });
    } finally {
      setOfferBusy(null);
    }
  };

  const onRowKey = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    // Only the row itself: keys typed into a field inside it stay the field's.
    if (event.target !== event.currentTarget) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.max(0, Math.min(ordered.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      setActive(next);
      list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(ordered[next]!.id)}"]`)?.focus();
    } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      const item = ordered[index]!;
      const fix = primaryFix(item);
      if (fix && isOpen(item)) {
        event.preventDefault();
        void runFix(item, fix, true);
      }
    }
  };

  if (!items) {
    return error ? (
      <Notice tone="failed" action={<Button size="sm" onClick={data.retry}>Try again</Button>}>
        Couldn’t check what it needs: {error}
      </Notice>
    ) : (
      <div aria-busy aria-label="Checking what it needs" className="flex flex-col gap-3">
        <Skeleton className="h-4 w-56" />
        <Skeleton className="mt-4 h-3.5 w-24" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="mt-4 h-3.5 w-16" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon={CircleCheck}
        title="Everything this pipeline needs is connected"
        className="py-8"
        action={onRun && <RunButton primary onRun={onRun} busy={runBusy} withKey />}
      >
        It declares no MCP servers, keys, tools or files to set up, so a run can start straight away.
      </EmptyState>
    );
  }

  const missingText = missingLine(items);
  let index = -1;

  return (
    <div className="@container flex min-w-0 flex-col gap-6">
      {reason && !ready && <Notice icon={Info}>{reason}</Notice>}

      <div className="flex min-h-8 min-w-0 items-center justify-between gap-3">
        {missingText ? (
          <p className="flex min-w-0 items-center gap-2 text-body text-fg tabular-nums">
            <StatusDot tone="waiting" />
            <span className="min-w-0">{missingText}</span>
          </p>
        ) : (
          <p className="flex min-w-0 items-center gap-2 text-body text-fg">
            <Check className="size-4 shrink-0 text-status-running" strokeWidth={1.75} aria-hidden />
            <span className="min-w-0">Everything it needs is connected</span>
          </p>
        )}
        {onRun && ready && <RunButton primary={primary === 'run'} onRun={onRun} busy={runBusy} />}
      </div>

      {(sharedRows.length > 0 || sourceRows.length > 0) && (
        <ImportBanner
          shared={sharedRows}
          source={sourceRows}
          primary={primary}
          busy={offerBusy}
          confirming={confirmingSource}
          onDashagent={() => void importFromDashagent()}
          onSource={() => setConfirmingSource(true)}
          onConfirm={() => void confirmSource()}
          onCancel={() => setConfirmingSource(false)}
        />
      )}
      {offerNote && (
        <Notice tone={offerNote.failed ? 'failed' : 'neutral'} icon={offerNote.failed ? undefined : Check}>
          {offerNote.text}
        </Notice>
      )}

      <div ref={list} className="flex min-w-0 flex-col gap-6">
        {groups.map((group) => {
          const rows = ordered.filter((item) => group.kinds.includes(item.kind));
          if (rows.length === 0) return null;
          const done = rows.filter((item) => !isOpen(item)).length;
          const headingId = `connect-${group.label.replace(/\W+/g, '-').toLowerCase()}`;
          return (
            <section key={group.label} aria-labelledby={headingId} className="min-w-0">
              <h3 id={headingId} className="flex items-baseline gap-2 text-label text-fg">
                {group.label}
                <span className="text-caption font-normal text-fg-tertiary tabular-nums">
                  {done === rows.length ? 'All set' : `${done} of ${rows.length}`}
                </span>
              </h3>
              <ul aria-labelledby={headingId} className="mt-2 border-t border-border">
                {rows.map((item) => {
                  index += 1;
                  const at = index;
                  return (
                    <Row
                      key={item.id}
                      item={item}
                      tabIndex={at === active ? 0 : -1}
                      delay={stagger ? Math.min(at, STAGGER_ROWS) * STAGGER_MS : null}
                      primary={primary === item.id}
                      busy={busy[item.id] ?? null}
                      error={rowErrors[item.id] ?? null}
                      note={rowNotes[item.id] ?? null}
                      signing={signing[item.id] ?? null}
                      editor={expanded?.id === item.id ? expanded.editor : null}
                      onFocus={() => setActive(at)}
                      onKeyDown={(event) => onRowKey(event, at)}
                      onFix={(fix, fromKeyboard) => void runFix(item, fix, fromKeyboard)}
                      onSkip={() => {
                        const fix = item.fixes.find((each) => each.action === 'skip');
                        if (fix) void runFix(item, fix, false);
                      }}
                      onUndo={() => void undoSkip(item)}
                      onCancelSignIn={() => void cancelSignIn(item)}
                      onChange={() => setExpanded({ id: item.id, editor: item.kind === 'key' ? 'key' : 'fill' })}
                      onClose={() => setExpanded(null)}
                    >
                      {expanded?.id === item.id && (
                        <div className={cn(!expanded.instant && 'appear')}>
                        <EditorFor
                          item={item}
                          editor={expanded.editor}
                          data={data}
                          stored={stored}
                          pipelineId={pipelineId}
                          pipelineName={pipelineName}
                          primary={primary === item.id}
                          onKeys={() => void loadKeys()}
                          onSource={async () => {
                            const result = await importFromSource([item]);
                            if (result) {
                              const note = sourceNote(result.imported, result.missing);
                              mark(note.failed ? 'error' : 'note', item.id, note.text);
                            }
                            setExpanded(null);
                          }}
                          onClose={() => setExpanded(null)}
                        />
                        </div>
                      )}
                    </Row>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      {dialog?.which === 'registry' && (
        <RegistryDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          instant={dialog.instant}
          returnFocus={() => dialogFrom.current?.isConnected && dialogFrom.current.focus()}
          existing={servers}
          initialQuery={dialog.need}
          onManual={() => setDialog({ which: 'manual', need: dialog.need, instant: dialog.instant })}
          onAdded={(server) => void linkAdded(dialog.need, server)}
        />
      )}
      {dialog?.which === 'manual' && (
        <ManualServerDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          instant={dialog.instant}
          returnFocus={() => dialogFrom.current?.isConnected && dialogFrom.current.focus()}
          existing={servers}
          initialName={/^[a-z0-9][a-z0-9_-]{0,63}$/.test(dialog.need) && !servers.some((s) => s.name === dialog.need) ? dialog.need : ''}
          onAdded={(server) => void linkAdded(dialog.need, server)}
        />
      )}
    </div>
  );

  /** A server added from the registry or by hand meets the need it was added for. */
  async function linkAdded(need: string, server: McpServer) {
    const item = items?.find((each) => each.kind === 'mcp' && each.name === need);
    if (!item) return;
    await act(item, 'registry', async () => {
      await data.save({ mcp: { [need]: server.id } });
    });
  }
}

function sourceNote(imported: string[], missing: string[]): { text: string; failed: boolean } {
  if (imported.length === 0) return { text: `The project doesn’t have ${missing.join(', ') || 'them'}. Connect ${missing.length === 1 ? 'it' : 'them'} another way.`, failed: true };
  const got = `Imported ${imported.join(', ')} into your keychain.`;
  return { text: missing.length > 0 ? `${got} Not in the project: ${missing.join(', ')}.` : got, failed: false };
}

function RunButton({ primary, onRun, busy, withKey = false }: { primary: boolean; onRun: (fromKeyboard: boolean) => void; busy: boolean; withKey?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <LoadingButton variant={primary ? 'primary' : 'secondary'} loading={busy} className="shrink-0" onClick={(event) => onRun(event.detail === 0)}>
          <Play strokeWidth={1.75} aria-hidden />
          Run
          {withKey && (
            <Kbd variant="inherit" className="ml-1">
              {RUN_KEY}
            </Kbd>
          )}
        </LoadingButton>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" className="flex items-center gap-2">
        Run the pipeline <Kbd variant="inverse">{RUN_KEY}</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The suggestion first (decision 4): what Dashagent already has links in one click; what's only in the project the
 * pipeline came from is read after a confirm that names each value (never the value itself).
 */
function ImportBanner({
  shared,
  source,
  primary,
  busy,
  confirming,
  onDashagent,
  onSource,
  onConfirm,
  onCancel,
}: {
  shared: RequirementItem[];
  source: RequirementItem[];
  primary: string | null;
  busy: Offer | null;
  confirming: boolean;
  onDashagent: () => void;
  onSource: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const label = sourceLabel(source.flatMap((item) => item.fixes));
  return (
    <section aria-label="Import what it needs" className="appear @container/banner min-w-0 rounded-md border border-border bg-bg-subtle">
      {shared.length > 0 && (
        <Offer
          title="Import MCP sessions and API keys from Dashagent"
          text={`Dashagent already has ${names(shared)}. One click links ${shared.length === 1 ? 'it' : 'them'} here; nothing is copied.`}
          action={
            <LoadingButton
              size="sm"
              variant={primary === 'offer-dashagent' ? 'primary' : 'secondary'}
              loading={busy === 'dashagent'}
              aria-label="Import MCP sessions and API keys from Dashagent"
              onClick={onDashagent}
            >
              Import
            </LoadingButton>
          }
        />
      )}
      {source.length > 0 && (
        <div className={cn(shared.length > 0 && 'border-t border-border')}>
          <Offer
            title={label}
            text={`The project it came from has ${names(source)}. You’ll see what’s read before anything is.`}
            action={
              !confirming && (
                <Button size="sm" variant={primary === 'offer-source' ? 'primary' : 'secondary'} aria-label={`${label}…`} onClick={onSource}>
                  Import…
                </Button>
              )
            }
          />
          {confirming && (
            <div className="appear -mt-1 px-4 pb-3 @min-[440px]/banner:pl-12">
              <p className="text-caption text-fg-secondary">
                Dashagent reads these once from the project’s <span className="font-mono text-fg">.env</span> and{' '}
                <span className="font-mono text-fg">.mcp.json</span>, and keeps them in your keychain. Values are never shown or copied into the pipeline.
              </p>
              <ul aria-label="What it reads" className="mt-2 flex flex-col gap-1 rounded-sm border border-border bg-bg px-3 py-2">
                {source.map((item) => (
                  <li key={item.id} className="flex min-w-0 items-baseline gap-2 text-caption">
                    <span className="min-w-0 text-fg [overflow-wrap:anywhere]">{item.title}</span>
                    {item.name.toLowerCase() !== item.title.toLowerCase() && (
                      <span className="min-w-0 truncate font-mono text-fg-tertiary" title={item.name}>
                        {item.name}
                      </span>
                    )}
                    <span className="ml-auto shrink-0 text-fg-tertiary">{item.kind === 'mcp' ? 'Server entry and its keys' : 'Key'}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={onCancel}>
                  Cancel
                </Button>
                <LoadingButton size="sm" variant={primary === 'source-confirm' ? 'primary' : 'secondary'} loading={busy === 'source'} onClick={onConfirm}>
                  Read and import
                </LoadingButton>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Offer({ title, text, action }: { title: string; text: string; action: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 px-4 py-3 @min-[440px]/banner:flex-row @min-[440px]/banner:items-start @min-[440px]/banner:gap-4">
      <ArrowDownToLine className="hidden size-4 shrink-0 translate-y-0.5 text-fg-tertiary @min-[440px]/banner:block" strokeWidth={1.75} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium text-fg [overflow-wrap:anywhere]">{title}</p>
        <p className="mt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">{text}</p>
      </div>
      {action && <div className="flex shrink-0">{action}</div>}
    </div>
  );
}

/**
 * One requirement. The mark (dot, check or spinner) cross-fades when the state changes; the words swap at once and the
 * row keeps its height, because the action area always holds one 28px control.
 */
function Row({
  item,
  tabIndex,
  delay,
  primary,
  busy,
  error,
  note,
  signing,
  editor,
  onFocus,
  onKeyDown,
  onFix,
  onSkip,
  onUndo,
  onCancelSignIn,
  onChange,
  onClose,
  children,
}: {
  item: RequirementItem;
  tabIndex: number;
  delay: number | null;
  primary: boolean;
  busy: string | null;
  error: string | null;
  note: string | null;
  signing: { serverId: string; since: number } | null;
  editor: Editor | null;
  onFocus: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLLIElement>) => void;
  onFix: (fix: RequirementFix, fromKeyboard: boolean) => void;
  onSkip: () => void;
  onUndo: () => void;
  onCancelSignIn: () => void;
  onChange: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const fix = primaryFix(item);
  const open = isOpen(item);
  const showName = item.name.toLowerCase() !== item.title.toLowerCase();
  const changeable = item.state === 'met' && (item.kind === 'setup' || item.kind === 'key');
  const waitingTooLong = useElapsed(signing?.since ?? null, SIGN_IN_HINT_MS);
  const tone = item.state === 'missing' ? 'waiting' : 'idle';

  return (
    <li
      data-row={item.id}
      tabIndex={tabIndex}
      aria-labelledby={titleId}
      aria-describedby={`${titleId}-state`}
      onFocus={(event) => event.target === event.currentTarget && onFocus()}
      onKeyDown={onKeyDown}
      style={delay !== null ? { transitionDelay: `${delay}ms` } : undefined}
      className={cn(
        'grid min-w-0 grid-cols-[16px_minmax(0,1fr)] gap-x-3 border-b border-border py-3 focus-visible:rounded-xs focus-visible:outline-offset-[-2px]',
        // The action column keeps one width, so a row's text doesn't reflow when its action changes.
        '@min-[520px]:grid-cols-[16px_minmax(0,1fr)_minmax(13rem,auto)]',
        delay !== null &&
          'transition-[opacity,transform] duration-240 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:duration-120 motion-reduce:starting:translate-y-0',
      )}
    >
      <span className="relative mt-0.5 size-4" aria-hidden>
        <span className={cn('absolute inset-0 flex items-center justify-center transition-opacity duration-180 ease-out', (item.state !== 'met' || signing) && 'opacity-0')}>
          <Check className="size-4 text-status-running" strokeWidth={1.75} />
        </span>
        <span className={cn('absolute inset-0 flex items-center justify-center transition-opacity duration-180 ease-out', (item.state === 'met' || signing) && 'opacity-0')}>
          <StatusDot tone={tone} />
        </span>
        <span className={cn('absolute inset-0 flex items-center justify-center transition-opacity duration-180 ease-out', !signing && 'opacity-0')}>
          {signing && <Spinner className="text-fg-tertiary" />}
        </span>
      </span>

      <div className="min-w-0">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span id={titleId} dir="auto" className="line-clamp-2 min-w-0 text-body font-medium text-fg [overflow-wrap:anywhere]" title={item.title}>
            {item.title}
          </span>
          {showName && (
            <span className="max-w-full min-w-0 truncate font-mono text-caption text-fg-tertiary" title={item.name}>
              {item.name}
            </span>
          )}
        </p>
        {/* One line, so a state that swaps never changes the row's height; the whole of it is in the title. */}
        <p id={`${titleId}-state`} className="mt-0.5 truncate text-caption text-fg-secondary" title={signing ? undefined : stateLine(item)}>
          {signing ? 'Waiting for your browser sign-in' : stateLine(item)}
        </p>
        {item.why && (
          <p dir="auto" className="mt-0.5 line-clamp-2 text-caption text-fg-tertiary [overflow-wrap:anywhere]" title={item.why}>
            {item.why}
          </p>
        )}
        {signing && waitingTooLong && (
          <p className="appear mt-1 text-caption text-fg-tertiary">Still waiting. The browser may have opened behind this window; if it didn’t open, cancel and try again.</p>
        )}
      </div>

      <div className="col-start-2 mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 @min-[520px]:col-start-3 @min-[520px]:row-start-1 @min-[520px]:mt-0 @min-[520px]:flex-nowrap @min-[520px]:justify-end">
        {signing ? (
          <LoadingButton size="sm" loading={busy === 'cancel'} onClick={onCancelSignIn}>
            Cancel
          </LoadingButton>
        ) : item.state === 'skipped' ? (
          <LoadingButton size="sm" variant="ghost" className="-ml-2 @min-[520px]:-mr-2 @min-[520px]:ml-0" loading={busy === 'undo'} onClick={onUndo}>
            Undo
          </LoadingButton>
        ) : open && (fix || canSkip(item)) && !editor ? (
          <>
            {fix && (
              <RowButton primary={primary} loading={busy === fix.action} onClick={(fromKeyboard) => onFix(fix, fromKeyboard)}>
                {fix.label}
              </RowButton>
            )}
            {canSkip(item) && item.required && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={onSkip}
                className="shrink-0 text-caption text-fg-secondary underline decoration-border-strong underline-offset-2 transition-colors duration-120 ease-out hover:text-fg disabled:text-fg-disabled"
              >
                {busy === 'skip' ? 'Saving…' : 'Run without it'}
              </button>
            )}
          </>
        ) : changeable && !editor ? (
          <Button size="sm" variant="ghost" className="-ml-2 @min-[520px]:-mr-2 @min-[520px]:ml-0" onClick={onChange}>
            Change
          </Button>
        ) : editor === 'fill' || editor === 'token' ? (
          <Button size="sm" variant="ghost" className="-ml-2 @min-[520px]:-mr-2 @min-[520px]:ml-0" onClick={onClose}>
            Close
          </Button>
        ) : null}
      </div>

      {(children || error || note) && (
        <div className="col-start-2 col-end-[-1] min-w-0">
          {children}
          {note && (
            <Notice className="mt-2" icon={Check}>
              {note}
            </Notice>
          )}
          {error && (
            <Notice tone="failed" className="mt-2">
              {error}
            </Notice>
          )}
        </div>
      )}
    </li>
  );
}

/** A row's action. Long labels truncate inside the button; loading keeps the width and swaps in the spinner. */
function RowButton({ primary, loading, onClick, children }: { primary: boolean; loading: boolean; onClick: (fromKeyboard: boolean) => void; children: string }) {
  return (
    <Button
      size="sm"
      variant={primary ? 'primary' : 'secondary'}
      aria-busy={loading || undefined}
      title={children.length > 32 ? children : undefined}
      className={cn('relative max-w-full min-w-0', loading && 'pointer-events-none')}
      onClick={(event) => onClick(event.detail === 0)}
    >
      <span className={cn('min-w-0 truncate', loading && 'invisible')}>{children}</span>
      {loading && <Spinner className="absolute inset-0 m-auto" />}
    </Button>
  );
}

/** What opens inside a row: a setup field, a key link, a token field, or the confirm for reading from the project. */
function EditorFor({
  item,
  editor,
  data,
  stored,
  pipelineId,
  pipelineName,
  primary,
  onKeys,
  onSource,
  onClose,
}: {
  item: RequirementItem;
  editor: Editor;
  data: RequirementsState;
  stored: KeyInfo[] | null;
  pipelineId: string;
  pipelineName: string;
  primary: boolean;
  onKeys: () => void;
  onSource: () => Promise<void>;
  onClose: () => void;
}) {
  const setup = data.setup;
  if (editor === 'fill') {
    const field = setup?.fields.find((each) => each.id === item.name || `setup:${each.id}` === item.id) ?? null;
    if (!field || !setup) return <p className="mt-2 text-caption text-fg-tertiary">This field isn’t in the pipeline’s setup any more.</p>;
    return <FieldEditor key={field.id} field={field} data={data} primary={primary} onDone={onClose} />;
  }
  if (editor === 'key') {
    const entry = setup?.keys.find((key) => key.name === item.name) ?? null;
    if (entry) {
      return (
        <div className="mt-3">
          <KeyLink
            entry={entry}
            stored={stored}
            pipelineId={pipelineId}
            pipelineName={pipelineName}
            startChanging={item.state === 'met'}
            onCancel={onClose}
            onBind={async (name, keyName) => {
              await data.save({ keys: { [name]: keyName } });
              onKeys();
              onClose();
            }}
          />
        </div>
      );
    }
  }
  if (editor === 'source') return <SourceConfirm item={item} primary={primary} onConfirm={onSource} onCancel={onClose} />;
  const target = item.fixes.find((fix) => fix.action === 'pasteKey')?.target ?? keyNameFor(item.name);
  return <TokenField item={item} keyName={target} pipelineName={pipelineName} primary={primary} data={data} onKeys={onKeys} onDone={onClose} />;
}

function FieldEditor({ field, data, primary, onDone }: { field: NonNullable<RequirementsState['setup']>['fields'][number]; data: RequirementsState; primary: boolean; onDone: () => void }) {
  const setup = data.setup!;
  const [draft, setDraft] = useState<SetupData>(() => initialData([field], setup.values));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (next: SetupData) => {
    setSaving(true);
    setError(null);
    try {
      await data.save({ values: { ...withoutField(setup.values, field.id), ...toValues([field], next) } });
      onDone();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3">
      <SetupForm fields={[field]} data={draft} disabled={saving} onChange={setDraft} onSubmit={(next) => void submit(next)}>
        <div className="flex justify-end">
          <LoadingButton type="submit" size="sm" variant={primary ? 'primary' : 'secondary'} loading={saving}>
            Save
          </LoadingButton>
        </div>
        {error && <Notice tone="failed">Couldn’t save: {error}</Notice>}
      </SetupForm>
    </div>
  );
}

/** A bearer token or key an MCP server takes: straight to the keychain under its slot's name, never shown again. */
function TokenField({
  item,
  keyName,
  pipelineName,
  primary,
  data,
  onKeys,
  onDone,
}: {
  item: RequirementItem;
  keyName: string;
  pipelineName: string;
  primary: boolean;
  data: RequirementsState;
  onKeys: () => void;
  onDone: () => void;
}) {
  const fieldId = useId();
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!value || saving) return;
    setSaving(true);
    setError(null);
    try {
      await call('keys.set', { name: keyName, value, label: `${pipelineName}: ${item.title}`.slice(0, 200) });
      setValue('');
      onKeys();
      await data.settle();
      onDone();
    } catch (cause) {
      setError(`Couldn’t save it: ${errorMessage(cause)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="mt-3 flex flex-col gap-1.5">
      <label htmlFor={fieldId} className="sr-only">
        Key for {item.title}
      </label>
      <div className="flex gap-2">
        <Input
          id={fieldId}
          type="password"
          autoComplete="off"
          autoFocus
          value={value}
          maxLength={4096}
          placeholder="Paste the key or token"
          disabled={saving}
          invalid={Boolean(error)}
          onChange={(event) => setValue(event.target.value)}
        />
        <LoadingButton type="submit" variant={primary ? 'primary' : 'secondary'} loading={saving} disabled={!value}>
          Save
        </LoadingButton>
      </div>
      <p className="text-caption text-fg-tertiary [overflow-wrap:anywhere]">
        It goes straight to your keychain as <span className="font-mono">{keyName}</span>. Agents get it only while a step runs.
      </p>
      {error && <Notice tone="failed">{error}</Notice>}
    </form>
  );
}

function SourceConfirm({ item, primary, onConfirm, onCancel }: { item: RequirementItem; primary: boolean; onConfirm: () => Promise<void>; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-3 rounded-sm border border-border bg-bg-subtle px-3 py-2.5">
      <p className="text-caption text-fg-secondary [overflow-wrap:anywhere]">
        Dashagent reads what <span className="text-fg">{item.title}</span> (<span className="font-mono">{item.name}</span>) needs from the project’s{' '}
        <span className="font-mono text-fg">.env</span> and <span className="font-mono text-fg">.mcp.json</span>, once, and keeps it in your keychain. Values are never shown.
      </p>
      {error && (
        <Notice tone="failed" className="mt-2">
          {error}
        </Notice>
      )}
      <div className="mt-2.5 flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <LoadingButton
          size="sm"
          variant={primary ? 'primary' : 'secondary'}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onConfirm();
            } catch (cause) {
              setError(errorMessage(cause));
              setBusy(false);
            }
          }}
        >
          Read and import
        </LoadingButton>
      </div>
    </div>
  );
}

/** True once `ms` have passed since `since` (null: never). */
function useElapsed(since: number | null, ms: number): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    setElapsed(false);
    if (since === null) return;
    const left = since + ms - Date.now();
    if (left <= 0) {
      setElapsed(true);
      return;
    }
    const timer = setTimeout(() => setElapsed(true), left);
    return () => clearTimeout(timer);
  }, [since, ms]);
  return elapsed;
}

/** The values without one field, so saving it empty clears it instead of keeping the old value. */
function withoutField(values: Record<string, unknown>, id: string) {
  return Object.fromEntries(Object.entries(values).filter(([key]) => key !== id)) as NonNullable<RequirementsState['setup']>['values'];
}
