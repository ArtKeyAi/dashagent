import { CONTEXT_NOTES_LIMIT, type ContextInfo, type ContextScope } from '@dashagent/types';
import { useEffect, useId, useRef, useState } from 'react';
import { Button, cn, formatCount, Label, Notice, Textarea } from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { notesPlaceholder } from './describe';

const saveKeys = platform === 'darwin' ? '⌘S' : 'Ctrl+S';

type Status = 'idle' | 'saving' | 'saved';

/**
 * A scope's notes: Markdown, saved when the field loses focus or on Ctrl+S (⌘S), and only when they changed (a
 * suite's or a step's save is a History entry). A save says so quietly beside the label. A draft the user is
 * still writing is never replaced by a refetch, and one left unsaved (a page switch unmounts without a blur) is saved
 * on the way out.
 */
export function NotesField({ scope, info, onSaved, rows }: { scope: ContextScope; info: ContextInfo; onSaved: (info: ContextInfo) => void; rows: number }) {
  const id = useId();
  const [draft, setDraft] = useState(info.notes);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  // What the server holds: a draft that differs is unsaved.
  const saved = useRef(info.notes);
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const saving = useRef<Promise<void> | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  // Someone else changed the notes (the chat, an undo): follow them, unless the user is mid-edit.
  useEffect(() => {
    if (latestDraft.current === saved.current) setDraft(info.notes);
    saved.current = info.notes;
  }, [info.notes]);

  // "Saved" fades after a moment.
  useEffect(() => {
    if (status !== 'saved') return;
    const timer = window.setTimeout(() => setStatus('idle'), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  // Leaving with unsaved notes (a page switch, a closed panel) saves them.
  useEffect(
    () => () => {
      if (latestDraft.current !== saved.current && !saving.current) {
        void call('context.setNotes', { scope: scopeRef.current, notes: latestDraft.current }).catch(() => {});
      }
    },
    [],
  );

  const save = async () => {
    const notes = latestDraft.current;
    if (notes === saved.current || saving.current) return;
    setStatus('saving');
    setError(null);
    const run = (async () => {
      try {
        const next = await call('context.setNotes', { scope: scopeRef.current, notes });
        saved.current = next.notes;
        onSaved(next);
        setStatus('saved');
      } catch (cause) {
        setError(errorMessage(cause));
        setStatus('idle');
      }
    })();
    saving.current = run;
    await run;
    saving.current = null;
    // Typed more while the save was on its way, then left the field: that blur found a save running, so save now.
    if (latestDraft.current !== saved.current && document.activeElement !== fieldRef.current) void save();
  };

  const count = draft.length;
  const nearLimit = count >= CONTEXT_NOTES_LIMIT * 0.8;
  const full = count >= CONTEXT_NOTES_LIMIT;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <Label htmlFor={id}>Notes</Label>
        <span aria-live="polite" className="flex items-baseline gap-2 text-caption text-fg-tertiary tabular-nums">
          {/* The status stays mounted so it can fade out; its text holds until the fade ends. Faded, it's hidden too, so a
              screen reader or a contrast check never meets an invisible "Saved". */}
          <span
            className={cn(
              'transition-[opacity,visibility] duration-180 ease-out motion-reduce:duration-120',
              status === 'idle' ? 'invisible opacity-0' : 'opacity-100',
            )}
          >
            <StatusText status={status} />
          </span>
          {nearLimit && (
            <span className={cn(full && 'text-fg')}>
              {formatCount(count)} / {formatCount(CONTEXT_NOTES_LIMIT)}
            </span>
          )}
        </span>
      </div>
      <Textarea
        ref={fieldRef}
        id={id}
        rows={rows}
        value={draft}
        maxLength={CONTEXT_NOTES_LIMIT}
        placeholder={notesPlaceholder(scope)}
        aria-describedby={`${id}-hint`}
        className="max-h-[60vh] min-h-24 leading-5 [overflow-wrap:anywhere]"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void save()}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
            event.preventDefault();
            void save();
          }
        }}
      />
      {error ? (
        <Notice
          tone="failed"
          action={
            <Button size="sm" onClick={() => void save()}>
              Try again
            </Button>
          }
        >
          Couldn’t save your notes: {error}
        </Notice>
      ) : (
        <p id={`${id}-hint`} className="text-caption text-fg-tertiary">
          {full
            ? `Notes are full: they hold at most ${formatCount(CONTEXT_NOTES_LIMIT)} characters. Move long material into a file.`
            : `Markdown. Agents always get your notes in full. Saves when you click away, or with ${saveKeys}.`}
        </p>
      )}
    </div>
  );
}

/** Keeps the last words while fading out, so "Saved" doesn't blank before it's gone. */
function StatusText({ status }: { status: Status }) {
  const last = useRef<Exclude<Status, 'idle'>>('saved');
  if (status !== 'idle') last.current = status;
  return <>{last.current === 'saving' ? 'Saving…' : 'Saved'}</>;
}
