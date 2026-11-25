import type { InputField } from '@dashagent/types';
// The form alone: `@rjsf/core`'s index also exports a test registry that imports `@rjsf/validator-ajv8`, which isn't
// installed (and couldn't run under the CSP anyway).
import Form, { type FormProps } from '@rjsf/core/lib/components/Form.js';
import type { FieldTemplateProps, ObjectFieldTemplateProps, RegistryWidgetsType, WidgetProps } from '@rjsf/utils';
import { useMemo, useState, type ReactNode } from 'react';
import { Field, Label } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useInstant } from '@/lib/use-instant';
import { setupSchema, setupValidator, type SetupData } from './setup-schema';

/**
 * The setup form, generated with React JSON Schema Form from the pipeline's setup fields. Every control is one of the
 * app's own (Input, Textarea, Select, Switch) through RJSF's widgets and templates, so it reads like the run form.
 * Errors show once the user tries to save, then follow each edit.
 */
export function SetupForm({
  fields,
  data,
  disabled,
  onChange,
  onSubmit,
  children,
}: {
  fields: InputField[];
  data: SetupData;
  disabled?: boolean;
  onChange: (data: SetupData) => void;
  onSubmit: (data: SetupData) => void;
  /** The form's own buttons. */
  children: ReactNode;
}) {
  const { schema, uiSchema } = useMemo(() => setupSchema(fields), [fields]);
  const [tried, setTried] = useState(false);

  return (
    <Form
      schema={schema}
      uiSchema={uiSchema}
      formData={data}
      validator={setupValidator}
      widgets={widgets}
      templates={templates}
      idPrefix="setup"
      idSeparator="-"
      disabled={disabled}
      noHtml5Validate
      showErrorList={false}
      focusOnFirstError
      liveValidate={tried ? 'onChange' : undefined}
      onChange={(event) => onChange((event.formData ?? {}) as SetupData)}
      onError={() => setTried(true)}
      onSubmit={(event) => {
        setTried(true);
        onSubmit((event.formData ?? {}) as SetupData);
      }}
      className="flex flex-col gap-5"
    >
      {children}
    </Form>
  );
}

const captionId = (id: string) => `${id}-caption`;

function described(props: WidgetProps): string | undefined {
  return props.rawErrors?.length || props.schema.description ? captionId(props.id) : undefined;
}

function TextWidget(props: WidgetProps) {
  const number = props.schema.type === 'number';
  return (
    <Input
      id={props.id}
      name={props.htmlName ?? props.id}
      value={props.value === undefined || props.value === null ? '' : String(props.value)}
      disabled={props.disabled || props.readonly}
      autoFocus={props.autofocus}
      invalid={Boolean(props.rawErrors?.length)}
      inputMode={number ? 'decimal' : undefined}
      className={number ? 'tabular-nums' : undefined}
      aria-describedby={described(props)}
      aria-required={props.required || undefined}
      onChange={(event) => props.onChange(event.target.value === '' ? props.options.emptyValue : event.target.value)}
      onBlur={(event) => props.onBlur(props.id, event.target.value)}
      onFocus={(event) => props.onFocus(props.id, event.target.value)}
    />
  );
}

function TextareaWidget(props: WidgetProps) {
  return (
    <Textarea
      id={props.id}
      name={props.htmlName ?? props.id}
      rows={3}
      value={typeof props.value === 'string' ? props.value : ''}
      disabled={props.disabled || props.readonly}
      invalid={Boolean(props.rawErrors?.length)}
      aria-describedby={described(props)}
      aria-required={props.required || undefined}
      onChange={(event) => props.onChange(event.target.value === '' ? props.options.emptyValue : event.target.value)}
      onBlur={(event) => props.onBlur(props.id, event.target.value)}
      onFocus={(event) => props.onFocus(props.id, event.target.value)}
    />
  );
}

function SelectWidget(props: WidgetProps) {
  const instant = useInstant();
  const options = props.options.enumOptions ?? [];
  return (
    <Select
      value={typeof props.value === 'string' ? props.value : ''}
      disabled={props.disabled || props.readonly}
      onValueChange={(value) => props.onChange(value)}
    >
      <SelectTrigger id={props.id} invalid={Boolean(props.rawErrors?.length)} aria-describedby={described(props)} {...instant.trigger}>
        <SelectValue placeholder="Choose one" />
      </SelectTrigger>
      <SelectContent instant={instant.instant} {...instant.content}>
        {options.map((option) => (
          <SelectItem key={String(option.value)} value={String(option.value)}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function SwitchWidget(props: WidgetProps) {
  return (
    <Switch
      id={props.id}
      className="mt-px"
      checked={props.value === true}
      disabled={props.disabled || props.readonly}
      aria-describedby={described(props)}
      onCheckedChange={(checked) => props.onChange(checked)}
    />
  );
}

const widgets: RegistryWidgetsType = {
  TextWidget,
  TextareaWidget,
  SelectWidget,
  CheckboxWidget: SwitchWidget,
};

/** One field: its label (with "Optional" when it is), the control, and one caption, the error or the description. */
function FieldTemplate(props: FieldTemplateProps) {
  if (props.hidden) return null;
  // The root object only lays out its fields.
  if (props.schema.type === 'object') return props.children;
  const error = props.rawErrors?.[0] ?? null;

  if (props.schema.type === 'boolean') {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-start justify-between gap-4">
          <Label htmlFor={props.id} dir="auto" className="min-w-0 pt-px [overflow-wrap:anywhere]">
            {props.label}
          </Label>
          {props.children}
        </div>
        {props.rawDescription && (
          <p id={captionId(props.id)} dir="auto" className="text-caption text-fg-tertiary [overflow-wrap:anywhere]">
            {props.rawDescription}
          </p>
        )}
      </div>
    );
  }

  return (
    <Field
      id={props.id}
      label={
        <span dir="auto" className="[overflow-wrap:anywhere]">
          {props.label}
        </span>
      }
      aside={props.required ? undefined : 'Optional'}
      hint={props.rawDescription ? <bdi>{props.rawDescription}</bdi> : null}
      error={error}
    >
      {props.children}
    </Field>
  );
}

function ObjectFieldTemplate(props: ObjectFieldTemplateProps) {
  return <div className="flex flex-col gap-4">{props.properties.filter((property) => !property.hidden).map((property) => property.content)}</div>;
}

const none = () => null;

const templates: FormProps['templates'] = {
  FieldTemplate,
  ObjectFieldTemplate,
  ErrorListTemplate: none,
  FieldErrorTemplate: none,
  FieldHelpTemplate: none,
  DescriptionFieldTemplate: none,
  TitleFieldTemplate: none,
  ButtonTemplates: { SubmitButton: none },
};
