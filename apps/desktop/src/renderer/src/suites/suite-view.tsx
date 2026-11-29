import type { SuiteDetail, SuiteId, SuiteSummary } from '@dashagent/types';
import { BookOpenText, ChevronLeft, Ellipsis, FileArchive, Pencil, TriangleAlert } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChatThread } from '@/chat/chat-thread';
import { SuiteContextSheet } from '@/context/context-sheet';
import { CreateSuite } from '@/dashboards/create-suite';
import { ExportDialog } from '@/dashboards/export-dialog';
import { DashboardPage } from '@/dashboards/dashboard-page';
import { useDashboard } from '@/dashboards/use-dashboard';
import { Badge, Skeleton } from '@dashagent/ui';
import { Button } from '@dashagent/ui';
import { EmptyState } from '@dashagent/ui';
import { Kbd } from '@dashagent/ui';
import { LoadingButton } from '@dashagent/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, useInstant } from '@dashagent/ui';
import { call, errorMessage, listen } from '@/lib/data';
import { useTopBarTitle } from '@/lib/top-bar';
import { useHotkey } from '@/lib/use-hotkey';
import { whenLeaving } from '@/lib/leave-guard';
import type { Focus } from '@/editor/context';
import { cn } from '@dashagent/ui';
import { ActionPanel } from './action-panel';
import { modeLabel } from './describe';

// The suite editor (M6) is its own chunk, with `motion`; CodeMirror is a further one inside it.
const EditorPage = lazy(() => import('@/editor/editor-page'));

/** What the list knows that the open suite must follow: a change here means the folder or settings changed. */
const watched = (p: SuiteSummary) => JSON.stringify([p.name, p.description, p.folder, p.settings, p.problems]);

/**
 * A suite open. Imported: its chat in the middle and the action panel on the right, which offers Create. Created
 * (M5): its dashboard fills the work area. The page keys on the dashboard's live status, not on the detail's
 * `hasDashboard`, so Create and its undo switch it at once. The top bar shows the way back, the suite's name and its
 * mode. Escape goes back to the list.
 */
