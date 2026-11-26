import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkFields,
  editsLogPath,
  foldLogs,
  historyOf,
  loadPipeline,
  logLine,
  OUTCOMES_COLLECTION,
  queryRows,
  recordsInText,
  rowId,
  runLogPath,
  type CollectionSpec,
  type LogFile,
  type RecordChange,
} from '@dashagent/pipeline';
import {
  CollectionName,
  InputValue,
  RecordId,
  type CollectionInfo,
  type InputField,
  type RecordAuthor,
  type RecordFields,
  type RecordProblem,
  type RecordRow,
} from '@dashagent/types';
import { z } from 'zod';
import { inputSchema, type BridgeTool } from '../bridge';
import type { CallOrigin, ServiceContext } from '../context';
import type { PipelineEntry } from '../pipelines/store';
import { appendLog, readCollectionFiles, runLogFiles } from './files';

/**
 * The records service (M5b D7): `records.*` over the pure records module. A collection's rows are the fold of its logs
 * in the pipeline folder. Changes inside a run go to that run's log (so undoing the run removes them), and changes
 * outside runs go to the day's edits log. Every change sends `records.changed` and a `records` frame event.
 */

/** The run a change belongs to: its log is `data/<collection>/run-<number>-<id>.jsonl`. */
export interface RunRef {
  id: string;
  number: number;
}

export type RecordWrite = { op: 'upsert'; id?: string; fields: Record<string, unknown> } | { op: 'delete'; id: string };

/** How many rows a tool returns by default: big tool results break agents (M3). */
const TOOL_ROWS = 50;

interface Fold {
  signature: string;
  files: LogFile[];
  rows: RecordRow[];
  problems: RecordProblem[];
}

/**
 * The reserved `outcomes` collection (M6): one row per run (the row id is the run id), whose fields are the
 * pipeline's `outcomes:`, every one optional, plus the run's workflow and data row. Those two start with `_`, which
 * no declared field can, so they never clash. Only `runs.outcome` writes it (`writeOutcome`), so the rows always
 * match the outcomes kept on the runs.
 */
export const OUTCOME_WORKFLOW = '_workflow';
export const OUTCOME_RECORD = '_record';

const metaField = (id: string, title: string, description: string): InputField => ({
  id,
  type: 'text',
  title,
  description,
  required: false,
  default: null,
  options: [],
});

export function outcomesSpec(outcomes: readonly InputField[]): CollectionSpec {
  return {
    name: OUTCOMES_COLLECTION,
    title: 'Outcomes',
    key: null,
    fields: [
      ...outcomes.map((field) => ({ ...field, required: false, default: null })),
      metaField(OUTCOME_WORKFLOW, 'Workflow', "The run's workflow."),
      metaField(OUTCOME_RECORD, 'Data row', 'The data row the run came from, as collection/id.'),
    ],
  };
}

/** What a write to `outcomes` other than `runs.outcome` gets. */
export const OUTCOMES_READ_ONLY = 'Outcomes are recorded on a run: use runs.outcome (recordOutcome in a dashboard, runs_outcome in the chat).';

/** Who wrote a change made through the API. */
export function authorOf(origin: CallOrigin | undefined): RecordAuthor {
  const kind = origin?.by === 'chat' ? 'chat' : origin?.by === 'dashboard' ? 'dashboard' : 'user';
  return { kind, runId: null, stepId: null };
}

