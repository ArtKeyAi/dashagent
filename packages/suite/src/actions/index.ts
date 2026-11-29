import type { InputField, InputValue, InputValues, RecordFields } from '@dashagent/types';
import { parseResultLine } from '../run/progress';

/** M6d actions, the pure parts: argument templates, inputs as a JSON schema, output parsing. */

/** An action's tool: `action_<name>`, with `-` as `_`. */
export const actionToolName = (name: string) => `action_${name.replaceAll('-', '_')}`;

/** `{{inputs.<id>}}` or `{{record.<field>}}`. */
const TEMPLATE = /\{\{\s*(inputs|record)\.([A-Za-z_][A-Za-z0-9_-]*)\s*\}\}/g;
const WHOLE_TEMPLATE = new RegExp(`^${TEMPLATE.source}$`);

type Value = InputValue | null | undefined;

function lookup(kind: string, name: string, inputs: InputValues, record: RecordFields | null): Value {
  return kind === 'inputs' ? inputs[name] : record?.[name];
}

/** One pass: a filled-in value is never read as a template again. A missing value is empty. */
function fill(text: string, inputs: InputValues, record: RecordFields | null): string {
  return text.replace(TEMPLATE, (_match, kind: string, name: string) => String(lookup(kind, name, inputs, record) ?? ''));
}

/**
 * An action's args with `{{inputs.<id>}}` and `{{record.<field>}}` filled in. They stay an array, one argument each,
 * and no shell ever sees them, so a value can't add an argument or run anything.
 */
export function renderArgs(args: string[], inputs: InputValues, record: RecordFields | null): string[] {
  return args.map((arg) => fill(arg, inputs, record));
}

/**
 * An MCP action's `args` with its templates filled in, at any depth. A string that is one template alone keeps the
 * value's type (a number stays a number), so the tool gets what its schema asks for.
 */
export function renderValue(value: unknown, inputs: InputValues, record: RecordFields | null): unknown {
  if (typeof value === 'string') {
    const whole = WHOLE_TEMPLATE.exec(value);
    if (whole) return lookup(whole[1]!, whole[2]!, inputs, record) ?? '';
    return fill(value, inputs, record);
  }
  if (Array.isArray(value)) return value.map((item) => renderValue(item, inputs, record));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renderValue(item, inputs, record)]));
  return value;
}

const JSON_TYPE = { text: 'string', longText: 'string', choice: 'string', number: 'number', toggle: 'boolean' } as const;

/** An action's inputs as a JSON schema, for its `action_<name>` tool. A field with a default isn't required. */
export function inputsSchema(fields: InputField[]): Record<string, unknown> {
  const properties: Record<string, Record<string, unknown>> = {};
  for (const field of fields) {
    properties[field.id] = {
      type: JSON_TYPE[field.type],
      title: field.title,
      ...(field.description ? { description: field.description } : {}),
      ...(field.type === 'choice' ? { enum: field.options } : {}),
      ...(field.default !== null ? { default: field.default } : {}),
    };
  }
  const required = fields.filter((field) => field.required && field.default === null).map((field) => field.id);
  return { type: 'object', properties, ...(required.length > 0 ? { required } : {}), additionalProperties: false };
}

/** What an action's run gives: its JSON output and its `RESULT:` summary. */
export interface ActionOutput {
  output: unknown;
  summary: string | null;
  /** False when its `RESULT:` line says it failed; null when it has none. */
  ok: boolean | null;
}

const SUMMARY_LIMIT = 500;
const RESULT_LINE = /^\s*\**RESULT\**\s*:/i;

/** JSON text that is an object or an array, else undefined. */
function jsonOf(text: string | null | undefined): unknown {
  const trimmed = text?.trim() ?? '';
  if (!/^[[{]/.test(trimmed)) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The output from the `DASHAGENT_OUTPUT` file's text (`file`), else from stdout when the whole of it is a JSON object
 * or array. The summary is the last `RESULT:` line, else the last line of stdout (none when stdout is the output).
 */
export function parseActionOutput(stdout: string, file?: string | null): ActionOutput {
  const fromFile = jsonOf(file);
  const fromStdout = fromFile === undefined ? jsonOf(stdout) : undefined;
  const output = fromFile ?? fromStdout ?? null;
  const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const resultLine = lines.findLast((line) => RESULT_LINE.test(line));
  if (resultLine) {
    const parsed = parseResultLine(resultLine);
    const summary = (parsed?.summary ?? resultLine.replace(RESULT_LINE, '').trim()).slice(0, SUMMARY_LIMIT);
    return { output, summary: summary || null, ok: parsed ? parsed.ok : null };
  }
  const last = fromStdout === undefined ? lines.at(-1) : undefined;
  return { output, summary: last ? last.slice(0, SUMMARY_LIMIT) : null, ok: null };
}
