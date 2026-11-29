import type { InputField, InputType } from '@dashagent/types';
import { ChevronRight, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Button, cn, Field, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from '@dashagent/ui';

const types: Array<{ value: InputType; label: string }> = [
  { value: 'text', label: 'Text' },
  { value: 'longText', label: 'Long text' },
  { value: 'number', label: 'Number' },
  { value: 'toggle', label: 'On or off' },
  { value: 'choice', label: 'One of a list' },
];

const typeLabel = (type: InputType) => types.find((t) => t.value === type)?.label ?? type;

/**
 * A workflow's inputs: one row each (title, kind, required), opening in place to edit. New inputs open at once.
 * Problems (a missing id, a repeated one) show on the field and keep the workflow from saving.
 */
export function InputsEditor({ fields, onChange, idPrefix }: { fields: InputField[]; onChange: (fields: InputField[]) => void; idPrefix: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const update = (index: number, change: Partial<InputField>) => onChange(fields.map((field, i) => (i === index ? { ...field, ...change } : field)));

  return (
    <div className="flex flex-col">
      {fields.length > 0 && (
        <ul className="flex flex-col rounded-md border border-border">
          {fields.map((field, index) => {
            const problem = inputProblem(field, fields);
            const expanded = open === index || problem !== null;
            const id = `${idPrefix}-input-${index}`;
            return (
              <li key={index} className="border-b border-border last:border-b-0">
                <div className="flex min-h-10 items-center gap-2 pr-2 pl-2">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setOpen(open === index ? null : index)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-xs py-2 text-left"
                  >
                    <ChevronRight
                      className={cn('size-3.5 shrink-0 text-fg-tertiary transition-transform duration-180 ease-out motion-reduce:transition-none', expanded && 'rotate-90')}
                      strokeWidth={1.75}
                      aria-hidden
                    />
                    <span className="min-w-0 truncate text-body text-fg">{field.title || 'Untitled input'}</span>
                    <span className="shrink-0 font-mono text-caption text-fg-tertiary">{field.id}</span>
                    <span className="ml-auto shrink-0 text-caption text-fg-tertiary">
                      {typeLabel(field.type)}
                      {field.required && ' · Required'}
                    </span>
                  </button>
                  <Button variant="ghost" size="sm" aria-label={`Remove the input ${field.title || field.id}`} className="w-7 px-0" onClick={() => onChange(fields.filter((_, i) => i !== index))}>
                    <X strokeWidth={1.75} aria-hidden />
                  </Button>
                </div>
                {expanded && (
                  <div className="appear grid grid-cols-2 gap-x-4 gap-y-4 border-t border-border px-4 pt-4 pb-4">
                    <Field id={`${id}-title`} label="Title">
                      <Input id={`${id}-title`} value={field.title} onChange={(event) => update(index, { title: event.target.value })} />
                    </Field>
                    <Field id={`${id}-id`} label="Id" hint="How agents and actions read it." error={problem}>
                      <Input id={`${id}-id`} value={field.id} invalid={problem !== null} className="font-mono" onChange={(event) => update(index, { id: event.target.value.trim() })} />
                    </Field>
                    <Field id={`${id}-type`} label="Kind">
                      <Select value={field.type} onValueChange={(type) => update(index, { type: type as InputType, default: null, options: type === 'choice' ? field.options : [] })}>
                        <SelectTrigger id={`${id}-type`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {types.map((type) => (
                            <SelectItem key={type.value} value={type.value}>
                              {type.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field id={`${id}-default`} label="Default" aside="Optional">
                      {field.type === 'toggle' ? (
                        <span className="flex h-8 items-center">
                          <Switch id={`${id}-default`} checked={field.default === true} onCheckedChange={(on) => update(index, { default: on })} />
                        </span>
                      ) : (
                        <Input
                          id={`${id}-default`}
                          inputMode={field.type === 'number' ? 'decimal' : undefined}
                          value={field.default === null ? '' : String(field.default)}
                          onChange={(event) => {
                            const text = event.target.value;
                            update(index, { default: text === '' ? null : field.type === 'number' && !Number.isNaN(Number(text)) ? Number(text) : text });
                          }}
                        />
                      )}
                    </Field>
                    {field.type === 'choice' && (
                      <Field id={`${id}-options`} label="Choices" hint="Separate them with commas." className="col-span-2">
                        <Input
                          id={`${id}-options`}
                          value={field.options.join(', ')}
                          onChange={(event) => update(index, { options: event.target.value.split(',').map((o) => o.trim()).filter(Boolean) })}
                        />
                      </Field>
                    )}
                    <Field id={`${id}-description`} label="Description" aside="Optional" className="col-span-2">
                      <Input id={`${id}-description`} value={field.description ?? ''} onChange={(event) => update(index, { description: event.target.value || null })} />
                    </Field>
                    <label className="col-span-2 flex items-center gap-3 text-body text-fg">
                      <Switch checked={field.required} onCheckedChange={(required) => update(index, { required })} />
                      Required before a run starts
                    </label>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Button
        className={cn('self-start', fields.length > 0 && 'mt-3')}
        onClick={() => {
          const taken = new Set(fields.map((f) => f.id));
          let n = fields.length + 1;
          while (taken.has(`input${n}`)) n++;
          onChange([...fields, { id: `input${n}`, type: 'text', title: '', description: null, required: false, default: null, options: [] }]);
          setOpen(fields.length);
        }}
      >
        <Plus strokeWidth={1.75} aria-hidden />
        Add input
      </Button>
    </div>
  );
}

export function inputProblem(field: InputField, all: InputField[]): string | null {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(field.id)) return 'Start with a letter; then letters, digits and _.';
  if (all.filter((f) => f.id === field.id).length > 1) return 'Another input has this id.';
  return null;
}
