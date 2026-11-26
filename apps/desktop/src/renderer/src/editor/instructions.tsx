import type { PipelineProblem } from '@dashagent/types';
import { FileText, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, EmptyState, Notice, Segmented, Skeleton } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { Code } from './code';
import { useDirty, useEditor } from './context';
import { splitFrontMatter } from './ops';
import { ProblemsNotice, SaveBar } from './parts';

type Doc = 'agents' | 'preferences';

const docs: Record<Doc, { path: string; label: string; about: string }> = {
  agents: { path: 'AGENTS.md', label: 'AGENTS.md', about: 'What this pipeline is for, its house style and its folders. Every agent reads it first.' },
  preferences: {
    path: 'preferences.md',
    label: 'Your preferences',
    about: 'Plain sentences every step follows. The parameter values above them stay with Parameters and aren’t shown here.',
  },
};

const starters: Record<Doc, string> = {
  agents: '# What this pipeline does\n\n\n## House style\n\n- \n',
  preferences: '# Your preferences\n\n',
};

/** Instructions: `AGENTS.md`, and the body of `preferences.md` (its front matter, the parameter values, is kept byte for byte). */
export function InstructionsSection() {
  const { focus, confirmLeave } = useEditor();
  const [doc, setDoc] = useState<Doc>(focus.target === 'preferences.md' ? 'preferences' : 'agents');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-4 px-6 pt-4">
        <Segmented
          aria-label="Which instructions"
          value={doc}
          onValueChange={(next) => next !== doc && confirmLeave(() => setDoc(next))}
          options={[
            { value: 'agents', label: docs.agents.label },
            { value: 'preferences', label: docs.preferences.label },
          ]}
        />
        <p className="min-w-0 text-caption text-fg-tertiary">{docs[doc].about}</p>
      </div>
      <InstructionDoc key={doc} doc={doc} />
    </div>
  );
}

function InstructionDoc({ doc }: { doc: Doc }) {
  const { pipeline, save, saving } = useEditor();
  const { path } = docs[doc];
  const [loaded, setLoaded] = useState<{ head: string; body: string; exists: boolean } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState<string | null>(null);
  const [problems, setProblems] = useState<PipelineProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoadError(null);
    void (async () => {
      try {
        const files = await call('pipelines.files', { pipelineId: pipeline.id });
        if (!files.some((file) => file.path === path)) {
          if (live) setLoaded({ head: '', body: '', exists: false });
          return;
        }
        const file = await call('pipelines.readFile', { pipelineId: pipeline.id, path });
        const parts = doc === 'preferences' ? splitFrontMatter(file.text) : { head: '', body: file.text };
        if (live) setLoaded({ ...parts, exists: true });
      } catch (cause) {
        if (live) setLoadError(errorMessage(cause));
      }
    })();
    return () => {
      live = false;
    };
  }, [pipeline, path, doc, attempt]);

  const [base, setBase] = useState(loaded);
  if (loaded !== base) {
    setBase(loaded);
    setText(loaded && loaded.exists ? loaded.body : null);
  }

  const dirty = loaded !== null && text !== null && (!loaded.exists || text !== loaded.body);
  useDirty(`instructions-${doc}`, dirty);

  const submit = async () => {
    if (!loaded || text === null) return;
    setProblems(null);
    setError(null);
    const result = await save([{ op: 'file.write', path, text: loaded.head + text }], `${loaded.exists ? 'Changed' : 'Wrote'} ${doc === 'agents' ? 'AGENTS.md' : 'your preferences'}`);
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setError(result.error);
  };

  if (loadError) {
    return (
      <div className="px-6 pt-4">
        <Notice tone="failed" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
          Couldn’t read {path}: {loadError}
        </Notice>
      </div>
    );
  }
  if (!loaded) {
    return (
      <div aria-busy aria-label={`Loading ${path}`} className="mx-6 mt-4 mb-6 flex max-w-[760px] flex-1 flex-col gap-2 rounded-md border border-border p-4">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-5/6" />
      </div>
    );
  }
  if (text === null) {
    return (
      <EmptyState
        icon={doc === 'agents' ? FileText : SlidersHorizontal}
        title={doc === 'agents' ? 'No AGENTS.md yet' : 'No preferences yet'}
        className="flex-1 items-center"
        action={
          <Button variant="primary" onClick={() => setText(starters[doc])}>
            {doc === 'agents' ? 'Write AGENTS.md' : 'Write your preferences'}
          </Button>
        }
      >
        {doc === 'agents'
          ? 'It tells every agent what this pipeline is for, how it writes and where things go. Without it, each agent only has its own file.'
          : 'Create pipeline writes them from your parameters. You can also write a few sentences yourself: every step follows them.'}
      </EmptyState>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col px-6 pt-3 pb-16">
      <ProblemsNotice problems={problems} error={error} className="mb-3 max-w-[760px]" />
      <div className="min-h-0 max-w-[760px] flex-1 overflow-hidden rounded-md border border-border focus-within:border-focus">
        <Code docKey={path} value={text} onChange={setText} language="markdown" label={path} lineNumbers={false} problems={problems?.filter((p) => p.file === path)} />
      </div>
      <SaveBar
        dirty={dirty}
        saving={saving}
        label={loaded.exists ? 'Unsaved changes' : `${path} isn’t saved yet`}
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
