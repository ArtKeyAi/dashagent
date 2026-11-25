import type { InputField } from '@dashagent/types';
import { useId } from 'react';
import { Field, Label } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useInstant } from '@/lib/use-instant';
import type { Draft } from './inputs';

/** The run's inputs, one control per field type, with the field rules' messages under each. */
export function InputsForm({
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
        <InputControl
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

function InputControl({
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
          <Switch
            id={id}
            className="mt-px"
            checked={value === true}
            disabled={disabled}
            aria-describedby={described}
            onCheckedChange={(checked) => onChange(checked)}
          />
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
