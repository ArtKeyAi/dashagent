import type { ActionInput, ActionSpec, BundleInput, BundleSpecInfo, GateKind, InputField, Price } from '@dashagent/types';

/**
 * The Actions and Bundles sections' drafts (M6d), and the ops a draft sends: only the fields that changed, so the
 * service rewrites nothing else. Pure: no React.
 */

export const ACTION_NAME = /^[a-z][a-z0-9-]{0,39}$/;
export const BUNDLE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

// ---- Actions ----------------------------------------------------------------------------------

export interface ActionFields {
  title: string;
  description: string;
  kind: 'script' | 'mcp';
  run: string;
  /** One argument per line. */
  args: string;
  server: string;
  tool: string;
  /** The tool's arguments as JSON text ('' for none). */
  mcpArgs: string;
  inputs: InputField[];
  quick: boolean;
  gate: GateKind | 'none';
  gateLabel: string;
  /** Kept as it was: the form doesn't edit a price. */
  gateCost: Price | null;
  keys: string[];
  /** Seconds; '' for the default (600). */
  timeout: string;
}

export const DEFAULT_TIMEOUT = 600;

export function actionFields(action: ActionSpec): ActionFields {
  return {
    title: action.title,
    description: action.description ?? '',
    kind: action.kind,
    run: action.run ?? '',
    args: action.args.join('\n'),
    server: action.mcp?.server ?? '',
    tool: action.mcp?.tool ?? '',
    mcpArgs: action.mcp && Object.keys(action.mcp.args).length > 0 ? JSON.stringify(action.mcp.args, null, 2) : '',
    inputs: action.inputs,
    quick: action.quick,
    gate: action.gate?.kind ?? 'none',
    gateLabel: action.gate?.label ?? '',
    gateCost: action.gate?.cost ?? null,
    keys: action.keys,
    timeout: action.timeoutSeconds === DEFAULT_TIMEOUT ? '' : String(action.timeoutSeconds),
  };
}

export const newActionFields = (title: string): ActionFields => ({
  title,
  description: '',
  kind: 'script',
  run: '',
  args: '',
  server: '',
  tool: '',
  mcpArgs: '',
  inputs: [],
  quick: false,
  gate: 'none',
  gateLabel: '',
  gateCost: null,
  keys: [],
  timeout: '',
});

const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trimEnd()).filter((line) => line.trim() !== '');

/** The tool's arguments as an object, or why they can't be read. */
export function parseToolArgs(text: string): { args: Record<string, unknown> } | { problem: string } {
  if (!text.trim()) return { args: {} };
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { problem: 'Write the arguments as a JSON object, such as { "keyword": "{{inputs.keyword}}" }.' };
    return { args: parsed as Record<string, unknown> };
  } catch (error) {
    return { problem: `The arguments aren’t JSON: ${(error as Error).message}` };
  }
}