export function SuiteView({
  suiteId,
  summary,
  initial,
  instant,
  onBack,
}: {
  suiteId: SuiteId;
  summary: SuiteSummary | null;
  initial: SuiteDetail | null;
  /** Opened from the keyboard: appear at once. */
  instant: boolean;
  onBack: (instant: boolean) => void;
}) {
  const [suite, setSuite] = useState<SuiteDetail | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const dashboard = useDashboard(suiteId);
  // The editor page (M6) opens over the suite: P, the top bar's Edit suite, or a Created page's More menu.
  const [editing, setEditing] = useState<(Focus & { instant: boolean }) | null>(null);
  const openEditor = useCallback((instant: boolean, focus: Focus = { section: 'workflows' }) => setEditing({ ...focus, instant }), []);
  const closeEditor = useCallback(() => setEditing(null), []);
  useHotkey('p', () => openEditor(true), { enabled: editing === null && suite !== null });

  const load = async () => {
    setLoading(true);
    try {
      setSuite(await call('suites.get', { suiteId }));
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  };

  // Loads once per suite; later changes arrive through `suites.changed`.
  useEffect(() => {
    if (!initial) void load();
  }, [suiteId]);

  const current = useRef(suite);
  current.current = suite;
  const editingNow = useRef(false);
  editingNow.current = editing !== null;

  // Follow the folder and settings: removed, renamed, fixed or broken. A change in its history (an edit, a chat edit
  // kept, an undo, "Save as workflow") can change its workflows too, so the detail is read again, except while the
  // editor is open: it reads the detail after its own saves, and a refresh mid-edit would reset its draft.
  useEffect(
    () =>
      listen((event) => {
        if (event.name === 'history.changed' && event.payload.suiteId === suiteId && !editingNow.current) {
          void call('suites.get', { suiteId }).then(setSuite, () => {});
          return;
        }
        if (event.name !== 'suites.changed') return;
        const next = event.payload.find((p) => p.id === suiteId);
        if (!next) {
          onBack(true);
          return;
        }
        if (current.current && watched(current.current) !== watched(next)) {
          void call('suites.get', { suiteId }).then(setSuite, () => {});
        }
      }),
    [suiteId, onBack],
  );

  // Escape goes back to the list. In a text field (the chat's composer) the first Escape only leaves the field, unless
  // the field used the key itself; dialogs and menus close first.
  // While the editor is open, it owns Escape (back to the suite, after asking about unsaved edits).
  useEffect(() => {
    if (editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) {
        target.blur();
        return;
      }
      onBack(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack, editing]);

  // Created or not: the dashboard's status once known, else what the detail says (null while neither has loaded).
  const created = dashboard.info ? dashboard.info.status !== 'none' : (suite?.declares.hasDashboard ?? null);

  // Create and its undo change what the folder declares (parameters, the dashboard): read the detail again, and let
  // the new page settle in rather than appear.
  const [switched, setSwitched] = useState(false);
  const lastCreated = useRef(created);
  useEffect(() => {
    const before = lastCreated.current;
    lastCreated.current = created;
    if (before === null || created === null || before === created) return;
    setSwitched(true);
    void call('suites.get', { suiteId }).then(setSuite, () => {});
  }, [created, suiteId]);

  const name = suite?.name ?? summary?.name ?? '';
  const hasDetail = suite !== null;
  // M6c: a suite without a dashboard reaches its context from the top bar (a Created one: More → Context).
  const [contextOpen, setContextOpen] = useState<{ instant: boolean } | null>(null);
  // M6d: More → Export suite (a Created page has it in its dashboard's More menu).
  const [exportOpen, setExportOpen] = useState<{ instant: boolean } | null>(null);
  const mode = suite?.settings.mode ?? summary?.settings.mode ?? null;
  const isEditing = editing !== null;
  const title = useMemo(
    () =>
      isEditing ? (
        <div className="flex min-w-0 items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Back to ${name}`}
                className="-ml-2 w-7 shrink-0 px-0"
                onClick={() => whenLeaving(closeEditor)}
              >
                <ChevronLeft strokeWidth={1.75} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start" className="flex items-center gap-2">
              Back to the suite <Kbd variant="inverse">Esc</Kbd>
            </TooltipContent>
          </Tooltip>
          <span className="min-w-0 truncate text-body text-fg-secondary" title={name}>
            {name}
          </span>
          <span aria-hidden className="text-fg-tertiary">
            /
          </span>
          <h1 className="shrink-0 text-body font-medium text-fg">Edit suite</h1>
        </div>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Back to AI Suites"
                className="-ml-2 w-7 shrink-0 px-0"
                onClick={(event) => onBack(event.detail === 0)}
              >
                <ChevronLeft strokeWidth={1.75} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start" className="flex items-center gap-2">
              Back to AI Suites <Kbd variant="inverse">Esc</Kbd>
            </TooltipContent>
          </Tooltip>
          <h1 className="min-w-0 truncate text-body font-medium text-fg" title={name}>
            {name}
          </h1>
          {mode && <Badge>{modeLabel(mode)}</Badge>}
          {hasDetail && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="sm" className="ml-1 shrink-0" onClick={(event) => openEditor(event.detail === 0)}>
                  <Pencil strokeWidth={1.75} aria-hidden />
                  Edit suite
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="flex items-center gap-2">
                Workflows, agents, instructions, rules and files <Kbd variant="inverse">P</Kbd>
              </TooltipContent>
            </Tooltip>
          )}
          {hasDetail && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="sm" className="shrink-0" onClick={(event) => setContextOpen({ instant: event.detail === 0 })}>
                  <BookOpenText strokeWidth={1.75} aria-hidden />
                  Context
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">What this suite's agents should know: notes, files and web pages</TooltipContent>
            </Tooltip>
          )}
          {hasDetail && created === false && <SuiteMoreMenu onExport={(instant) => setExportOpen({ instant })} />}
        </div>
      ),
    [name, mode, onBack, isEditing, hasDetail, created, openEditor, closeEditor],
  );
  useTopBarTitle(title);

  if (editing && suite) {
    return (
      <div className={cn('h-full min-h-0', !editing.instant && 'transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120')}>
        <Suspense fallback={null}>
          <EditorPage suite={suite} onSuite={setSuite} onClose={closeEditor} initial={editing} />
        </Suspense>
      </div>
    );
  }

  // Nothing to show until we know which page this is; both answers come quickly, so no skeleton flashes.
  if (created === null && !error) return null;

  // The top bar's Context opens this on both pages (a Created one also has More → Context in its side panel).
  const contextDialog = suite && (
    <Dialog open={contextOpen !== null} onOpenChange={(open) => !open && setContextOpen(null)}>
      <DialogContent
        instant={contextOpen?.instant}
        onEscapeKeyDown={() => setContextOpen((value) => value && { instant: true })}
        className="max-w-[560px] gap-1 px-5 pt-5"
      >
        <DialogTitle>Context</DialogTitle>
        <DialogDescription className="text-caption">Notes, files and web pages this suite's agents get with their instructions.</DialogDescription>
        <div className="-mx-5 mt-2 max-h-[min(640px,calc(100vh-180px))] overflow-y-auto px-5 pb-5">
          <SuiteContextSheet suite={suite} />
        </div>
      </DialogContent>
    </Dialog>
  );

  if (created && (suite || !error)) {
    if (!suite) return null;
    return (
      <>
        <DashboardPage
          suite={suite}
          onSuite={setSuite}
          dashboard={dashboard}
          onRemoved={() => onBack(false)}
          instant={instant && !switched}
          onEdit={(fromKeyboard) => openEditor(fromKeyboard)}
        />
        {contextDialog}
      </>
    );
  }

  return (
    <div
      className={cn(
        'grid h-full min-h-0 grid-cols-[minmax(0,1fr)_360px]',
        (!instant || switched) && 'transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120',
      )}
    >
      <section aria-label="Chat" className="flex min-h-0 min-w-0 flex-col overflow-hidden">
        <ChatThread chatId={suiteId} />
      </section>
      <aside aria-label="Action panel" className="flex min-h-0 min-w-0 flex-col border-l border-border">
        {suite ? (
          <ActionPanel
            key={suite.id}
            suite={suite}
            onSuite={setSuite}
            onRemoved={() => onBack(false)}
            footer={<CreateSuite suite={suite} job={dashboard.info?.job ?? null} />}
          />
        ) : error ? (
          <EmptyState
            icon={TriangleAlert}
            title="Couldn't open this suite"
            action={
              <LoadingButton onClick={() => void load()} loading={loading}>
                Try again
              </LoadingButton>
            }
          >
            {error}
          </EmptyState>
        ) : (
          <PanelSkeleton />
        )}
      </aside>
      {contextDialog}
      {suite && <ExportDialog suite={suite} open={exportOpen !== null} instant={exportOpen?.instant} onOpenChange={(open) => !open && setExportOpen(null)} />}
    </div>
  );
}

