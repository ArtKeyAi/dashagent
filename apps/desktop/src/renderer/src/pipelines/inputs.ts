import type { InputField, InputValues } from '@dashagent/types';

/** The run form's values while the user edits them: numbers stay text until the run starts. */
export type Draft = Record<string, string | boolean>;

export function initialDraft(fields: InputField[]): Draft {
  return Object.fromEntries(
    fields.map((field) => {
      if (field.type === 'toggle') return [field.id, field.default === true];
      return [field.id, field.default === null || typeof field.default === 'boolean' ? '' : String(field.default)];
    }),
  );
}

/** The field rules, checked before Run so the user sees what to fix. The orchestrator checks again. */
export function validate(fields: InputField[], draft: Draft): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const value = draft[field.id];
    if (field.type === 'toggle' || typeof value !== 'string') continue;
    const empty = value.trim() === '';
    if (empty) {
      if (field.required) errors[field.id] = field.type === 'choice' ? 'Required. Choose one to run.' : 'Required. Fill this in to run.';
      continue;
    }
    if (field.type === 'number' && !Number.isFinite(Number(value))) {
      errors[field.id] = 'Enter a number, such as 300.';
    }
    if (field.type === 'choice' && !field.options.includes(value)) {
      errors[field.id] = 'Choose one of the options.';
    }
  }
  return errors;
}

/** What `runs.start` gets. Optional fields left empty are left out. */
export function toValues(fields: InputField[], draft: Draft): InputValues {
  const values: InputValues = {};
  for (const field of fields) {
    const value = draft[field.id];
    if (typeof value === 'boolean') values[field.id] = value;
    else if (value === undefined || value.trim() === '') continue;
    else values[field.id] = field.type === 'number' ? Number(value) : value;
  }
  return values;
}

/** "Topic: Tea · Links: On", for the folded form. */
export function summarize(fields: InputField[], draft: Draft): string {
  return fields
    .map((field) => {
      const value = draft[field.id];
      const shown = typeof value === 'boolean' ? (value ? 'On' : 'Off') : value?.trim() ? value.trim().replace(/\s+/g, ' ') : 'not set';
      return `${field.title}: ${shown}`;
    })
    .join(' · ');
}
