import type { PipelineProblem } from '@dashagent/types';
import { ListChecks, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  Button,
  cn,
  EmptyState,
  formatCount,
  Input,
  Kbd,
  LoadingButton,
  Meter,
  Notice,
  Skeleton,
  Spinner,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { useLearning } from '@/pipelines/learning';
import { modelOn, roleModelText } from '@/agents/models';
import { useAgentList, useModels } from '@/agents/use-models';
import { useDirty, useEditor } from './context';
import { countWords, ruleProblem } from './ops';
import { Detail, ProblemsNotice, SaveBar } from './parts';
import { Sortable } from './sortable';

interface Rule {
  key: string;
  text: string;
}

let keys = 0;
const toItems = (rules: string[]): Rule[] => rules.map((text) => ({ key: `r${++keys}`, text }));

/**
 * Rules: the learned list (`rules.md`), yours to add to, edit, delete and reorder, saved as one `rules.set`. The word
 * count runs against the 2,000-word mark where the model for writing tidies them; Tidy rules runs it now. A rule learned
 * while you edit doesn't overwrite your draft: a note says so, and Save replaces the list with yours.
 */
export function RulesSection() {
  const { pipeline, save, saving } = useEditor();
  const learning = useLearning(pipeline.id);
  const info = learning.info;
  const [draft, setDraft] = useState<Rule[] | null>(null);
  const [base, setBase] = useState<string[] | null>(null);
  const [problems, setProblems] = useState<PipelineProblem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [adding, setAdding] = useState('');
  const [tidyBusy, setTidyBusy] = useState(false);
  const [tidyError, setTidyError] = useState<string | null>(null);
  const addRef = useRef<HTMLInputElement>(null);

  const saved = info?.rules ?? null;
  const texts = draft?.map((rule) => rule.text) ?? null;
  const dirty = texts !== null && base !== null && JSON.stringify(texts) !== JSON.stringify(base);
  // The list changed underneath (a rule learned, a tidy): follow it unless there's a draft to keep.
  const moved = saved !== null && base !== null && JSON.stringify(saved) !== JSON.stringify(base);
  if (saved && (base === null || (moved && !dirty))) {
    setBase(saved);
    setDraft(toItems(saved));
  }
  useDirty('rules', dirty);
  useHotkey('n', () => addRef.current?.focus(), { enabled: info !== null });

  const words = useMemo(() => countWords([...(texts ?? []), ...(info?.notes ?? [])]), [texts, info?.notes]);
  const invalid = draft?.find((rule) => ruleProblem(rule.text) !== null) ?? null;
  const tidying = learning.jobs.some((job) => job.kind === 'consolidate');
  const { models } = useModels();
  const agents = useAgentList();
  // Named by the running job's route, else by your picks for writing (M6b: model names, never tier words).
  const tidyJob = learning.jobs.find((job) => job.kind === 'consolidate');
  const writing = roleModelText('writing', models, agents, pipeline.settings);
  const tidyModel = tidyJob?.route ? modelOn(tidyJob.route) : writing.phrase;
  const learningNow = learning.jobs.some((job) => job.kind === 'rule');

  const submit = async () => {
    setTried(true);
    setProblems(null);
    setError(null);
    if (!texts || invalid) return;
    const result = await save([{ op: 'rules.set', rules: texts.map((t) => t.trim()) }]);
    if (result.status === 'refused') setProblems(result.problems);
    if (result.status === 'failed') setError(result.error);
    if (result.status === 'applied') {
      // Read the saved list first, so the draft starts over from it rather than flashing the old one.
      await learning.reload();
      setTried(false);
      setBase(null);
    }
  };
  const add = () => {
    const text = adding.trim();
    if (!text || !draft) return;
    setDraft([...draft, { key: `r${++keys}`, text }]);
    setAdding('');
  };
  const tidy = async () => {
    setTidyBusy(true);
    setTidyError(null);
    try {
      await call('rules.tidy', { pipelineId: pipeline.id });
    } catch (cause) {
      setTidyError(errorMessage(cause));
    } finally {
      setTidyBusy(false);
    }
  };

  if (!info || !draft) {
    return (
      <Detail>
        {learning.error ? (
          <Notice tone="failed" action={<Button size="sm" onClick={() => void learning.reload()}>Try again</Button>}>
            Couldn’t read the rules: {learning.error}
          </Notice>
        ) : (
          <div aria-busy aria-label="Loading the rules" className="flex flex-col gap-2">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="mt-4 h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        )}
      </Detail>
    );
  }

  const near = words >= info.consolidateAt * 0.75;
  return (
    <div className="relative h-full min-h-0">
      <Detail>
        <header className="flex items-start justify-between gap-6">
          <div className="min-w-0">
            <h2 className="text-title text-fg">Rules</h2>
            <p className="mt-1 max-w-[520px] text-body text-fg-secondary">
              Learned from your feedback, gates you reject with a reason, and “from now on…” in the chat. Every agent follows them from the next run.
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex" tabIndex={dirty || draft.length === 0 ? 0 : undefined}>
                  <LoadingButton size="sm" loading={tidyBusy} disabled={tidying || dirty || (saved?.length ?? 0) === 0} onClick={() => void tidy()}>
                    Tidy rules
                  </LoadingButton>
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="end" className="max-w-64">
                {dirty ? 'Save or discard your edits first.' : `Merges duplicates and shortens the list with ${tidyModel}. You can undo it.`}
              </TooltipContent>
            </Tooltip>
          </div>
        </header>

        <div className="mt-5 flex max-w-[420px] flex-col gap-1.5">
          <p className="flex items-baseline justify-between gap-3 text-caption tabular-nums">
            <span className="text-fg">
              {formatCount(draft.length)} {draft.length === 1 ? 'rule' : 'rules'}
            </span>
            <span className={cn(near ? 'text-fg' : 'text-fg-secondary')}>
              {formatCount(words)} of {formatCount(info.consolidateAt)} words
            </span>
          </p>
          <Meter value={words / info.consolidateAt} label="Words against the tidy mark" />
          <p className="text-caption text-fg-tertiary">{words >= info.consolidateAt ? `Past the mark: after the next learned rule, ${tidyModel} tidies them.` : `Past the mark, ${tidyModel} tidies them.`}</p>
        </div>

        {(tidying || learningNow) && (
          <p className="mt-4 flex items-center gap-2 text-caption text-fg-tertiary" aria-live="polite">
            <Spinner />
            {tidying ? `Tidying the rules with ${tidyModel}…` : 'Learning from your feedback…'}
          </p>
        )}
        {moved && dirty && (
          <Notice className="mt-4" action={<Button size="sm" onClick={() => setBase(null)}>Show the new list</Button>}>
            The rules changed while you edited ({formatCount(saved!.length)} now). Saving replaces them with your list.
          </Notice>
        )}
        {tidyError && (
          <Notice tone="failed" className="mt-4">
            {tidyError}
          </Notice>
        )}
        <ProblemsNotice problems={problems} error={error} className="mt-4" />

        <div className="mt-6">
          {draft.length === 0 ? (
            <EmptyState icon={ListChecks} title="No rules yet" className="py-8">
              They arrive from your feedback, or add your own below. Each is one line every agent follows.
            </EmptyState>
          ) : (
            <Sortable items={draft} keyOf={(rule) => rule.key} nameOf={(rule) => `rule “${rule.text.slice(0, 40)}”`} onChange={setDraft} label="Rules" numberClass="pt-[9px]">
              {(rule) => (
                <RuleContent
                  rule={rule}
                  problem={tried || rule.text.length > 300 ? ruleProblem(rule.text) : null}
                  onChange={(text) => setDraft(draft.map((r) => (r.key === rule.key ? { ...r, text } : r)))}
                  onRemove={() => setDraft(draft.filter((r) => r.key !== rule.key))}
                />
              )}
            </Sortable>
          )}
          <form
            className="mt-3 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              add();
            }}
          >
            <Input ref={addRef} value={adding} onChange={(event) => setAdding(event.target.value)} placeholder="Add a rule, such as “Keep subject lines under 50 characters.”" maxLength={300} aria-label="New rule" />
            <Button type="submit" disabled={!adding.trim()}>
              Add rule
              <Kbd>N</Kbd>
            </Button>
          </form>
        </div>

        {info.notes.length > 0 && (
          <div className="mt-8">
            <h3 className="text-label text-fg">Kept as written</h3>
            <p className="mt-0.5 text-caption text-fg-tertiary">Hand-written lines in rules.md that aren’t rules. Edit them in Files.</p>
            <ul className="mt-2 flex flex-col gap-1 font-mono text-caption text-fg-secondary">
              {info.notes.map((note, index) => (
                <li key={index} className="[overflow-wrap:anywhere]">
                  {note}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Detail>
      <SaveBar
        dirty={dirty}
        saving={saving}
        onSave={() => void submit()}
        onDiscard={() => {
          setProblems(null);
          setError(null);
          setTried(false);
          setBase(null);
        }}
      />
    </div>
  );
}

function RuleContent({ rule, problem, onChange, onRemove }: { rule: Rule; problem: string | null; onChange: (text: string) => void; onRemove: () => void }) {
  return (
    <>
      <div className="min-w-0 flex-1">
        <Textarea
          aria-label="Rule"
          value={rule.text}
          rows={1}
          invalid={problem !== null}
          onChange={(event) => onChange(event.target.value.replace(/\r?\n/g, ' '))}
          className="field-sizing-content min-h-8 resize-none border-transparent bg-transparent py-1.5 hover:border-border focus:border-border-strong"
        />
        {problem && (
          <p className="mt-1 flex items-center gap-1.5 px-2.5 text-caption text-fg">
            <span aria-hidden className="inline-block size-2 rounded-full bg-status-failed" />
            {problem}
          </p>
        )}
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="sm" aria-label="Remove this rule" className="w-7 shrink-0 self-start px-0" onClick={onRemove}>
            <X strokeWidth={1.75} aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Remove rule</TooltipContent>
      </Tooltip>
    </>
  );
}
