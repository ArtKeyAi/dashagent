import type { SuiteProblem } from '@dashagent/types';
import { ChevronRight, FileText, SlidersHorizontal } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button, cn, EmptyState, Notice, Segmented, Skeleton } from '@dashagent/ui';
import { Term } from '@/components/term';
import { call, errorMessage } from '@/lib/data';
import { Code } from './code';
import { useDirty, useEditor } from './context';
import { splitFrontMatter } from './ops';
import { ProblemsNotice, SaveBar } from './parts';
import { useDefinition } from './use-definition';

type Doc = 'sop' | 'preferences';

const about: Record<Doc, ReactNode> = {
  sop: (
    <>
      What this suite is for and how its work runs, stage by stage. The <Term word="orchestrator">orchestrator</Term> follows it, and
      every agent reads it first.
    </>
  ),
  preferences: 'Plain sentences every agent follows. The parameter values above them stay with Parameters and aren’t shown here.',
};

const SOP_STARTER = '# What this suite does\n\n\n## The SOP\n\nHand each stage to its subagent, in this order. Skip a stage whose file already exists.\n\n1. \n';

/**
 * SOP (M6d): AGENTS.md's prose, which the orchestrator follows (`sop.set`), with the section the app writes from
 * `suite.yaml` shown read only under it; and your preferences (`preferences.md`, its front matter kept byte for byte).
 */
export function SopSection() {
  const { focus, confirmLeave } = useEditor();
  const [doc, setDoc] = useState<Doc>(focus.target === 'preferences.md' ? 'preferences' : 'sop');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-4 px-6 pt-4">
        <Segmented
          aria-label="Which document"
          value={doc}
          onValueChange={(next) => next !== doc && confirmLeave(() => setDoc(next))}
          options={[
            { value: 'sop', label: 'AGENTS.md' },
            { value: 'preferences', label: 'Your preferences' },
          ]}
        />
        <p className="min-w-0 text-caption text-fg-tertiary">{about[doc]}</p>
      </div>
      {doc === 'sop' ? <SopDoc /> : <PreferencesDoc />}
    </div>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <div aria-busy aria-label={label} className="mx-6 mt-4 mb-6 flex max-w-[760px] flex-1 flex-col gap-2 rounded-md border border-border p-4">
      <Skeleton className="h-4 w-48" />
      <Skeleton className="h-3.5 w-full" />
      <Skeleton className="h-3.5 w-5/6" />
    </div>
  );
}

