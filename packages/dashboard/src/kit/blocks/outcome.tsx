import type { InputField, OutcomeValues, RunId } from '@dashagent/types';
import { Button, LoadingButton, Notice } from '@dashagent/ui';
import { useId, useState, type KeyboardEvent } from 'react';
import { recordOutcome } from '../../react/actions';
import { useOutcomes } from '../../react/hooks';
import { PenIcon } from '../icons';
import { FieldsForm, validate, type Draft } from './fields';
import { formatValue } from './records';
import { errorMessage } from './util';

/**
 * How a run turned out (M6, the pipeline's `outcomes:` fields), recorded by you: a reply, a signature. The values
 * show as a short grid once set; Record outcome or Edit opens the form in place. Every field is optional, since an
 * outcome is often only partly known, and a cleared field is sent as null. Renders nothing when the pipeline declares
 * no outcomes. `Feedback` includes it.
 */
export function Outcome({ runId }: { runId: RunId }) {
  const titleId = useId();
  const outcomes = useOutcomes(runId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>({});
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!outcomes.data || outcomes.data.fields.length === 0) return null;

  const { values } = outcomes.data;
  const fields: InputField[] = outcomes.data.fields.map((field) => ({ ...field, required: false }));
  const recorded = fields.filter((field) => values[field.id] !== undefined && values[field.id] !== null);
  const errors = validate(fields, draft);

  const open = () => {
    setDraft(
      Object.fromEntries(
        fields.map((field) => {
          const value = values[field.id];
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
    const changed: OutcomeValues = {};
    for (const field of fields) {
      const value = draft[field.id];
      const before = values[field.id];
      if (typeof value === 'boolean') {
        // A toggle left off on an outcome never set stays unset.
        if (value || before !== undefined) changed[field.id] = value;
      } else if (value === undefined || value.trim() === '') {
        if (before !== undefined && before !== null) changed[field.id] = null;
      } else {
        changed[field.id] = field.type === 'number' ? Number(value) : value.trim();
      }
    }
    if (Object.keys(changed).length === 0) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await recordOutcome({ runId, values: changed });
      setEditing(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !saving) {
      // Claimed, so the app doesn't also go back (the runtime passes on Escape unless it's prevented).
      event.preventDefault();
      setEditing(false);
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
  };

  return (
    <section aria-labelledby={titleId}>
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h3 id={titleId} className="text-label text-fg">
          Outcome
        </h3>
        {!editing && recorded.length > 0 && (
          <Button variant="ghost" size="sm" className="-mr-2" onClick={open}>
            <PenIcon aria-hidden />
            Edit
          </Button>
        )}
      </div>

      {editing ? (
        <div className="appear mt-2" onKeyDown={onKey}>
          <FieldsForm fields={fields} draft={draft} errors={showErrors ? errors : {}} disabled={saving} onChange={(id, value) => setDraft({ ...draft, [id]: value })} />
          {error && (
            <Notice tone="failed" className="mt-3">
              Couldn't save the outcome: {error}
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
        <dl className="appear mt-1 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 text-caption">
          {fields.map((field) => {
            const value = values[field.id];
            const set = value !== undefined && value !== null;
            return (
              <div key={field.id} className="contents">
                <dt className="line-clamp-2 max-w-48 text-fg-tertiary [overflow-wrap:anywhere]" title={field.title}>
                  {field.title}
                </dt>
                <dd className={set ? 'line-clamp-3 text-fg [overflow-wrap:anywhere]' : 'text-fg-tertiary'}>{set ? formatValue(value, field) : '–'}</dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <div className="mt-0.5 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <p className="min-w-0 flex-1 basis-48 text-caption text-fg-tertiary">How did this run turn out? What you record here shows on the dashboard over time.</p>
          <Button size="sm" className="shrink-0" onClick={open}>
            Record outcome
          </Button>
        </div>
      )}
    </section>
  );
}
