import { KeyName, type InputField, type InputValues, type PipelineSetup } from '@dashagent/types';
import type { ErrorSchema, RJSFSchema, RJSFValidationError, UiSchema, ValidationData, ValidatorType } from '@rjsf/utils';
import { createErrorHandler, unwrapErrorHandler, validationDataMerge } from '@rjsf/utils';
import { plural } from '@dashagent/ui';

/**
 * The setup form as JSON Schema, and a validator for it. RJSF's own validator (ajv) compiles schemas with
 * `new Function`, which the renderer's CSP (`script-src 'self'`) refuses, so this checks the five field types by hand:
 * required, numbers, and choices.
 */

export type SetupData = Record<string, string | number | boolean | undefined>;

/** Builds the form's schema and UI schema from the pipeline's setup fields, in their order. */
export function setupSchema(fields: InputField[]): { schema: RJSFSchema; uiSchema: UiSchema } {
  const properties: Record<string, RJSFSchema> = {};
  const uiSchema: UiSchema = { 'ui:order': fields.map((field) => field.id), 'ui:submitButtonOptions': { norender: true } };
  for (const field of fields) {
    const described = { title: field.title, ...(field.description ? { description: field.description } : {}) };
    switch (field.type) {
      case 'text':
        properties[field.id] = { type: 'string', ...described };
        uiSchema[field.id] = { 'ui:widget': 'text' };
        break;
      case 'longText':
        properties[field.id] = { type: 'string', ...described };
        uiSchema[field.id] = { 'ui:widget': 'textarea' };
        break;
      case 'number':
        properties[field.id] = { type: 'number', ...described };
        uiSchema[field.id] = { 'ui:widget': 'text' };
        break;
      case 'toggle':
        properties[field.id] = { type: 'boolean', ...described };
        uiSchema[field.id] = { 'ui:widget': 'checkbox' };
        break;
      case 'choice':
        properties[field.id] = { type: 'string', enum: field.options, ...described };
        uiSchema[field.id] = { 'ui:widget': 'select' };
        break;
    }
  }
  return { schema: { type: 'object', required: fields.filter((field) => field.required).map((field) => field.id), properties }, uiSchema };
}

/** The form's starting data: saved values, else each field's default. */
export function initialData(fields: InputField[], values: InputValues): SetupData {
  const data: SetupData = {};
  for (const field of fields) {
    const value = values[field.id] ?? field.default ?? undefined;
    data[field.id] = field.type === 'toggle' ? value === true : value;
  }
  return data;
}

/** What `pipelines.setSetup` gets: filled values only, numbers as numbers. */
export function toValues(fields: InputField[], data: SetupData): InputValues {
  const values: InputValues = {};
  for (const field of fields) {
    const value = data[field.id];
    if (value === undefined || value === '') continue;
    values[field.id] = field.type === 'number' && typeof value === 'string' ? Number(value) : value;
  }
  return values;
}

const empty = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

function errorsOf(schema: RJSFSchema, formData: unknown): RJSFValidationError[] {
  if (schema.type !== 'object' || !schema.properties) return [];
  const data = (formData && typeof formData === 'object' ? formData : {}) as Record<string, unknown>;
  const required = new Set(schema.required ?? []);
  const errors: RJSFValidationError[] = [];
  const add = (id: string, name: string, message: string) => {
    const title = (schema.properties?.[id] as RJSFSchema | undefined)?.title ?? id;
    errors.push({ name, property: `.${id}`, message, stack: `${title}: ${message}`, schemaPath: `#/properties/${id}/${name}`, title });
  };
  for (const [id, property] of Object.entries(schema.properties)) {
    if (typeof property !== 'object') continue;
    const value = data[id];
    if (empty(value)) {
      if (required.has(id)) add(id, 'required', property.enum ? 'Required. Choose one.' : 'Required. Fill this in.');
      continue;
    }
    if (property.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) add(id, 'type', 'Enter a number, such as 300.');
    else if (property.enum && !property.enum.includes(value as never)) add(id, 'enum', 'Choose one of the options.');
    else if (property.type === 'string' && typeof value !== 'string') add(id, 'type', 'Enter text.');
    else if (property.type === 'boolean' && typeof value !== 'boolean') add(id, 'type', 'Turn it on or off.');
  }
  return errors;
}

function toErrorSchema(errors: RJSFValidationError[]): ErrorSchema {
  const schema: Record<string, { __errors: string[] }> = {};
  for (const error of errors) {
    const id = error.property?.replace(/^\./, '') ?? '';
    (schema[id] ??= { __errors: [] }).__errors.push(error.message ?? 'Check this field.');
  }
  return schema as ErrorSchema;
}

/** RJSF's validator interface, for the flat object schemas `setupSchema` builds. */
export const setupValidator: ValidatorType = {
  validateFormData(formData, schema, customValidate, transformErrors, uiSchema): ValidationData<unknown> {
    let errors = errorsOf(schema, formData);
    if (transformErrors) errors = transformErrors(errors, uiSchema);
    const result = { errors, errorSchema: toErrorSchema(errors) };
    if (!customValidate) return result;
    const custom = unwrapErrorHandler(customValidate(formData, createErrorHandler(formData), uiSchema, result.errorSchema));
    return validationDataMerge(result, custom);
  },
  isValid: (schema, formData) => errorsOf(schema, formData).length === 0,
  rawValidation: <Result>(schema: RJSFSchema, formData?: unknown) => ({ errors: errorsOf(schema, formData) as Result[] }),
};

/** A keychain name for a declared key: the same name when it's valid, else a cleaned-up one. */
export function keyNameFor(declared: string): string {
  if (KeyName.safeParse(declared).success) return declared;
  const cleaned = declared
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const named = /^[A-Z]/.test(cleaned) ? cleaned : `KEY_${cleaned}`;
  return named.slice(0, 64);
}

/** A keychain name that isn't taken, so pasting a new key never replaces one other things use. */
export function freeKeyName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const name = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    if (!taken.has(name)) return name;
  }
}

/** What's still missing, in a few words: "Add OPENAI_API_KEY and fill in Brand name." */
export function describeMissing(setup: PipelineSetup): string {
  const keys = setup.keys.filter((key) => key.required && !key.stored);
  const fields = setup.fields.filter((field) => field.required && empty(setup.values[field.id]));
  const keyPart = keys.length === 0 ? null : keys.length === 1 ? `add ${keys[0]!.name}` : `add ${plural(keys.length, 'key', 'keys')}`;
  const fieldPart = fields.length === 0 ? null : fields.length === 1 ? `fill in ${fields[0]!.title}` : `fill in ${plural(fields.length, 'detail', 'details')}`;
  const parts = [keyPart, fieldPart].filter(Boolean).join(' and ');
  return parts ? `${parts.charAt(0).toUpperCase()}${parts.slice(1)}.` : 'Setup is complete.';
}
