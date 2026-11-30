import type { CompanyBasics } from '@dashagent/types';
import { Check, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, cn, EmptyState, Field, formatCount, Input, Notice, Skeleton, Textarea } from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { SectionHeader } from './section-header';

const DESCRIPTION_MAX = 4000;
const saveKeys = platform === 'darwin' ? '⌘S' : 'Ctrl+S';

type FieldName = keyof CompanyBasics;
type Status = 'idle' | 'saving' | 'saved';

/** What a save sends: the one-line fields without stray spaces. */
const cleaned = (basics: CompanyBasics): CompanyBasics => ({
  ...basics,
  name: basics.name.trim(),
  website: basics.website.trim(),
  country: basics.country.trim(),
  currency: basics.currency.trim(),
  language: basics.language.trim(),
});
const same = (a: CompanyBasics, b: CompanyBasics) => (Object.keys(a) as FieldName[]).every((key) => a[key] === b[key]);

/**
 * Company basics every suite can read: name, website, what it does, country, currency and main language. Like a
 * scope's notes in Context, they save on their own: when a field loses focus, on Enter or with Ctrl+S (⌘S), and only
 * when something changed, with a quiet "Saved". Leaving with a change unsaved (a tab or page switch unmounts without a
 * blur) saves it on the way out, so nothing typed is lost. A save never rewrites the fields, so typing on in another
 * field while one saves is never undone.
 */
export function CompanySection() {
  const [draft, setDraft] = useState<CompanyBasics | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  // What the app holds; a draft that cleans up to something else is unsaved.
  const saved = useRef<CompanyBasics | null>(null);
  const latest = useRef(draft);
  latest.current = draft;
  const saving = useRef(false);
  const mounted = useRef(true);
  const form = useRef<HTMLFormElement>(null);

  const load = useCallback(() => {
    setLoadError(null);
    call('company.get', {}).then(
      (basics) => {
        saved.current = basics;
        setDraft(basics);
      },
      (cause: unknown) => setLoadError(errorMessage(cause)),
    );
  }, []);
  useEffect(load, [load]);

  const save = useCallback(async (): Promise<void> => {
    const current = latest.current;
    if (!current || !saved.current || saving.current) return;
    const next = cleaned(current);
    if (same(next, saved.current)) return;
    saving.current = true;
    if (mounted.current) {
      setStatus('saving');
      setError(null);
    }
    try {
      saved.current = await call('company.set', next);
      if (mounted.current) setStatus('saved');
    } catch (cause) {
      if (mounted.current) {
        setError(errorMessage(cause));
        setStatus('idle');
      }
      return;
    } finally {
      saving.current = false;
    }
    // Typed more while that save was on its way, then left the form or the page: save that too.
    const after = latest.current;
    const away = !mounted.current || !form.current?.contains(document.activeElement);
    if (after && away && !same(cleaned(after), saved.current)) void save();
  }, []);

  // Leaving with unsaved changes (a tab, a page, Ctrl+1–5) saves them.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void save();
    };
  }, [save]);

  // "Saved" fades after a moment.
  useEffect(() => {
    if (status !== 'saved') return;
    const timer = window.setTimeout(() => setStatus('idle'), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  useHotkey('s', () => void save(), { mod: true, enabled: draft !== null });

  const set = (key: FieldName) => (value: string) => setDraft((current) => (current ? { ...current, [key]: value } : current));

  if (loadError) {
    return (
      <EmptyState icon={TriangleAlert} title="Couldn't load company basics" action={<Button onClick={load}>Try again</Button>}>
        {loadError}
      </EmptyState>
    );
  }

  return (
    <section aria-labelledby="company-title">
      <SectionHeader title="Company">
        Basics your suites can use, so agents write and decide in your company's context.
      </SectionHeader>
      <span id="company-title" className="sr-only">
        Company
      </span>

      {draft === null ? (
        <div aria-busy aria-label="Loading company basics" className="mt-6 flex max-w-[640px] flex-col gap-5">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex flex-col gap-2">
              <Skeleton className="h-3 w-24" />
              <Skeleton className={row === 2 ? 'h-24' : 'h-8'} />
            </div>
          ))}
        </div>
      ) : (
        <form
          ref={form}
          noValidate
          className="mt-6 flex max-w-[640px] flex-col gap-5"
          onBlur={() => void save()}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Field id="company-name" label="Name">
            <Input id="company-name" value={draft.name} maxLength={200} placeholder="Northwind Studio" onChange={(e) => set('name')(e.target.value)} />
          </Field>
          <Field id="company-website" label="Website">
            <Input
              id="company-website"
              type="url"
              value={draft.website}
              maxLength={500}
              placeholder="https://example.com"
              onChange={(e) => set('website')(e.target.value)}
            />
          </Field>
          <Field
            id="company-description"
            label="What the company does"
            aside={
              draft.description.length > DESCRIPTION_MAX * 0.9
                ? `${formatCount(DESCRIPTION_MAX - draft.description.length)} characters left`
                : undefined
            }
            hint="A few sentences: what you make or offer, and for whom."
          >
            <Textarea
              id="company-description"
              rows={5}
              value={draft.description}
              maxLength={DESCRIPTION_MAX}
              className="max-h-80"
              onChange={(e) => set('description')(e.target.value)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="company-country" label="Country">
              <Input id="company-country" value={draft.country} maxLength={100} placeholder="Germany" onChange={(e) => set('country')(e.target.value)} />
            </Field>
            <Field id="company-currency" label="Currency">
              <Input
                id="company-currency"
                value={draft.currency}
                maxLength={10}
                placeholder="EUR"
                onChange={(e) => set('currency')(e.target.value.toUpperCase())}
              />
            </Field>
            <Field id="company-language" label="Main language">
              <Input id="company-language" value={draft.language} maxLength={100} placeholder="German" onChange={(e) => set('language')(e.target.value)} />
            </Field>
          </div>

          {error && (
            <Notice
              tone="failed"
              action={
                <Button size="sm" onClick={() => void save()}>
                  Try again
                </Button>
              }
            >
              Couldn't save: {error}
            </Notice>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-4">
            <p className="text-caption text-fg-tertiary">Saves when you click away, or with {saveKeys}.</p>
            {/* The status stays mounted so it can fade out; its words hold until the fade ends. */}
            <p
              role="status"
              className={cn(
                'inline-flex items-center gap-1.5 text-caption text-fg-secondary transition-opacity duration-180 ease-out motion-reduce:duration-120',
                status === 'idle' ? 'opacity-0' : 'opacity-100',
              )}
            >
              <StatusText status={status} />
            </p>
          </div>
        </form>
      )}
    </section>
  );
}

/** Keeps the last words while fading out, so "Saved" doesn't blank before it's gone. */
function StatusText({ status }: { status: Status }) {
  const last = useRef<Exclude<Status, 'idle'>>('saved');
  if (status !== 'idle') last.current = status;
  return last.current === 'saving' ? (
    <>Saving…</>
  ) : (
    <>
      <Check className="size-3.5" strokeWidth={1.75} aria-hidden />
      Saved
    </>
  );
}