/** What's wrong with the draft before it's sent, or null. The service checks the rest when the suite loads. */
export function actionProblem(fields: ActionFields): string | null {
  if (!fields.title.trim()) return 'Give the action a title.';
  if (fields.kind === 'script' && !fields.run.trim()) return 'Name the file it runs, such as helpers/check.mjs.';
  if (fields.kind === 'mcp' && (!fields.server || !fields.tool.trim())) return 'Pick the MCP server and name the tool it calls.';
  if (fields.kind === 'mcp') {
    const parsed = parseToolArgs(fields.mcpArgs);
    if ('problem' in parsed) return parsed.problem;
  }
  if (fields.quick && fields.gate !== 'none') return 'A quick action can’t be gated: turn off Quick, or remove the gate.';
  if (fields.timeout.trim() && !/^\d+$/.test(fields.timeout.trim())) return 'The time limit is a whole number of seconds.';
  const timeout = Number(fields.timeout);
  if (fields.timeout.trim() && (timeout < 1 || timeout > 86_400)) return 'The time limit is 1 second to 1 day (86,400 seconds).';
  return null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `action.set`'s fields: only what changed (everything for a new action). Null when nothing did. */
export function actionChanges(before: ActionFields | null, after: ActionFields): ActionInput | null {
  const input: ActionInput = {};
  const all = before === null;
  if (all || before.title !== after.title) input.title = after.title.trim() || null;
  if (all || before.description !== after.description) input.description = after.description.trim() || null;
  const kindChanged = all || before.kind !== after.kind;
  if (after.kind === 'script') {
    if (kindChanged || before.run !== after.run) input.run = after.run.trim();
    if (kindChanged || !same(lines(before.args), lines(after.args))) {
      const args = lines(after.args);
      if (!all || args.length > 0) input.args = args.length > 0 ? args : null;
    }
  } else if (kindChanged || before.server !== after.server || before.tool !== after.tool || before.mcpArgs !== after.mcpArgs) {
    const parsed = parseToolArgs(after.mcpArgs);
    input.mcp = { server: after.server, tool: after.tool.trim(), args: 'args' in parsed ? parsed.args : {} };
  }
  if (all ? after.inputs.length > 0 : !same(before.inputs, after.inputs)) input.inputs = after.inputs;
  if (all ? after.quick : before.quick !== after.quick) input.quick = after.quick;
  if (all ? after.gate !== 'none' : before.gate !== after.gate || before.gateLabel !== after.gateLabel) {
    input.gate = after.gate === 'none' ? null : { kind: after.gate, label: after.gateLabel.trim() || null, cost: after.gateCost };
  }
  if (all ? after.keys.length > 0 : !same(before.keys, after.keys)) input.keys = after.keys.length > 0 ? after.keys : null;
  if (all ? after.timeout.trim() !== '' : before.timeout !== after.timeout) input.timeout = after.timeout.trim() ? Number(after.timeout) : null;
  return Object.keys(input).length > 0 ? input : null;
}

// ---- Bundles ----------------------------------------------------------------------------------

export interface PartFields {
  /** A key for the list only. */
  key: string;
  file: string;
  title: string;
  optional: boolean;
  by: string | null;
}

export interface BundleFields {
  title: string;
  description: string;
  path: string;
  primary: string;
  meta: string;
  collection: string | null;
  parts: PartFields[];
}

let parts = 0;
export const partKey = () => `part-${++parts}`;

export function bundleFields(bundle: BundleSpecInfo): BundleFields {
  return {
    title: bundle.title,
    description: bundle.description ?? '',
    path: bundle.path,
    primary: bundle.primary ?? '',
    meta: bundle.meta ?? '',
    collection: bundle.collection,
    parts: bundle.parts.map((part) => ({ key: partKey(), file: part.file, title: part.title === part.file ? '' : part.title, optional: part.optional, by: part.by })),
  };
}

export const newBundleFields = (name: string, title: string): BundleFields => ({
  title,
  description: '',
  path: `${name}/{slug}`,
  primary: '',
  meta: '',
  collection: null,
  parts: [],
});

const KEY_SEGMENT = /^\{[A-Za-z][A-Za-z0-9_]{0,39}\}$/;

/** What's wrong with the draft before it's sent, or null. */
export function bundleProblem(fields: BundleFields): string | null {
  if (!fields.title.trim()) return 'Give the bundle a title.';
  const segments = fields.path.trim().replace(/\\/g, '/').replace(/\/+$/, '').split('/');
  if (!fields.path.trim() || segments.filter((segment) => KEY_SEGMENT.test(segment)).length !== 1 || segments.some((segment) => !KEY_SEGMENT.test(segment) && /[{}*]/.test(segment))) {
    return 'The folder pattern needs exactly one {key} segment, such as posts/{slug}.';
  }
  if (fields.parts.some((part) => !part.file.trim())) return 'Name every part’s file, or remove the empty part.';
  return null;
}

const partsOf = (fields: BundleFields) =>
  fields.parts.map((part) => ({ file: part.file.trim(), title: part.title.trim() || null, optional: part.optional, by: part.by }));

/** `bundle.set`'s fields: only what changed (everything for a new bundle). Null when nothing did. */
export function bundleChanges(before: BundleFields | null, after: BundleFields): BundleInput | null {
  const input: BundleInput = {};
  const all = before === null;
  if (all || before.title !== after.title) input.title = after.title.trim() || null;
  if (all ? after.description.trim() !== '' : before.description !== after.description) input.description = after.description.trim() || null;
  if (all || before.path !== after.path) input.path = after.path.trim();
  if (all ? after.primary.trim() !== '' : before.primary !== after.primary) input.primary = after.primary.trim() || null;
  if (all ? after.meta.trim() !== '' : before.meta !== after.meta) input.meta = after.meta.trim() || null;
  if (all ? after.collection !== null : before.collection !== after.collection) input.collection = after.collection;
  if (all ? after.parts.length > 0 : !same(partsOf(before), partsOf(after))) input.parts = partsOf(after);
  return Object.keys(input).length > 0 ? input : null;
}

/** The outputs list as sent: trimmed, blanks dropped. */
export const cleanOutputs = (outputs: string[]) => outputs.map((output) => output.trim()).filter(Boolean);
