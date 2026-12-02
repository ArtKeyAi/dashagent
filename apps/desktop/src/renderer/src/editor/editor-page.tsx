import type { PendingReview, SuiteDetail } from '@halfdesk/types';
import { FolderOpen } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  cn,
  Kbd,
  StatusDot,
  Tabs,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@halfdesk/ui';
import { ChangesView } from '@/dashboards/changes-view';
import { call, listen } from '@/lib/data';
import { setLeaveGuard } from '@/lib/leave-guard';
import { PendingReviews } from '@/suites/review-card';
import { ActionsSection } from './actions';
import { AgentsSection } from './agents';
import { BundlesSection } from './bundles';
import { CapabilitiesSection } from './capabilities';
import { EditorContext, sectionOf, type Editor, type Focus, type Section } from './context';
import { FilesSection } from './files';
import { RulesSection } from './rules';
import { useEdit } from './save';
import { SopSection } from './sop';
import { WorkflowsSection } from './workflows';

const sections: Array<{ id: Section; label: string; about: string }> = [
  { id: 'sop', label: 'SOP', about: 'AGENTS.md, which the orchestrator follows, and your preferences' },
  { id: 'agents', label: 'Subagents', about: 'The agents the orchestrator hands work to' },
  { id: 'workflows', label: 'Workflows', about: 'Saved tasks over the subagents' },
  { id: 'actions', label: 'Actions', about: 'Scripts and MCP tools with typed inputs' },
  { id: 'bundles', label: 'Bundles', about: 'Where files go: one folder per item, and other outputs' },
  { id: 'capabilities', label: 'Capabilities', about: 'What can act, and when it asks you' },
  { id: 'rules', label: 'Rules', about: 'Rules learned from your feedback' },
  { id: 'files', label: 'Files', about: 'Every file of the suite' },
  { id: 'changes', label: 'Changes', about: 'Every change, with undo' },
];

/**
 * The suite editor (M6, M6d): SOP, Subagents, Workflows, Actions, Bundles, Capabilities, Rules, Files and Changes, for
 * Imported and Created suites alike. Each section edits a draft and saves it as one change you can undo; leaving a
 * section, the page or a picked item with unsaved edits asks first. 1–9 switch sections, N adds in the current one,
 * Ctrl+S saves and Escape goes back to the suite. Loaded lazily, with `motion`; CodeMirror is a further chunk.
 */
