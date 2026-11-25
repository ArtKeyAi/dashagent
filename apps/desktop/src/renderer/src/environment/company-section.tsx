import type { CompanyBasics } from '@dashagent/types';
import { Check, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Skeleton } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Notice } from '@/components/ui/notice';
import { LoadingButton } from '@/components/ui/spinner';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { formatCount } from '@/lib/intl';
import { useHotkey } from '@/lib/use-hotkey';
import { SectionHeader } from './section-header';

const DESCRIPTION_MAX = 4000;
const mod = platform === 'darwin' ? '⌘' : 'Ctrl';

type FieldName = keyof CompanyBasics;

/** Company basics every pipeline can read: name, website, what it does, country, currency and main language. */
export function CompanySection() {
  const [saved, setSaved] = useState<CompanyBasics | null>(null);
  const [draft, setDraft] = useState<CompanyBasics | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const load = useCallback(() => {
    setLoadError(null);
    call('company.get', {}).then(
      (basics) => {
        setSaved(basics);
        setDraft(basics);
      },
      (cause: unknown) => setLoadError(errorMessage(cause)),
    );
  }, []);
  useEffect(load, [load]);

  const dirty = saved !== null && draft !== null && (Object.keys(saved) as FieldName[]).some((key) => saved[key] !== draft[key]);

  const save = async () => {
    if (!draft || !dirty || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await call('company.set', {
        ...draft,
        name: draft.name.trim(),
        website: draft.website.trim(),
        country: draft.country.trim(),
        currency: draft.currency.trim(),
        language: draft.language.trim(),
      });
      setSaved(result);
      setDraft(result);
      setJustSaved(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };
  useHotkey('s', () => void save(), { mod: true, enabled: dirty });

  const set = (key: FieldName) => (value: string) => {
    setJustSaved(false);
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  };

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
        Basics your pipelines can use, so agents write and decide in your company's context.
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
        <form noValidate
          className="mt-6 flex max-w-[640px] flex-col gap-5"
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

          {error && <Notice tone="failed">Couldn't save: {error}</Notice>}
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
            <LoadingButton type="submit" variant="primary" loading={saving} disabled={!dirty}>
              Save
              <Kbd variant="inherit" className="ml-1">
                {mod} S
              </Kbd>
            </LoadingButton>
            {dirty && (
              <Button variant="ghost" onClick={() => saved && setDraft(saved)} disabled={saving}>
                Discard changes
              </Button>
            )}
            <p role="status" className="text-caption text-fg-tertiary">
              {justSaved && !dirty && (
                <span className="appear inline-flex items-center gap-1.5">
                  <Check className="size-3.5" strokeWidth={1.75} aria-hidden />
                  Saved
                </span>
              )}
            </p>
          </div>
        </form>
      )}
    </section>
  );
}
