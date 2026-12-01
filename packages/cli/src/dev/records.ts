import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { appendLog, readCollectionFiles, runLogFiles } from '@dashagent/host';
import {
  checkFields,
  editsLogPath,
  foldLogs,
  historyOf,
  logLine,
  OUTCOMES_COLLECTION,
  queryRows,
  recordsInText,
  rowId,
  runLogPath,
  type CollectionSpec,
  type LogFile,
} from '@dashagent/suite';
import type { CollectionInfo, InputField, RecordAuthor, RecordFields, RecordProblem, RecordRow } from '@dashagent/types';

/**
 * Records on the scratch copy, as the app's records service keeps them (`apps/orchestrator/src/records`): a
 * collection's rows are the fold of its logs; changes in a run go to that run's log, others to the day's edits log.
 * Every change tells the frame (`records`).
 */

export interface RunRef {
  id: string;
  number: number;
}

export type RecordWrite = { op: 'upsert'; id?: string; fields: Record<string, unknown> } | { op: 'delete'; id: string };

/** The reserved `outcomes` collection (M6), as the app declares it: the outcome fields, all optional, and two meta fields. */
export function outcomesSpec(outcomes: readonly InputField[]): CollectionSpec {
  const meta = (id: string, title: string): InputField => ({ id, type: 'text', title, description: null, required: false, default: null, options: [] });
  return {
    name: OUTCOMES_COLLECTION,
    title: 'Outcomes',
    key: null,
    fields: [...outcomes.map((field) => ({ ...field, required: false, default: null })), meta('_workflow', 'Workflow'), meta('_record', 'Data row')],
  };
}

export const OUTCOMES_READ_ONLY = 'Outcomes are recorded on a run: use recordOutcome.';

interface Fold {
  signature: string;
  files: LogFile[];
  rows: RecordRow[];
  problems: RecordProblem[];
}

export interface DevRecords {
  collections(): CollectionInfo[];
  rows(collection: string): RecordRow[];
  list(params: { collection: string; where?: RecordFields; limit?: number; cursor?: string }): ReturnType<typeof queryRows>;
  get(collection: string, id: string): RecordRow;
  history(params: { collection: string; id?: string; field?: string; since?: number; limit?: number }): ReturnType<typeof historyOf>;
  write(collection: string, change: RecordWrite, by: RecordAuthor, run: RunRef | null, outcome?: boolean): Promise<RecordRow | null>;
  /** `DASHAGENT_RECORDS_IN`, or null when the suite has no collections. */
  scriptInput(): { text: string; specs: CollectionSpec[] } | null;
  /** Removes a run's own logs (its undo); returns the collections they belonged to. */
  removeRunLogs(run: RunRef): string[];
}

export function createDevRecords({
  folder,
  specs,
  changed,
  now = Date.now,
}: {
  folder: string;
  /** The collections now, `outcomes` included when the suite records outcomes. Read for every call. */
  specs: () => CollectionSpec[];
  changed: (collection: string) => void;
  now?: () => number;
}): DevRecords {
  const folds = new Map<string, Fold>();
  let queue: Promise<unknown> = Promise.resolve();
  const serialized = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  };

  const specOf = (collection: string): CollectionSpec => {
    const spec = specs().find((candidate) => candidate.name === collection);
    if (!spec) throw new Error(`This suite has no collection "${collection}".`);
    return spec;
  };

  const read = (spec: CollectionSpec): Fold => {
    const found = readCollectionFiles(folder, spec);
    const signature = `${found.signature}#${JSON.stringify(spec.fields)}#${spec.key ?? ''}`;
    const cached = folds.get(spec.name);
    if (cached && cached.signature === signature) return cached;
    const fold = foldLogs(spec, found.files);
    const value: Fold = { signature, files: found.files, rows: fold.rows, problems: [...found.problems, ...fold.problems] };
    folds.set(spec.name, value);
    return value;
  };

  const write: DevRecords['write'] = (collection, change, by, run, outcome = false) => {
    if (collection === OUTCOMES_COLLECTION && !outcome) return Promise.reject(new Error(OUTCOMES_READ_ONLY));
    return serialized(async () => {
      const spec = specOf(collection);
      const rows = read(spec).rows;
      const at = now();
      const path = run ? runLogPath(collection, run.number, run.id) : editsLogPath(collection, at);
      let id: string;
      let line: string;
      if (change.op === 'delete') {
        if (!rows.some((row) => row.id === change.id)) throw new Error(`There is no row "${change.id}" in ${collection}.`);
        id = change.id;
        line = logLine('delete', id, undefined, by, at);
      } else {
        const typed = checkFields(spec, change.fields, { creating: false });
        if (!typed.ok) throw new Error(typed.problems.join(' '));
        const named = rowId(spec, change.id, typed.fields, () => randomUUID().replaceAll('-', '').slice(0, 12));
        if (!named.ok) throw new Error(named.problem);
        id = named.id;
        const exists = rows.some((row) => row.id === id);
        const checked = exists ? typed : checkFields(spec, change.fields, { creating: true });
        if (!checked.ok) throw new Error(checked.problems.join(' '));
        line = logLine('upsert', id, checked.fields, by, at);
      }
      appendLog(folder, collection, path, line);
      changed(collection);
      return change.op === 'delete' ? null : (read(spec).rows.find((row) => row.id === id) ?? null);
    });
  };

  return {
    collections: () =>
      specs().map((spec) => {
        const { rows } = read(spec);
        return { name: spec.name, title: spec.title, key: spec.key, fields: spec.fields, count: rows.length, updatedAt: rows.length > 0 ? Math.max(...rows.map((row) => row.updatedAt)) : null };
      }),
    rows: (collection) => read(specOf(collection)).rows,
    list: ({ collection, where, limit, cursor }) => queryRows(read(specOf(collection)).rows, { where, limit, cursor }),
    get(collection, id) {
      const row = read(specOf(collection)).rows.find((candidate) => candidate.id === id);
      if (!row) throw new Error(`There is no row "${id}" in ${collection}.`);
      return row;
    },
    history: ({ collection, id, field, since, limit }) => {
      const spec = specOf(collection);
      return historyOf(spec, read(spec).files, { id, field, since, limit });
    },
    write,
    scriptInput() {
      const all = specs();
      if (all.length === 0) return null;
      return { text: recordsInText(all.map((spec) => ({ name: spec.name, rows: read(spec).rows }))), specs: all };
    },
    removeRunLogs(run) {
      const paths = runLogFiles(folder, run.number, run.id);
      for (const path of paths) rmSync(join(folder, ...path.split('/')), { force: true });
      const collections = [...new Set(paths.map((path) => path.split('/')[1] as string))];
      for (const collection of collections) changed(collection);
      return collections;
    },
  };
}