function SopDoc() {
  const { save, saving, go } = useEditor();
  const { definition, error: loadError, retry } = useDefinition();
  const loaded = definition?.sop ?? null;
  const [text, setText] = useState<string | null>(null);
  const [base, setBase] = useState<string | null | undefined>(undefined);
  // A save (or an undo) reads the definition again: the draft starts over from what was saved.
  if (definition && loaded !== base) {
    setBase(loaded);
    setText(loaded);
  }
  const [problems, setProblems] = useState<SuiteProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const exists = loaded !== null;
  const dirty = definition !== null && text !== null && (!exists || text !== loaded);
  useDirty('sop', dirty);

  const submit = async () => {
    if (text === null) return;
    setProblems(null);
    setError(null);
    const result = await save([{ op: 'sop.set', text }], exists ? 'Changed the SOP' : 'Wrote the SOP');
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setError(result.error);
  };

  if (!definition && loadError) {
    return (
      <div className="px-6 pt-4">
        <Notice
          tone="failed"
          action={
            <div className="flex gap-2">
              <Button size="sm" onClick={retry}>
                Try again
              </Button>
              <Button size="sm" variant="ghost" onClick={() => go({ section: 'files', target: 'AGENTS.md' })}>
                Open in Files
              </Button>
            </div>
          }
        >
          Couldn’t read AGENTS.md: {loadError}
        </Notice>
      </div>
    );
  }
  if (!definition) return <Loading label="Loading AGENTS.md" />;
  if (text === null) {
    return (
      <EmptyState
        icon={FileText}
        title="No SOP yet"
        className="flex-1 items-center"
        action={
          <Button variant="primary" onClick={() => setText(SOP_STARTER)}>
            Write the SOP
          </Button>
        }
      >
        AGENTS.md tells the orchestrator what this suite is for and how its work runs. Without it, only saved workflows can run.
      </EmptyState>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col px-6 pt-3 pb-16">
      <ProblemsNotice problems={problems} error={error} className="mb-3 max-w-[760px]" />
      <div className="min-h-0 max-w-[760px] flex-1 overflow-hidden rounded-md border border-border focus-within:border-focus">
        <Code docKey="sop" value={text} onChange={setText} language="markdown" label="AGENTS.md" lineNumbers={false} problems={problems?.filter((p) => p.file === 'AGENTS.md')} />
      </div>
      <Generated text={definition.generated} />
      <SaveBar
        dirty={dirty}
        saving={saving}
        label={exists ? 'Unsaved changes' : 'AGENTS.md isn’t saved yet'}
        onSave={() => void submit()}
        onDiscard={() => {
          setProblems(null);
          setError(null);
          setText(loaded);
        }}
      />
    </div>
  );
}

/**
 * The section the app writes into AGENTS.md from `suite.yaml` (where files go, collections, actions, workflows): read
 * only, folded by default, so the prose keeps the room.
 */
function Generated({ text }: { text: string | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mt-3 max-w-[760px] shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="flex min-w-0 items-center gap-1.5 rounded-xs text-caption text-fg-secondary hover:text-fg"
      >
        <ChevronRight className={cn('size-3.5 shrink-0 text-fg-tertiary transition-transform duration-180 ease-out motion-reduce:transition-none', open && 'rotate-90')} strokeWidth={1.75} aria-hidden />
        This suite, from suite.yaml
        <span className="text-fg-tertiary">· written by the app after every save</span>
      </button>
      {open && (
        <div id={id} className="appear mt-2 max-h-48 overflow-y-auto rounded-md border border-border bg-bg-subtle px-3 py-2">
          {text ? (
            <pre className="font-mono text-caption whitespace-pre-wrap text-fg-secondary select-text [overflow-wrap:anywhere]">{text}</pre>
          ) : (
            <p className="text-caption text-fg-tertiary">Not written yet. The next save adds it at the end of AGENTS.md.</p>
          )}
        </div>
      )}
    </div>
  );
}

const PREFERENCES = 'preferences.md';

function PreferencesDoc() {
  const { suite, save, saving } = useEditor();
  const [loaded, setLoaded] = useState<{ head: string; body: string; exists: boolean } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState<string | null>(null);
  const [problems, setProblems] = useState<SuiteProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoadError(null);
    void (async () => {
      try {
        const files = await call('suites.files', { suiteId: suite.id });
        if (!files.some((file) => file.path === PREFERENCES)) {
          if (live) setLoaded({ head: '', body: '', exists: false });
          return;
        }
        const file = await call('suites.readFile', { suiteId: suite.id, path: PREFERENCES });
        if (live) setLoaded({ ...splitFrontMatter(file.text), exists: true });
      } catch (cause) {
        if (live) setLoadError(errorMessage(cause));
      }
    })();
    return () => {
      live = false;
    };
  }, [suite, attempt]);

  const [base, setBase] = useState(loaded);
  if (loaded !== base) {
    setBase(loaded);
    setText(loaded && loaded.exists ? loaded.body : null);
  }

  const dirty = loaded !== null && text !== null && (!loaded.exists || text !== loaded.body);
  useDirty('preferences', dirty);

  const submit = async () => {
    if (!loaded || text === null) return;
    setProblems(null);
    setError(null);
    const result = await save([{ op: 'file.write', path: PREFERENCES, text: loaded.head + text }], loaded.exists ? 'Changed your preferences' : 'Wrote your preferences');
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setError(result.error);
  };

  if (loadError) {
    return (
      <div className="px-6 pt-4">
        <Notice tone="failed" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
          Couldn’t read {PREFERENCES}: {loadError}
        </Notice>
      </div>
    );
  }
  if (!loaded) return <Loading label="Loading your preferences" />;
  if (text === null) {
    return (
      <EmptyState
        icon={SlidersHorizontal}
        title="No preferences yet"
        className="flex-1 items-center"
        action={
          <Button variant="primary" onClick={() => setText('# Your preferences\n\n')}>
            Write your preferences
          </Button>
        }
      >
        Create dashboard writes them from your parameters. You can also write a few sentences yourself: every agent follows them.
      </EmptyState>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col px-6 pt-3 pb-16">
      <ProblemsNotice problems={problems} error={error} className="mb-3 max-w-[760px]" />
      <div className="min-h-0 max-w-[760px] flex-1 overflow-hidden rounded-md border border-border focus-within:border-focus">
        <Code docKey={PREFERENCES} value={text} onChange={setText} language="markdown" label={PREFERENCES} lineNumbers={false} problems={problems?.filter((p) => p.file === PREFERENCES)} />
      </div>
      <SaveBar
        dirty={dirty}
        saving={saving}
        label={loaded.exists ? 'Unsaved changes' : `${PREFERENCES} isn’t saved yet`}
        onSave={() => void submit()}
        onDiscard={() => {
          setProblems(null);
          setError(null);
          setText(loaded.exists ? loaded.body : null);
        }}
      />
    </div>
  );
}
