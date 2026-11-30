import { CONTEXT_NOTES_LIMIT, type ContextInfo, type ContextScope } from '@dashagent/types';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button, cn, formatCount, Label, Notice, Textarea } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { notesPlaceholder } from './describe';

/** How long after the last keystroke the notes save on their own. */
const AUTOSAVE_MS = 800;

type Status = 'idle' | 'saving' | 'saved';

/**
 * A scope's notes: Markdown, saved as you type (a moment after the last keystroke), when the field loses focus, on
 * Ctrl+S (⌘S), and on the way out (a page switch, a closed panel, the window closing or reloading), so nothing typed
 * is lost. A suite's or a step's notes are a History entry: the saves while typing are drafts the orchestrator writes
 * at once, and the save that ends them (leaving the field, Ctrl+S, leaving) records them as one change. A save of new
 * words says so quietly beside the label. A draft the user is still writing is never replaced by a refetch.
 */
export function NotesField({ scope, info, onSaved, rows }: { scope: ContextScope; info: ContextInfo; onSaved: (info: ContextInfo) => void; rows: number }) {
  const id = useId();
  const [draft, setDraft] = useState(info.notes);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  // What the file holds, and what History has: a draft that differs from either is unsaved or unrecorded.
  const saved = useRef(info.notes);
  const recorded = useRef(info.notes);
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const saving = useRef(false);
  /** A save asked for while another ran: it runs next. A recording one wins over a draft. */
  const queued = useRef<'draft' | 'record' | null>(null);
  const timer = useRef<number | null>(null);
  const mounted = useRef(true);

  // Someone else changed the notes (the chat, an undo): follow them, unless the user is mid-edit. A save of ours
  // coming back changes nothing.
  useEffect(() => {
    if (info.notes === saved.current) return;
    if (latestDraft.current === saved.current) setDraft(info.notes);
    saved.current = info.notes;
    recorded.current = info.notes;
  }, [info.notes]);

  // "Saved" fades after a moment.
  useEffect(() => {
    if (status !== 'saved') return;
    const timer = window.setTimeout(() => setStatus('idle'), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  const save = useCallback(async (record: boolean): Promise<void> => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (saving.current) {
      queued.current = record ? 'record' : (queued.current ?? 'draft');
      return;
    }
    const notes = latestDraft.current;
    const fresh = notes !== saved.current;
    if (!fresh && (!record || notes === recorded.current)) return;
    saving.current = true;
    if (mounted.current) {
      // A draft saves without a word until it's done; the field keeps its calm while the user types.
      if (fresh && record) setStatus('saving');
      setError(null);
    }
    try {
      const next = await call('context.setNotes', { scope: scopeRef.current, notes, ...(record ? {} : { draft: true }) });
      saved.current = next.notes;
      if (record) recorded.current = next.notes;
      onSavedRef.current(next);
      if (mounted.current && fresh) setStatus('saved');
    } catch (cause) {
      if (mounted.current) {
        setError(errorMessage(cause));
        setStatus('idle');
      }
    } finally {
      saving.current = false;
    }
    const next = queued.current;
    queued.current = null;
    if (next) void save(next === 'record');
  }, []);

  // Leaving (a page switch, a closed panel) or the window closing or reloading saves what's there, and records it.
  useEffect(() => {
    mounted.current = true;
    const leave = () => void save(true);
    window.addEventListener('pagehide', leave);
    return () => {
      mounted.current = false;
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [save]);

  const type = (value: string) => {
    setDraft(value);
    latestDraft.current = value;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(false), AUTOSAVE_MS);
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
        id={id}
        rows={rows}
        value={draft}
        maxLength={CONTEXT_NOTES_LIMIT}
        placeholder={notesPlaceholder(scope)}
        aria-describedby={`${id}-hint`}
        className="max-h-[60vh] min-h-24 leading-5 [overflow-wrap:anywhere]"
        onChange={(event) => type(event.target.value)}
        onBlur={() => void save(true)}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
            event.preventDefault();
            void save(true);
          }
        }}
      />
      {error ? (
        <Notice
          tone="failed"
          action={
            <Button size="sm" onClick={() => void save(true)}>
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
            : 'Markdown. Agents always get your notes in full. Saves as you type.'}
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
