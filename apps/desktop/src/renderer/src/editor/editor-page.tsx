import type { PendingReview, PipelineDetail } from '@dashagent/types';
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
} from '@dashagent/ui';
import { ChangesView } from '@/dashboards/changes-view';
import { call, listen } from '@/lib/data';
import { setLeaveGuard } from '@/lib/leave-guard';
import { PendingReviews } from '@/pipelines/review-card';
import { AgentsSection } from './agents';
import { EditorContext, type Editor, type Focus, type Section } from './context';
import { FilesSection } from './files';
import { InstructionsSection } from './instructions';
import { RulesSection } from './rules';
import { useEdit } from './save';
import { WorkflowsSection } from './workflows';

const sections: Array<{ id: Section; label: string }> = [
  { id: 'workflows', label: 'Workflows' },
  { id: 'agents', label: 'Agents' },
  { id: 'instructions', label: 'Instructions' },
  { id: 'rules', label: 'Rules' },
  { id: 'files', label: 'Files' },
  { id: 'changes', label: 'Changes' },
];

/**
 * The pipeline editor (M6): Workflows, Agents, Instructions, Rules, Files and Changes, for Imported and Created
 * pipelines alike. Each section edits a draft and saves it as one change you can undo; leaving a section, the page or
 * a picked item with unsaved edits asks first. 1–6 switch sections, N adds in the current one, Ctrl+S saves and
 * Escape goes back to the pipeline. Loaded lazily, with `motion`; CodeMirror is a further chunk.
 */
export default function EditorPage({
  pipeline,
  onPipeline,
  onClose,
  initial,
}: {
  pipeline: PipelineDetail;
  onPipeline: (pipeline: PipelineDetail) => void;
  onClose: () => void;
  initial?: Focus;
}) {
  const [focus, setFocus] = useState<Focus>(initial ?? { section: 'workflows' });
  const dirty = useRef(new Map<string, boolean>());
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const reviews = usePendingReviews(pipeline.id);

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
  // The sidebar, Ctrl+1–5 and pipeline requests from elsewhere ask through the same dialog.
  useEffect(() => setLeaveGuard({ dirty: isDirty, ask: (proceed) => setLeaving(() => proceed) }), [isDirty]);

  const refresh = useCallback(async () => {
    try {
      onPipeline(await call('pipelines.get', { pipelineId: pipeline.id }));
    } catch {
      // The next save or event reads it again.
    }
  }, [pipeline.id, onPipeline]);
  const edit = useEdit(pipeline.id, () => void refresh());
  // Something else changed the folder (a chat edit kept, an undo, a rule learned): read the detail again, unless a
  // draft is open, which keeps the detail it started from (its step indexes count from it).
  useEffect(
    () =>
      listen((event) => {
        if (event.name === 'history.changed' && event.payload.pipelineId === pipeline.id && !isDirty()) void refresh();
      }),
    [pipeline.id, isDirty, refresh],
  );

  const go = useCallback((next: Focus) => confirmLeave(() => setFocus(next)), [confirmLeave]);

  // 1–6 switch sections. Escape: the first one leaves a text field or the code editor; the next goes back to the
  // pipeline. Both stand down while a dialog or menu is open.
  const section = focus.section;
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
    () => ({ pipeline, save: edit.save, saving: edit.saving, refresh, setDirty, confirmLeave, go, focus }),
    [pipeline, edit.save, edit.saving, refresh, setDirty, confirmLeave, go, focus],
  );

  return (
    <EditorContext.Provider value={editor}>
      <MotionConfig reducedMotion="user">
        <div className="flex h-full min-h-0 flex-col">
          <header className="flex h-11 shrink-0 items-center gap-3 border-b border-border pr-3 pl-6">
            <Tabs value={focus.section} onValueChange={(next) => go({ section: next as Section })}>
              <TabsList aria-label="Editor sections" className="gap-0.5">
                {sections.map(({ id, label }, index) => (
                  <Tooltip key={id}>
                    <TooltipTrigger asChild>
                      <TabsTrigger value={id} className="h-7 px-2">
                        {label}
                        {id === 'changes' && reviews > 0 && <StatusDot tone="waiting" />}
                      </TabsTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="flex items-center gap-2">
                      {id === 'changes' && reviews > 0 ? `${reviews} chat ${reviews === 1 ? 'edit waits' : 'edits wait'} for you` : label}
                      <Kbd variant="inverse">{index + 1}</Kbd>
                    </TooltipContent>
                  </Tooltip>
                ))}
              </TabsList>
            </Tabs>
            <div className="ml-auto flex items-center">
              <Button variant="ghost" size="sm" onClick={() => void call('files.open', { path: pipeline.folder }).catch(() => {})}>
                <FolderOpen strokeWidth={1.75} aria-hidden />
                Open folder
              </Button>
            </div>
          </header>
          <div className="min-h-0 flex-1">
            {focus.section === 'workflows' && <WorkflowsSection />}
            {focus.section === 'agents' && <AgentsSection />}
            {focus.section === 'instructions' && <InstructionsSection />}
            {focus.section === 'rules' && <RulesSection />}
            {focus.section === 'files' && <FilesSection />}
            {focus.section === 'changes' && (
              <div className="h-full min-h-0 overflow-y-auto">
                <div className={cn('max-w-[760px] px-2 pt-2 pb-12')}>
                  <PendingReviews pipelineId={pipeline.id} className="mx-4 mt-3 mb-2 border-b border-border pb-5" />
                  <ChangesView pipelineId={pipeline.id} version="editor" now={Date.now()} wide onUndone={() => void refresh()} />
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
        <AlertDialogDescription>What you changed here hasn’t been saved. Leaving drops it; the pipeline stays as it was.</AlertDialogDescription>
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
function usePendingReviews(pipelineId: string): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () =>
      call('pipelines.reviews', { pipelineId }).then(
        (list: PendingReview[]) => live && setCount(list.filter((r) => r.state === 'pending').length),
        () => {},
      );
    void load();
    const stop = listen((event) => {
      if (event.name === 'history.changed' && event.payload.pipelineId === pipelineId) void load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [pipelineId]);
  return count;
}
