import type { GateState, InputField, RunInfo } from './suites';

/** One line of what an approval card says will happen: "To · dana@northport.example". */
export interface PayloadRow {
  label: string;
  value: string;
}

/** What a card shows first: who it goes to, the subject, the body, the attachment; then the rest in declared order. */
const ORDER = [
  /^(to|recipients?|emails?|cc|bcc|send_?to|address)$/i,
  /^(subject|title|headline)$/i,
  /^(body|message|text|content|html|markdown|draft)$/i,
  /^(attachments?|files?|path|document|pdf)$/i,
];
const BODY = ORDER[2]!;
const BODY_CUT = 160;
const VALUE_CUT = 200;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** "invoice_id" and "sendTo" read "Invoice id" and "Send to". */
const readable = (key: string) => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A value as one line, or null when there's nothing to show. */
function show(value: unknown, body: boolean): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  const text = Array.isArray(value) ? value.filter((item) => item !== null && item !== undefined && item !== '').map(String).join(', ') : typeof value === 'string' ? value : null;
  const line = text?.replace(/\s+/g, ' ').trim();
  return line ? cut(line, body ? BODY_CUT : VALUE_CUT) : null;
}

/**
 * What a gate's step will act on, for its approval card: the action call's own inputs (kept on the gate), else the
 * run's inputs when the gate is the run's own (its action, a subagent, an approval), then the data row it runs on.
 * A per-tool gate (`mcp:`) shows its arguments instead, so it gets nothing here. `fields` gives the declared titles.
 */
export function gatePayload(
  gate: Pick<GateState, 'stepId' | 'inputs'>,
  run: Pick<RunInfo, 'kind' | 'action' | 'inputs' | 'record'>,
  fields: ReadonlyArray<Pick<InputField, 'id' | 'title'>> = [],
): PayloadRow[] {
  if (gate.stepId.startsWith('mcp:')) return [];
  const ownAction = run.kind === 'action' && !!run.action && gate.stepId.startsWith(`action:${run.action.name}#`);
  // An agent's call to an action from an older record kept no inputs: the run's inputs are the workflow's, not the call's.
  const inputs = gate.inputs ?? (gate.stepId.startsWith('action:') && !ownAction ? {} : run.inputs);
  const declared = (key: string) => fields.findIndex((field) => field.id === key);
  const rank = (key: string) => {
    const group = ORDER.findIndex((pattern) => pattern.test(key));
    return group < 0 ? ORDER.length : group;
  };
  const position = (key: string) => (declared(key) < 0 ? fields.length : declared(key));
  const keys = Object.keys(inputs).sort((a, b) => rank(a) - rank(b) || position(a) - position(b));
  const rows: PayloadRow[] = [];
  for (const key of keys) {
    const value = show(inputs[key], BODY.test(key));
    if (value !== null) rows.push({ label: fields[declared(key)]?.title || readable(key), value });
  }
  if (run.record) rows.push({ label: 'Record', value: `${readable(run.record.collection)} · ${cut(run.record.id, VALUE_CUT)}` });
  return rows;
}