export default function EditorPage({
  suite,
  onSuite,
  onClose,
  initial,
}: {
  suite: SuiteDetail;
  onSuite: (suite: SuiteDetail) => void;
  onClose: () => void;
  initial?: Focus;
}) {
  const [focus, setFocus] = useState<Focus>(() => {
    const start = initial ?? { section: 'workflows' };
    return { ...start, section: sectionOf(start) };
  });
  const dirty = useRef(new Map<string, boolean>());
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const reviews = usePendingReviews(suite.id);

  const isDirty = useCallback(() => [...dirty.current.values()].some(Boolean), []);
  const setDirty = useCallback((key: string, value: boolean) => {
    if (value) dirty.current.set(key, true);
    else dirty.current.delete(key);
  }, []);
  const confirmLeave = useCallback(
    (proceed: () => void) => {
      if (isDirty()) setLeaving(() => proceed);
      else proceed();
    },
    [isDirty],
  );
  // The sidebar, Ctrl+1–5 and suite requests from elsewhere ask through the same dialog.
  useEffect(() => setLeaveGuard({ dirty: isDirty, ask: (proceed) => setLeaving(() => proceed) }), [isDirty]);

  const refresh = useCallback(async () => {
    try {
      onSuite(await call('suites.get', { suiteId: suite.id }));
    } catch {
      // The next save or event reads it again.
    }
  }, [suite.id, onSuite]);
  const edit = useEdit(suite.id, () => void refresh());
  // Something else changed the folder (a chat edit kept, an undo, a rule learned): read the detail again, unless a
  // draft is open, which keeps the detail it started from (its step indexes count from it).
  useEffect(
    () =>
      listen((event) => {
        if (event.name === 'history.changed' && event.payload.suiteId === suite.id && !isDirty()) void refresh();
      }),
    [suite.id, isDirty, refresh],
  );

  const go = useCallback((next: Focus) => confirmLeave(() => setFocus({ ...next, section: sectionOf(next) })), [confirmLeave]);

  // 1–9 switch sections. Escape: the first one leaves a text field or the code editor; the next goes back to the
  // suite. Both stand down while a dialog or menu is open.
  const section = sectionOf(focus);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const index = Number(event.key) - 1;
      if (event.key !== 'Escape' && !sections[index]) return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')) return;
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (event.key === 'Escape') {
        if (typing) (target as HTMLElement).blur();
        else confirmLeave(onClose);
        return;
      }
      if (typing) return;
      event.preventDefault();
      if (sections[index]!.id !== section) go({ section: sections[index]!.id });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmLeave, onClose, go, section]);

  const editor: Editor = useMemo(
    () => ({ suite, save: edit.save, saving: edit.saving, refresh, setDirty, confirmLeave, go, focus }),
    [suite, edit.save, edit.saving, refresh, setDirty, confirmLeave, go, focus],
  );

  return (
    <EditorContext.Provider value={editor}>
      <MotionConfig reducedMotion="user">
        <div className="flex h-full min-h-0 flex-col">
          {/* Nine sections fit the 720px a 960px window leaves: under 880px the tabs tighten and Open folder is its icon. */}
          <header className="@container flex h-11 shrink-0 items-center gap-2 border-b border-border pr-3 pl-6">
            <Tabs value={section} onValueChange={(next) => go({ section: next as Section })} className="min-w-0">
              <TabsList aria-label="Editor sections" className="gap-0.5 overflow-x-auto [scrollbar-width:none]">
                {sections.map(({ id, label, about }, index) => (
                  <Tooltip key={id}>
                    <TooltipTrigger asChild>
                      <TabsTrigger value={id} className="h-7 shrink-0 px-2 @max-[880px]:px-1.5">
                        {label}
                        {id === 'changes' && reviews > 0 && <StatusDot tone="waiting" />}
                      </TabsTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="flex items-center gap-2">
                      {id === 'changes' && reviews > 0 ? `${reviews} chat ${reviews === 1 ? 'edit waits' : 'edits wait'} for you` : about}
                      <Kbd variant="inverse">{index + 1}</Kbd>
                    </TooltipContent>
                  </Tooltip>
                ))}
              </TabsList>
            </Tabs>
            <div className="ml-auto flex shrink-0 items-center">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Open folder"
                    className="@max-[880px]:w-7 @max-[880px]:px-0"
                    onClick={() => void call('files.open', { path: suite.folder }).catch(() => {})}
                  >
                    <FolderOpen strokeWidth={1.75} aria-hidden />
                    <span className="@max-[880px]:hidden">Open folder</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" align="end">
                  Open the suite’s folder
                </TooltipContent>
              </Tooltip>
            </div>
          </header>
          <div className="min-h-0 flex-1">
            {section === 'sop' && <SopSection />}
            {section === 'agents' && <AgentsSection />}
            {section === 'workflows' && <WorkflowsSection />}
            {section === 'actions' && <ActionsSection />}
            {section === 'bundles' && <BundlesSection />}
            {section === 'capabilities' && <CapabilitiesSection />}
            {section === 'rules' && <RulesSection />}
            {section === 'files' && <FilesSection />}
            {section === 'changes' && (
              <div className="h-full min-h-0 overflow-y-auto">
                <div className={cn('max-w-[760px] px-2 pt-2 pb-12')}>
                  <PendingReviews suiteId={suite.id} preview={false} className="mx-4 mt-3 mb-2 border-b border-border pb-5" />
                  <ChangesView suiteId={suite.id} version="editor" now={Date.now()} wide onUndone={() => void refresh()} />
                </div>
              </div>
            )}
          </div>
        </div>
      </MotionConfig>
      {edit.dialog}
      <DiscardDialog
        open={leaving !== null}
        onDiscard={() => {
          const proceed = leaving;
          dirty.current.clear();
          setLeaving(null);
          proceed?.();
        }}
        onCancel={() => setLeaving(null)}
      />
    </EditorContext.Provider>
  );
}

function DiscardDialog({ open, onDiscard, onCancel }: { open: boolean; onDiscard: () => void; onCancel: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
        <AlertDialogDescription>What you changed here hasn’t been saved. Leaving drops it; the suite stays as it was.</AlertDialogDescription>
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Keep editing</Button>
          </AlertDialogCancel>
          <Button variant="primary" onClick={onDiscard}>
            Discard changes
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** How many chat edits wait for Keep or Discard: the Changes tab carries the waiting dot. */
function usePendingReviews(suiteId: string): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () =>
      call('suites.reviews', { suiteId }).then(
        (list: PendingReview[]) => live && setCount(list.filter((r) => r.state === 'pending').length),
        () => {},
      );
    void load();
    const stop = listen((event) => {
      if (event.name === 'history.changed' && event.payload.suiteId === suiteId) void load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [suiteId]);
  return count;
}
