import { z } from 'zod';
import { BuildProblem } from './dashboards';
import { GateKind, RunKind, RunStatus } from './suites';

/**
 * M8b: the developer log. `dashagent dev` and the app's developer mode write the same entries, one JSON object per line,
 * into the developer's project (`.dashagent-dev/dev-log.jsonl` and `.dashagent-dev/app-log.jsonl`), so the coding agent
 * there reads what happened. Params and results are short summaries, and the writers remove every key value before an
 * entry is written. `docs/dev-log.md` in the CLI package is generated from this file.
 */

export const DEV_LOG_VERSION = 1;
/** The most characters a summary keeps (params, results, inputs). */
export const DEV_LOG_SUMMARY = 500;

/** Who wrote the entry: `dashagent dev`, or the app's developer mode. */
export const DevLogSource = z.enum(['dev', 'app']);
export type DevLogSource = z.infer<typeof DevLogSource>;

const entry = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) =>
  z.object({
    v: z.literal(DEV_LOG_VERSION),
    /** ISO 8601, UTC. */
    t: z.string(),
    source: DevLogSource,
    type: z.literal(type),
    ...shape,
  });

const summary = z.string().max(DEV_LOG_SUMMARY + 1);

/** The dashboard was compiled (and, in `dev` and `validate`, type-checked). */
export const DevBuildEntry = entry('build', {
  ok: z.boolean(),
  ms: z.number().nonnegative(),
  problems: z.array(BuildProblem),
  warnings: z.array(BuildProblem),
});

/** The frame was loaded again: the first load, a save, another data choice, or a Reload click. */
export const DevReloadEntry = entry('reload', {
  reason: z.enum(['start', 'save', 'data', 'manual']),
  /** The saved files, relative to the suite folder. */
  files: z.array(z.string()),
});

/** One SDK call from the dashboard (`useRecords`, `runAction`, `netFetch`…), with its answer. */
export const DevCallEntry = entry('call', {
  method: z.string(),
  params: summary,
  ok: z.boolean(),
  result: summary.nullable(),
  error: z.string().nullable(),
  ms: z.number().nonnegative(),
});

/** A `netFetch` request, made by the host for the dashboard. */
export const DevNetEntry = entry('net', {
  method: z.string(),
  url: z.string(),
  /** Null when it never got an answer (refused, timed out, failed). */
  status: z.number().int().nullable(),
  ms: z.number().nonnegative(),
  /** The names of the keys sent as headers; never their values. */
  keyHeaders: z.array(z.string()),
  /** Why the host refused or dropped part of it, in words. */
  refused: z.string().nullable(),
});

/** A gate: waiting for a person's click, then approved or rejected. */
export const DevGateEntry = entry('gate', {
  /** What waits: `action:<name>`, or a run's step id. */
  target: z.string(),
  kind: GateKind,
  label: z.string().nullable(),
  state: z.enum(['waiting', 'approved', 'rejected']),
  runId: z.string().nullable(),
});

/** An action ran (a script in the suite folder, or one MCP tool in the app). */
export const DevActionEntry = entry('action', {
  name: z.string(),
  inputs: summary,
  ok: z.boolean(),
  /** A script's exit code; null for an MCP tool or a script that never started. */
  exitCode: z.number().int().nullable(),
  ms: z.number().nonnegative(),
  /** Its `RESULT:` line or last output line. */
  summary: z.string().nullable(),
  /** The end of its error output. */
  stderr: z.string().nullable(),
  /** Record changes it made. */
  records: z.number().int().nonnegative(),
});

/** A run started or changed state. In `dev` every run but an action's is simulated: no agent runs. */
export const DevRunEntry = entry('run', {
  runId: z.string(),
  kind: RunKind,
  workflow: z.string().nullable(),
  status: RunStatus,
  simulated: z.boolean(),
});

/** Something went wrong: in the frame (an uncaught error), in a call, in the build, or in the host itself. */
export const DevErrorEntry = entry('error', {
  where: z.enum(['frame', 'call', 'build', 'host']),
  message: z.string(),
  stack: z.string().nullable(),
  /** The dashboard file and line, when known. */
  file: z.string().nullable(),
  line: z.number().int().nullable(),
});

/** A line the dashboard wrote to its console. */
export const DevConsoleEntry = entry('console', {
  level: z.enum(['debug', 'log', 'info', 'warn', 'error']),
  message: summary,
});

/** The app's developer mode pulled a save in: applied, or waiting in the import review for a click (and why). */
export const DevPullEntry = entry('pull', {
  files: z.array(z.string()),
  applied: z.boolean(),
  /** Why it waits for a click, such as "It adds the key MAIL_TOKEN". Null once applied. */
  waiting: z.string().nullable(),
  /** Why it failed, when it did. */
  error: z.string().nullable(),
});

export const DevLogEntry = z.discriminatedUnion('type', [
  DevBuildEntry,
  DevReloadEntry,
  DevCallEntry,
  DevNetEntry,
  DevGateEntry,
  DevActionEntry,
  DevRunEntry,
  DevErrorEntry,
  DevConsoleEntry,
  DevPullEntry,
]);
export type DevLogEntry = z.infer<typeof DevLogEntry>;
export type DevLogType = DevLogEntry['type'];
export const DEV_LOG_TYPES = DevLogEntry.options.map((option) => option.shape.type.value) as DevLogType[];

/** What a writer is given: everything but the version, time and source, which it adds. */
export type DevLogInput = DevLogEntry extends infer E ? (E extends DevLogEntry ? Omit<E, 'v' | 't' | 'source'> : never) : never;
