import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  feedbackSignals,
  manualSignals,
  MANUAL_WINDOW_MS,
  outcomeSignals,
  shapeOf,
  shapeSignals,
  type Detected,
  type ManualRun,
  type MeasuredField,
  type SuggestState,
  type UserMessage,
} from '@dashagent/pipeline';
import { ChatItem, type PipelineDetail } from '@dashagent/types';
import { chatFolder } from '../chat/store';
import type { ServiceContext } from '../context';
import { readRuns } from '../runs/files';
import { dashboardSource } from './draft';
import { readShape, saveShape } from './store';

/**
 * The detectors' inputs, read from the app (M6b): the pipeline and its dashboard's source, the shape snapshot, the
 * learning loop's merges, run records, the chat's typed messages and record history. Then every detector runs.
 * No prompt is spent here.
 */

/** Values written by these record authors are runs' own. */
const RUN_AUTHORS = new Set(['step', 'script', 'orchestrator']);

/** A transcript's items (the current one or an archive); lines that don't read as an item are skipped. */
async function transcript(file: string): Promise<ChatItem[]> {
  const text = await readFile(file, 'utf8').catch(() => '');
  return text.split('\n').flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const parsed = ChatItem.safeParse(JSON.parse(line));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
}

/** The user's messages in the pipeline's chat over the window, from the transcript and archives (`<time>.jsonl`). */
async function typedMessages(dataDir: string, pipelineId: string, since: number): Promise<UserMessage[]> {
  const folder = chatFolder(dataDir, pipelineId);
  let names: string[];
  try {
    names = readdirSync(folder).filter((name) => name === 'current.jsonl' || (/^\d+\.jsonl$/.test(name) && Number(name.slice(0, -6)) >= since));
  } catch {
    return [];
  }
  const items = (await Promise.all(names.map((name) => transcript(join(folder, name))))).flat();
  return items.flatMap((item) => (item.type === 'user' && item.at >= since ? [{ text: item.text, at: item.at }] : []));
}

function manualRuns(dataDir: string, pipelineId: string, since: number): ManualRun[] {
  return readRuns(dataDir, pipelineId)
    .filter((record) => record.startedAt >= since)
    .map((record) => ({
      id: record.id,
      kind: record.kind,
      startedBy: record.startedBy ?? null,
      fromDashboard: record.fromDashboard === true,
      scheduled: record.startedBy === 'schedule' || !!record.scheduleId,
      startedAt: record.startedAt,
      workflow: record.kind === 'pipeline' ? (record.workflow ?? 'default') : null,
      task: record.task ? { title: record.task.title, instruction: record.task.prompt } : null,
      script: record.script?.path ?? null,
    }));
}

/** Outcome fields with how many runs recorded one, and number fields with how many values runs wrote. */
async function measuredFields(context: ServiceContext, detail: PipelineDetail): Promise<MeasuredField[]> {
  const fields: MeasuredField[] = [];
  const outcomes = detail.declares.outcomes ?? [];
  if (outcomes.length > 0) {
    const runs = readRuns(context.dataDir, detail.id);
    for (const field of outcomes) {
      const values = runs.filter((run) => run.outcome?.[field.id] !== undefined && run.outcome?.[field.id] !== null).length;
      fields.push({ id: field.id, title: field.title, collection: null, values });
    }
  }
  for (const collection of detail.declares.collections ?? []) {
    for (const field of collection.fields.filter((item) => item.type === 'number')) {
      const history = await context.call('records.history', { pipelineId: detail.id, collection: collection.name, field: field.id, limit: 5000 }).catch(() => []);
      const values = history.filter((entry) => RUN_AUTHORS.has(entry.by.kind) && entry.changes.some((change) => change.field === field.id && typeof change.to === 'number')).length;
      fields.push({ id: field.id, title: field.title, collection: collection.name, values });
    }
  }
  return fields;
}

/**
 * Every signal the pipeline shows now. The first look at a dashboard with no snapshot takes one, and raises no shape
 * signal: there's nothing to compare with yet.
 */
export async function gatherSignals(context: ServiceContext, detail: PipelineDetail, state: SuggestState, now: number): Promise<Detected[]> {
  const source = dashboardSource(detail.folder);
  if (source === null || detail.problems.length > 0) return [];
  const shape = shapeOf(detail);
  const snapshot = readShape(context.dataDir, detail.id);
  if (!snapshot) saveShape(context.dataDir, detail.id, shape, now);
  const since = now - MANUAL_WINDOW_MS;
  return [
    ...(snapshot ? shapeSignals(snapshot.shape, shape, source) : []),
    ...feedbackSignals(state.merges),
    ...manualSignals({ runs: manualRuns(context.dataDir, detail.id, since), messages: await typedMessages(context.dataDir, detail.id, since), now }),
    ...outcomeSignals(await measuredFields(context, detail), source),
  ];
}