/** An Imported suite's More menu in the top bar (M6d): Export suite. */
function SuiteMoreMenu({ onExport }: { onExport: (instant: boolean) => void }) {
  const menu = useInstant();
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" aria-label="More" className="w-7 shrink-0 px-0" {...menu.trigger}>
              <Ellipsis strokeWidth={1.75} aria-hidden />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">More: export suite</TooltipContent>
      </Tooltip>
      <DropdownMenuContent instant={menu.instant} align="start" {...menu.content}>
        <DropdownMenuItem onSelect={() => onExport(menu.instant)}>
          <FileArchive strokeWidth={1.75} aria-hidden />
          Export suite
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PanelSkeleton() {
  return (
    <div aria-busy aria-label="Loading the suite" className="flex flex-col">
      <div className="flex h-11 items-center gap-2 border-b border-border px-3">
        <Skeleton className="h-4 w-10" />
        <Skeleton className="h-4 w-14" />
        <Skeleton className="h-4 w-14" />
      </div>
      <div className="flex flex-col gap-3 px-4 pt-5">
        <Skeleton className="h-8 w-full" />
        <div className="flex items-center justify-between">
          <Skeleton className="h-3.5 w-44" />
          <Skeleton className="h-8 w-16" />
        </div>
      </div>
    </div>
  );
}
