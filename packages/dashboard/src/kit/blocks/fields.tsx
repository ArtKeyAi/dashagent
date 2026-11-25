import type { InputField, InputValues } from '@dashagent/types';
import { Field, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Textarea, useInstant } from '@dashagent/ui';
import { useId } from 'react';

/** A form's values while you edit them: numbers stay text until saved. */
export type Draft = Record<string, string | boolean>;

/** The form's starting values: saved values where there are some, else each field's default. */
export function draftOf(fields: InputField[], values: InputValues = {}): Draft {
  return Object.fromEntries(
    fields.map((field) => {
      const value = values[field.id] ?? field.default;
      if (field.type === 'toggle') return [field.id, value === true];
      return [field.id, value === null || value === undefined || typeof value === 'boolean' ? '' : String(value)];
    }),
  );
}

/** The field rules, checked before Run or Save so you see what to fix. The app checks again. */
export function validate(fields: InputField[], draft: Draft): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const value = draft[field.id];
    if (field.type === 'toggle' || typeof value !== 'string') continue;
    if (value.trim() === '') {
      if (field.required) errors[field.id] = field.type === 'choice' ? 'Required. Choose one.' : 'Required. Fill this in.';
      continue;
    }
    if (field.type === 'number' && !Number.isFinite(Number(value))) errors[field.id] = 'Enter a number, such as 300.';
    if (field.type === 'choice' && !field.options.includes(value)) errors[field.id] = 'Choose one of the options.';
  }
  return errors;
}

/** The values to send. Optional fields left empty are left out. */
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

/** One control per field type, with each field's hint or problem under it. */
export function FieldsForm({
  fields,
  draft,
  errors,
  disabled,
  onChange,
}: {
  fields: InputField[];
  draft: Draft;
  errors: Record<string, string>;
  disabled?: boolean;
  onChange: (id: string, value: string | boolean) => void;
}) {
  const formId = useId();
  return (
    <div className="flex flex-col gap-4">
      {fields.map((field) => (
        <FieldControl
          key={field.id}
          id={`${formId}-${field.id}`}
          field={field}
          value={draft[field.id]}
          error={errors[field.id] ?? null}
          disabled={disabled}
          onChange={(value) => onChange(field.id, value)}
        />
      ))}
    </div>
  );
}

function FieldControl({
  id,
  field,
  value,
  error,
  disabled,
  onChange,
}: {
  id: string;
  field: InputField;
  value: string | boolean | undefined;
  error: string | null;
  disabled?: boolean;
  onChange: (value: string | boolean) => void;
}) {
  const instant = useInstant();
  const described = error || field.description ? `${id}-caption` : undefined;

  if (field.type === 'toggle') {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-start justify-between gap-4">
          <Label htmlFor={id} className="min-w-0 pt-px [overflow-wrap:anywhere]">
            {field.title}
          </Label>
          <Switch id={id} className="mt-px" checked={value === true} disabled={disabled} aria-describedby={described} onCheckedChange={onChange} />
        </div>
        {field.description && (
          <p id={`${id}-caption`} className="text-caption text-fg-tertiary [overflow-wrap:anywhere]">
            {field.description}
          </p>
        )}
      </div>
    );
  }

  const text = typeof value === 'string' ? value : '';
  return (
    <Field
      id={id}
      label={<span className="[overflow-wrap:anywhere]">{field.title}</span>}
      aside={field.required ? undefined : 'Optional'}
      hint={field.description}
      error={error}
    >
      {field.type === 'longText' ? (
        <Textarea
          id={id}
          value={text}
          rows={3}
          disabled={disabled}
          invalid={Boolean(error)}
          aria-describedby={described}
          aria-required={field.required || undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : field.type === 'choice' ? (
        <Select value={text} disabled={disabled} onValueChange={onChange}>
          <SelectTrigger id={id} invalid={Boolean(error)} aria-describedby={described} {...instant.trigger}>
            <SelectValue placeholder="Choose one" />
          </SelectTrigger>
          <SelectContent instant={instant.instant} {...instant.content}>
            {field.options.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Input
          id={id}
          value={text}
          disabled={disabled}
          invalid={Boolean(error)}
          inputMode={field.type === 'number' ? 'decimal' : undefined}
          className={field.type === 'number' ? 'tabular-nums' : undefined}
          aria-describedby={described}
          aria-required={field.required || undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}
