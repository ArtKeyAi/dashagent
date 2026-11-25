import type { InputField, InputValue, InputValues } from '@dashagent/types';

export type InputCheck = { ok: true; values: InputValues } | { ok: false; problems: Array<{ id: string; message: string }> };

/** Checks a run's inputs against the pipeline's fields, fills defaults, and drops unknown ones. */
export function checkInputs(fields: InputField[], given: InputValues): InputCheck {
  const values: InputValues = {};
  const problems: Array<{ id: string; message: string }> = [];

  for (const field of fields) {
    const raw = given[field.id] ?? field.default ?? undefined;
    const value = typeof raw === 'string' && field.type !== 'choice' ? raw.trim() : raw;
    if (value === undefined || value === '') {
      if (field.required) problems.push({ id: field.id, message: `${field.title} is required.` });
      continue;
    }
    const problem = checkValue(field, value);
    if (problem) problems.push({ id: field.id, message: problem });
    else values[field.id] = value;
  }

  return problems.length > 0 ? { ok: false, problems } : { ok: true, values };
}

function checkValue(field: InputField, value: InputValue): string | null {
  switch (field.type) {
    case 'text':
    case 'longText':
      return typeof value === 'string' ? null : `${field.title} must be text.`;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : `${field.title} must be a number.`;
    case 'toggle':
      return typeof value === 'boolean' ? null : `${field.title} must be on or off.`;
    case 'choice':
      return typeof value === 'string' && field.options.includes(value)
        ? null
        : `${field.title} must be one of: ${field.options.join(', ')}.`;
  }
}
