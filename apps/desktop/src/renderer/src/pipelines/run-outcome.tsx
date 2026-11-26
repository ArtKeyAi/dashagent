import type { InputField, OutcomeValues, RunInfo } from '@dashagent/types';
import { Pencil } from 'lucide-react';
import { useId, useState } from 'react';
import { Button, LoadingButton, Notice } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { recordValue } from './describe';
import { InputsForm } from './inputs-form';
import { validate, type Draft } from './inputs';

/**
 * How a run turned out (M6, the pipeline's `outcomes:` fields), recorded by you beside Feedback: a reply, a signature.
 * The values show as a short grid once set; the form opens from Record outcome or Edit. Saved with `runs.outcome`, where
 * a cleared field is sent as null. Nothing shows when the pipeline declares no outcomes.
 */
export function RunOutcome({ run, fields, onRun }: { run: RunInfo; fields: InputField[]; onRun: (run: RunInfo) => void }) {
  const titleId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>({});
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (fields.length === 0) return null;

  const outcome = run.outcome ?? {};
  const recorded = fields.filter((field) => outcome[field.id] !== undefined && outcome[field.id] !== null);
  // Every field is optional here: an outcome is often only partly known.
  const optional = fields.map((field) => ({ ...field, required: false }));
  const errors = validate(optional, draft);

  const open = () => {
    setDraft(
      Object.fromEntries(
        fields.map((field) => {
          const value = outcome[field.id];
          if (field.type === 'toggle') return [field.id, value === true];
          return [field.id, value === null || value === undefined ? '' : String(value)];
        }),
      ),
    );
    setShowErrors(false);
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      return;
    }
    const values: OutcomeValues = {};
    for (const field of fields) {
      const value = draft[field.id];
      const before = outcome[field.id];
      if (typeof value === 'boolean') {
        // A toggle left off on an outcome that was never set stays unset.
        if (value || before !== undefined) values[field.id] = value;
      } else if (value === undefined || value.trim() === '') {
        if (before !== undefined && before !== null) values[field.id] = null;
      } else {
        values[field.id] = field.type === 'number' ? Number(value) : value.trim();
      }
    }
    setSaving(true);
    setError(null);
    try {
      onRun(await call('runs.outcome', { runId: run.id, values }));
      setEditing(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby={titleId} className="appear">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h3 id={titleId} className="text-label text-fg">
          Outcome
        </h3>
        {!editing && recorded.length > 0 && (
          <Button variant="ghost" size="sm" className="-mr-2" onClick={open}>
            <Pencil strokeWidth={1.75} aria-hidden />
            Edit
          </Button>
        )}
      </div>

      {editing ? (
        <div className="mt-2">
          <InputsForm fields={optional} draft={draft} errors={showErrors ? errors : {}} disabled={saving} onChange={(id, value) => setDraft({ ...draft, [id]: value })} />
          {error && (
            <Notice tone="failed" className="mt-3">
              Couldn’t save the outcome: {error}
            </Notice>
          )}
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <LoadingButton size="sm" loading={saving} onClick={() => void save()}>
              Save outcome
            </LoadingButton>
          </div>
        </div>
      ) : recorded.length > 0 ? (
        <dl className="mt-1 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 text-caption">
          {fields.map((field) => {
            const shown = recordValue(outcome[field.id]);
            return (
              <div key={field.id} className="contents">
                <dt className="line-clamp-2 max-w-48 text-fg-tertiary [overflow-wrap:anywhere]" title={field.title}>
                  {field.title}
                </dt>
                <dd className={shown === null ? 'text-fg-tertiary' : 'line-clamp-3 text-fg [overflow-wrap:anywhere]'}>{shown ?? '–'}</dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <div className="mt-0.5 flex items-start justify-between gap-3">
          <p className="text-caption text-fg-tertiary">How did this run turn out? What you record here shows on the dashboard over time.</p>
          <Button size="sm" className="shrink-0" onClick={open}>
            Record outcome
          </Button>
        </div>
      )}
    </section>
  );
}
