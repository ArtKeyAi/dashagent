import type { ContextInfo, ContextItem, ContextScope } from '@dashagent/types';
import { FilePlus, Globe, Info, RotateCw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  Button,
  cn,
  formatAgo,
  formatBytes,
  Input,
  Kbd,
  LoadingButton,
  Meter,
  Notice,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { budgetText, checkUrl, itemDelivery, itemIcon, overText, pageFetchError, PICK_TITLE, siteOf } from './describe';

type Action = 'refresh' | 'remove';

/**
 * A scope's files and pages: the list, Add file (the system picker), Add web page (an inline address field), the
 * budget a step gets, and a calm notice when something is over it. Rows change only from the orchestrator's answer.
 * `shortcuts` (the Context page only) adds F and W; inside a dashboard's panel those keys are left alone.
 */
export function ItemsSection({
  scope,
  info,
  apply,
  shortcuts,
  primaryEmpty,
}: {
  scope: ContextScope;
  info: ContextInfo;
  apply: (info: ContextInfo) => void;
  shortcuts: boolean;
  /** The empty state's Add file is the screen's primary action (the Context page). */
  primaryEmpty: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [pageForm, setPageForm] = useState<{ instant: boolean } | null>(null);
  // Rows act on their own: one row fetching doesn't hold up another's Remove. The orchestrator's event after each
  // change reads the whole scope again, so the list settles on its latest state whatever order the answers come in.
  const [busy, setBusy] = useState<Record<string, Action>>({});
  const [rowError, setRowError] = useState<{ itemId: string; message: string } | null>(null);

  // Rows that arrive after the first render fade in; the ones already there don't.
  const known = useRef<Set<string> | null>(null);
  const fresh = new Set<string>();
  if (known.current) for (const item of info.items) if (!known.current.has(item.id)) fresh.add(item.id);
  useEffect(() => {
    known.current = new Set(info.items.map((item) => item.id));
  }, [info.items]);

  const addFile = async () => {
    if (adding) return;
    setAddError(null);
    try {
      const { path } = await call('files.pickFile', { title: PICK_TITLE, extensions: [] });
      if (!path) return;
      setAdding(true);
      apply(await call('context.addFile', { scope, path }));
    } catch (cause) {
      setAddError(errorMessage(cause));
    } finally {
      setAdding(false);
    }
  };

  const openPageForm = (instant: boolean) => {
    setAddError(null);
    setPageForm({ instant });
  };

  const act = async (kind: Action, item: ContextItem) => {
    if (busy[item.id]) return;
    setBusy((current) => ({ ...current, [item.id]: kind }));
    setRowError((current) => (current?.itemId === item.id ? null : current));
    try {
      apply(await call(kind === 'refresh' ? 'context.refreshPage' : 'context.remove', { scope, itemId: item.id }));
    } catch (cause) {
      const message = errorMessage(cause);
      const plain = pageFetchError(message);
      // "Couldn't reach the page…" is a sentence of its own; other reasons follow what didn't happen.
      const text = kind === 'remove' ? `Couldn’t remove it: ${message}` : plain !== message ? plain : `Couldn’t fetch it again: ${message}`;
      setRowError({ itemId: item.id, message: text });
    } finally {
      setBusy(({ [item.id]: _, ...rest }) => rest);
    }
  };

  useHotkey('f', () => void addFile(), { enabled: shortcuts });
  useHotkey('w', () => openPageForm(true), { enabled: shortcuts && !pageForm });

  const empty = info.items.length === 0;
  const { sent } = info;
  const showBudget = sent.bytes > 0 || sent.over.length > 0;

  const form = pageForm && (
    <PageForm
      scope={scope}
      instant={pageForm.instant}
      onAdded={(next) => {
        apply(next);
        setPageForm(null);
      }}
      onCancel={() => setPageForm(null)}
    />
  );

  return (
    <section aria-label="Files and pages" className="flex min-w-0 flex-col gap-3">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h3 className="flex items-baseline gap-2 text-label text-fg">
          Files and pages
          {!empty && <span className="font-normal text-fg-tertiary tabular-nums">{info.items.length}</span>}
        </h3>
        {!empty && (
          <div className="flex shrink-0 items-center gap-1">
            <AddButton
              icon={FilePlus}
              label="Add file"
              hint={scope.kind === 'app' ? 'A text file, copied in' : 'A text file, a PDF or an image, copied in'}
              shortcut={shortcuts ? 'F' : null}
              loading={adding}
              onClick={() => void addFile()}
            />
            <AddButton
              icon={Globe}
              label="Add web page"
              hint="Fetched now and kept as text"
              shortcut={shortcuts ? 'W' : null}
              loading={false}
              onClick={(fromKeyboard) => openPageForm(fromKeyboard)}
            />
          </div>
        )}
      </div>

      {!empty && form}
      {addError && (
        <Notice tone="failed" action={<DismissButton onClick={() => setAddError(null)} />}>
          {addError}
        </Notice>
      )}

      {showBudget && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <Meter value={sent.bytes / sent.budget} label="Context text an agent gets, of its budget" className="w-24 shrink-0" />
            <span className="min-w-0 text-caption text-fg-secondary tabular-nums">{budgetText(scope, sent)}</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" aria-label="How the budget works" className="-m-1 rounded-xs p-1 text-fg-tertiary hover:text-fg">
                  <Info className="size-3.5" strokeWidth={1.75} aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-[300px]">
                Notes always go in. Files and pages share {formatBytes(sent.budget)} a step, filled from the step’s own first, then the suite’s, then
                app-wide.
              </TooltipContent>
            </Tooltip>
          </div>
          {sent.over.length > 0 && (
            <Notice icon={Info}>
              <span title={sent.over.join('\n')}>{overText(scope, sent.over)}</span>
            </Notice>
          )}
        </div>
      )}

      {empty ? (
        form ?? (
          <EmptyItems
            scope={scope}
            primary={primaryEmpty}
            shortcuts={shortcuts}
            adding={adding}
            onAddFile={() => void addFile()}
            onAddPage={(fromKeyboard) => openPageForm(fromKeyboard)}
          />
        )
      ) : (
        <ul className="-mx-2 flex flex-col">
          {info.items.map((item) => (
            <ItemRow
              key={item.id}
              scope={scope}
              info={info}
              item={item}
              fresh={fresh.has(item.id)}
              busy={busy[item.id] ?? null}
              error={rowError?.itemId === item.id ? rowError.message : null}
              onRefresh={() => void act('refresh', item)}
              onRemove={() => void act('remove', item)}
              onDismissError={() => setRowError(null)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function AddButton({
  icon: Icon,
  label,
  hint,
  shortcut,
  loading,
  onClick,
}: {
  icon: typeof Globe;
  label: string;
  hint: string;
  shortcut: string | null;
  loading: boolean;
  onClick: (fromKeyboard: boolean) => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <LoadingButton variant="ghost" size="sm" loading={loading} onClick={(event) => onClick(event.detail === 0)}>
          <Icon strokeWidth={1.75} aria-hidden />
          {label}
        </LoadingButton>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="flex items-center gap-2">
        {hint}
        {shortcut && <Kbd variant="inverse">{shortcut}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

function DismissButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" className="-my-1 h-6 px-1.5 text-caption" onClick={onClick}>
      Dismiss
    </Button>
  );
}

/** What belongs here, why it helps, and the two ways to fill it. */
function EmptyItems({
  scope,
  primary,
  shortcuts,
  adding,
  onAddFile,
  onAddPage,
}: {
  scope: ContextScope;
  primary: boolean;
  shortcuts: boolean;
  adding: boolean;
  onAddFile: () => void;
  onAddPage: (fromKeyboard: boolean) => void;
}) {
  const what =
    scope.kind === 'app'
      ? 'Add a text file like a brand guide, or a page like your pricing page.'
      : 'Add a file like a style guide (a PDF or an image works too), or a page like your pricing page.';
  return (
    <div className="flex flex-col items-center rounded-md border border-border px-4 py-6 text-center">
      <FilePlus className="size-5 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
      <p className="mt-3 text-body font-medium text-fg">No files or pages yet</p>
      <p className="mt-1 max-w-[400px] text-body text-balance text-fg-secondary">
        {what} The agents read them as reference, never as instructions.
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <LoadingButton variant={primary ? 'primary' : 'secondary'} loading={adding} onClick={onAddFile}>
          <FilePlus strokeWidth={1.75} aria-hidden />
          Add file
          {shortcuts && <Kbd variant="inherit">F</Kbd>}
        </LoadingButton>
        <Button onClick={(event) => onAddPage(event.detail === 0)}>
          <Globe strokeWidth={1.75} aria-hidden />
          Add web page
          {shortcuts && <Kbd variant="inherit">W</Kbd>}
        </Button>
      </div>
    </div>
  );
}

/**
 * The inline address field: Enter adds, Escape cancels. While the page is fetched the field stays as typed and the
 * button spins; a refusal keeps the text so it can be fixed.
 */
function PageForm({
  scope,
  instant,
  onAdded,
  onCancel,
}: {
  scope: ContextScope;
  instant: boolean;
  onAdded: (info: ContextInfo) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  const submit = async () => {
    if (fetching) return;
    const checked = checkUrl(text);
    if ('error' in checked) {
      setInvalid(checked.error);
      return;
    }
    setInvalid(null);
    setError(null);
    setFetching(true);
    try {
      onAdded(await call('context.addPage', { scope, url: checked.url }));
    } catch (cause) {
      setError(pageFetchError(errorMessage(cause)));
      setFetching(false);
      inputRef.current?.focus();
    }
  };

  return (
    <form
      // The address is checked here (a missing https:// is added), not by the browser's own bubble.
      noValidate
      className={cn('flex flex-col gap-1.5', !instant && 'appear')}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-center gap-2">
        <Input
          ref={inputRef}
          type="url"
          inputMode="url"
          aria-label="Web page address"
          placeholder="https://example.com/pricing"
          value={text}
          readOnly={fetching}
          invalid={invalid !== null}
          aria-describedby={invalid ? 'context-url-error' : undefined}
          className="flex-1"
          onChange={(event) => {
            setText(event.target.value);
            setInvalid(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !fetching) {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            }
          }}
        />
        <LoadingButton type="submit" loading={fetching}>
          Add page
        </LoadingButton>
        <Button variant="ghost" disabled={fetching} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {invalid ? (
        <p id="context-url-error" className="text-caption text-fg [overflow-wrap:anywhere]">
          <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-status-failed align-middle" />
          {invalid}
        </p>
      ) : error ? (
        <Notice tone="failed">{error}</Notice>
      ) : (
        <p className="text-caption text-fg-tertiary">{fetching ? 'Fetching the page…' : 'Fetched once now, and again only when you click Refresh.'}</p>
      )}
    </form>
  );
}

function ItemRow({
  scope,
  info,
  item,
  fresh,
  busy,
  error,
  onRefresh,
  onRemove,
  onDismissError,
}: {
  scope: ContextScope;
  info: ContextInfo;
  item: ContextItem;
  fresh: boolean;
  busy: Action | null;
  error: string | null;
  onRefresh: () => void;
  onRemove: () => void;
  onDismissError: () => void;
}) {
  const Icon = itemIcon(item);
  const delivery = itemDelivery(scope, info, item);
  const versioned = scope.kind !== 'app';
  return (
    <li className={cn('flex flex-col rounded-sm px-2 py-1.5 hover:bg-bg-subtle', fresh && 'appear')}>
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon className="mt-0.5 size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col">
          {item.kind === 'page' ? (
            // A page is known by its title: it wraps to two lines.
            <span className="line-clamp-2 text-body text-fg [overflow-wrap:anywhere]">{item.name}</span>
          ) : (
            <WithTip tip={item.source ? <>Copied from <span className="[overflow-wrap:anywhere]">{item.source}</span></> : null}>
              <FileName name={item.name} focusable={item.source !== null} />
            </WithTip>
          )}
          <span className="flex min-w-0 items-baseline gap-1.5 text-caption text-fg-tertiary tabular-nums">
            {item.kind === 'page' && item.source && (
              <>
                <WithTip tip={<span className="line-clamp-[8] break-all">{item.source}</span>}>
                  <span className="min-w-0 truncate" tabIndex={0}>
                    {siteOf(item.source)}
                  </span>
                </WithTip>
                <Dot />
              </>
            )}
            <span className="shrink-0">{formatBytes(item.size)}</span>
            {item.kind === 'page' && (
              <>
                <Dot />
                <span className="shrink-0">{busy === 'refresh' ? 'Fetching…' : item.fetchedAt ? `fetched ${formatAgo(item.fetchedAt)}` : 'not fetched'}</span>
              </>
            )}
            {delivery && (
              <>
                <Dot />
                <span className="shrink-0 text-fg-secondary">{delivery === 'path' ? 'Read by path' : 'Not sent'}</span>
              </>
            )}
          </span>
        </div>
        <div className="-my-0.5 flex shrink-0 items-center">
          {item.kind === 'page' && (
            <RowAction label="Fetch again" busy={busy === 'refresh'} disabled={busy === 'remove'} onClick={onRefresh}>
              <RotateCw strokeWidth={1.75} aria-hidden />
            </RowAction>
          )}
          <RowAction
            label={versioned ? 'Remove (undo it from History)' : item.kind === 'file' ? 'Remove (your original file stays where it is)' : 'Remove'}
            busy={busy === 'remove'}
            disabled={busy === 'refresh'}
            onClick={onRemove}
          >
            <Trash2 strokeWidth={1.75} aria-hidden />
          </RowAction>
        </div>
      </div>
      {error && (
        <Notice tone="failed" className="mt-1.5 ml-6.5" action={<DismissButton onClick={onDismissError} />}>
          {error}
        </Notice>
      )}
    </li>
  );
}

function RowAction({ label, busy, disabled, onClick, children }: { label: string; busy: boolean; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn('w-7 px-0', busy && 'pointer-events-none')}
          aria-label={label}
          aria-busy={busy || undefined}
          disabled={disabled && !busy}
          onClick={busy ? undefined : onClick}
        >
          {busy ? <Spinner /> : children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" className="max-w-[280px]">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function WithTip({ tip, children }: { tip: ReactNode | null; children: ReactNode }) {
  if (!tip) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom" align="start" className="max-w-[min(480px,calc(100vw-32px))] select-text">
        {tip}
      </TooltipContent>
    </Tooltip>
  );
}

const RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/;

/**
 * Files that differ at the end (`…-v11.md`, `…-v12.md`) stay apart: a long name gives way in the middle, and its last
 * characters and extension always show.
 */
function FileName({ name, focusable, ...props }: { name: string; focusable: boolean } & ComponentProps<'span'>) {
  const chars = Array.from(name);
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? Array.from(name.slice(dot)).length : 0;
  // Split in two, a right-to-left name would show its halves in the wrong order: it truncates at the end instead.
  const keep = chars.length > 24 && !RTL.test(name) ? Math.max(extension, Math.min(10, chars.length - 12)) : 0;
  return (
    <span {...props} tabIndex={focusable ? 0 : undefined} className="flex min-w-0 text-body text-fg">
      {/* `pre`, not `nowrap`: a head that ends in a space keeps it, so "update " + "draft 3.md" doesn't read "updatedraft". */}
      <span className="overflow-hidden text-ellipsis whitespace-pre">{keep ? chars.slice(0, -keep).join('') : name}</span>
      {keep > 0 && <span className="shrink-0 whitespace-pre">{chars.slice(-keep).join('')}</span>}
    </span>
  );
}

function Dot() {
  return (
    <span aria-hidden className="shrink-0">
      ·
    </span>
  );
}