export function createRecords({ context, entry, now = Date.now }: { context: ServiceContext; entry: (pipelineId: string) => PipelineEntry; now?: () => number }) {
  const folds = new Map<string, Fold>();
  const queues = new Map<string, Promise<unknown>>();

  /** One write at a time per pipeline: an upsert reads the rows to know whether it creates one. */
  function serialized<T>(pipelineId: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(pipelineId) ?? Promise.resolve()).then(task);
    queues.set(pipelineId, run.catch(() => undefined));
    return run;
  }

  async function collectionsOf(pipelineId: string): Promise<{ folder: string; specs: CollectionSpec[] }> {
    const { folder } = entry(pipelineId);
    const loaded = await loadPipeline(folder);
    if (!loaded.ok) throw new Error(`This pipeline doesn't load: ${loaded.problems.map((problem) => `${problem.file}: ${problem.message}`).join(' ')}`);
    const outcomes = loaded.pipeline.declares.outcomes ?? [];
    return { folder, specs: outcomes.length > 0 ? [...loaded.pipeline.collections, outcomesSpec(outcomes)] : loaded.pipeline.collections };
  }

  async function collectionOf(pipelineId: string, collection: string): Promise<{ folder: string; spec: CollectionSpec }> {
    const { folder, specs } = await collectionsOf(pipelineId);
    const spec = specs.find((candidate) => candidate.name === collection);
    if (!spec) throw new Error(`This pipeline has no collection "${collection}".`);
    return { folder, spec };
  }

  /** The fold, cached until a file or the collection's fields change. */
  function read(folder: string, spec: CollectionSpec): Fold {
    const found = readCollectionFiles(folder, spec);
    const signature = `${found.signature}#${JSON.stringify(spec.fields)}#${spec.key ?? ''}`;
    const key = `${folder}\u0000${spec.name}`;
    const cached = folds.get(key);
    if (cached && cached.signature === signature) return cached;
    const fold = foldLogs(spec, found.files);
    const value: Fold = { signature, files: found.files, rows: fold.rows, problems: [...found.problems, ...fold.problems] };
    folds.set(key, value);
    return value;
  }

  function emitChanged(pipelineId: string, collection: string): void {
    context.emit({ name: 'records.changed', payload: { pipelineId, collection } });
    context.emit({ name: 'dashboards.frame', payload: { pipelineId, event: { type: 'records', collection } } });
  }

  /**
   * One change, checked against the collection's fields. Returns the row after an upsert. `outcome` is set only by
   * `writeOutcome`: every other writer (the API, agents' tools, scripts) is refused the `outcomes` collection.
   */
  function write(pipelineId: string, collection: string, change: RecordWrite, by: RecordAuthor, run: RunRef | null, outcome = false): Promise<RecordRow | null> {
    if (collection === OUTCOMES_COLLECTION && !outcome) return Promise.reject(new Error(OUTCOMES_READ_ONLY));
    return serialized(pipelineId, async () => {
      const { folder, spec } = await collectionOf(pipelineId, collection);
      const rows = read(folder, spec).rows;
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
        // A new row gets the defaults and must have its required fields.
        const exists = rows.some((row) => row.id === id);
        const checked = exists ? typed : checkFields(spec, change.fields, { creating: true });
        if (!checked.ok) throw new Error(checked.problems.join(' '));
        line = logLine('upsert', id, checked.fields, by, at);
      }
      appendLog(folder, collection, path, line);
      emitChanged(pipelineId, collection);
      return change.op === 'delete' ? null : (read(folder, spec).rows.find((row) => row.id === id) ?? null);
    });
  }

  /** A script's changes (`DASHAGENT_RECORDS_OUT`), each checked again. Returns why any were skipped. */
  async function applyChanges(pipelineId: string, changes: RecordChange[], by: RecordAuthor, run: RunRef | null): Promise<string[]> {
    const problems: string[] = [];
    for (const change of changes) {
      try {
        if (change.op === 'delete') await write(pipelineId, change.collection, { op: 'delete', id: change.id as string }, by, run);
        else await write(pipelineId, change.collection, { op: 'upsert', id: change.id, fields: change.fields ?? {} }, by, run);
      } catch (error) {
        problems.push(`${change.collection}${change.id ? ` ${change.id}` : ''}: ${(error as Error).message}`);
      }
    }
    return problems;
  }

  async function collections(pipelineId: string): Promise<CollectionInfo[]> {
    const { folder, specs } = await collectionsOf(pipelineId);
    return specs.map((spec) => {
      const { rows } = read(folder, spec);
      return {
        name: spec.name,
        title: spec.title,
        key: spec.key,
        fields: spec.fields,
        count: rows.length,
        updatedAt: rows.length > 0 ? Math.max(...rows.map((row) => row.updatedAt)) : null,
      };
    });
  }

  async function list(params: { pipelineId: string; collection: string; where?: RecordFields; limit?: number; cursor?: string }) {
    const { folder, spec } = await collectionOf(params.pipelineId, params.collection);
    return queryRows(read(folder, spec).rows, { where: params.where, limit: params.limit, cursor: params.cursor });
  }

  async function get({ pipelineId, collection, id }: { pipelineId: string; collection: string; id: string }): Promise<RecordRow> {
    const { folder, spec } = await collectionOf(pipelineId, collection);
    const row = read(folder, spec).rows.find((candidate) => candidate.id === id);
    if (!row) throw new Error(`There is no row "${id}" in ${collection}.`);
    return row;
  }

  async function history(params: { pipelineId: string; collection: string; id?: string; field?: string; since?: number; limit?: number }) {
    const { folder, spec } = await collectionOf(params.pipelineId, params.collection);
    return historyOf(spec, read(folder, spec).files, { id: params.id, field: params.field, since: params.since, limit: params.limit });
  }

  /** The row a run was started from, or null fields when it's gone. */
  async function rowOf(pipelineId: string, link: { collection: string; id: string }): Promise<RecordFields | null> {
    try {
      return (await get({ pipelineId, collection: link.collection, id: link.id })).fields;
    } catch {
      return null;
    }
  }

  /** `DASHAGENT_RECORDS_IN`: every collection's rows, or null when the pipeline has none. */
  async function scriptInput(pipelineId: string): Promise<{ text: string; specs: CollectionSpec[] } | null> {
    const { folder, specs } = await collectionsOf(pipelineId);
    if (specs.length === 0) return null;
    return { text: recordsInText(specs.map((spec) => ({ name: spec.name, rows: read(folder, spec).rows }))), specs };
  }

  /** The `records_*` bridge tools for an agent session in a run: changes go to the run's log, by that author. */
  function tools(pipelineId: string, by: RecordAuthor, run: RunRef): BridgeTool[] {
    const Collection = z.object({ collection: CollectionName.describe("The collection's name.") });
    const Fields = z.record(z.string(), InputValue.nullable());
    const ListArgs = Collection.extend({
      where: Fields.optional().describe('Only rows whose fields equal these values.'),
      limit: z.number().int().min(1).max(200).optional().describe(`Rows to return; ${TOOL_ROWS} by default.`),
      cursor: RecordId.optional().describe("The last row's id of the previous page."),
    });
    const GetArgs = Collection.extend({ id: RecordId });
    const UpsertArgs = Collection.extend({
      id: RecordId.optional().describe("The row's id. A collection with a key field takes it from that field."),
      fields: Fields.describe('The fields to set; null clears one.'),
    });
    const HistoryArgs = Collection.extend({
      id: RecordId.optional(),
      field: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional().describe(`Changes to return, newest kept; ${TOOL_ROWS} by default.`),
    });
    return [
      {
        name: 'records_list',
        description: "Lists a collection's rows, newest change first.",
        inputSchema: inputSchema(ListArgs),
        run: async (args) => {
          const { collection, where, limit, cursor } = ListArgs.parse(args);
          return list({ pipelineId, collection, where, limit: limit ?? TOOL_ROWS, cursor });
        },
      },
      {
        name: 'records_get',
        description: 'Reads one row.',
        inputSchema: inputSchema(GetArgs),
        run: async (args) => get({ pipelineId, ...GetArgs.parse(args) }),
      },
      {
        name: 'records_upsert',
        description: 'Creates a row or changes some of its fields. Returns the row.',
        inputSchema: inputSchema(UpsertArgs),
        run: async (args) => {
          const { collection, id, fields } = UpsertArgs.parse(args);
          return write(pipelineId, collection, { op: 'upsert', id, fields }, by, run);
        },
      },
      {
        name: 'records_history',
        description: "A collection's changes, oldest first: by row, by field, or all.",
        inputSchema: inputSchema(HistoryArgs),
        run: async (args) => {
          const { collection, id, field, limit } = HistoryArgs.parse(args);
          return history({ pipelineId, collection, id, field, limit: limit ?? TOOL_ROWS });
        },
      },
    ];
  }

  /**
   * Removes one run's own logs, so its record changes fold away (D7: undo removes a run's log). Returns the removed
   * paths, for the caller's commit. Runs through the write queue, so no write lands halfway.
   */
  function removeRunLogs(pipelineId: string, run: RunRef): Promise<string[]> {
    return serialized(pipelineId, async () => {
      const { folder } = entry(pipelineId);
      const paths = runLogFiles(folder, run.number, run.id);
      for (const path of paths) rmSync(join(folder, ...path.split('/')), { force: true });
      return paths;
    });
  }

  return {
    write,
    /** `runs.outcome`'s write (the outcomes service checks the values first): the run's row in the day's edits log. */
    writeOutcome: (pipelineId: string, runId: string, fields: RecordFields, by: RecordAuthor) =>
      write(pipelineId, OUTCOMES_COLLECTION, { op: 'upsert', id: runId, fields }, by, null, true),
    applyChanges,
    removeRunLogs,
    rowOf,
    scriptInput,
    tools,
    /** Logs may have changed without a write (an undo): every collection is read again. */
    async changedAll(pipelineId: string): Promise<void> {
      const { specs } = await collectionsOf(pipelineId).catch(() => ({ specs: [] as CollectionSpec[] }));
      for (const spec of specs) emitChanged(pipelineId, spec.name);
    },
    handlers: {
      'records.collections': ({ pipelineId }: { pipelineId: string }) => collections(pipelineId),
      'records.list': list,
      'records.get': get,
      'records.upsert': async (params: { pipelineId: string; collection: string; id?: string; fields: RecordFields }, origin?: CallOrigin) =>
        (await write(params.pipelineId, params.collection, { op: 'upsert', id: params.id, fields: params.fields }, authorOf(origin), null)) as RecordRow,
      'records.delete': async (params: { pipelineId: string; collection: string; id: string }, origin?: CallOrigin) => {
        await write(params.pipelineId, params.collection, { op: 'delete', id: params.id }, authorOf(origin), null);
        return {};
      },
      'records.history': history,
      'records.problems': async ({ pipelineId, collection }: { pipelineId: string; collection: string }) => {
        const { folder, spec } = await collectionOf(pipelineId, collection);
        return read(folder, spec).problems;
      },
    },
  };
}

export type Records = ReturnType<typeof createRecords>;
