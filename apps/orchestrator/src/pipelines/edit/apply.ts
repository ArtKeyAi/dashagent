import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { loadPipeline, safetyChanges, scheduleTargetHash, type SafetySettings } from '@dashagent/pipeline';
import type { AgentId, ChangeAuthor, ChangeKind, PipelineChange, PipelineProblem, SafetyChange, Schedule } from '@dashagent/types';
import { CHANGE_KINDS, recordChange, type ChangeDeps } from '../../changes';
import { jobFile } from '../../dashboards/edits';
import { fileBytes, stagePipeline, writeFiles } from '../../dashboards/edits/staging';
import { resolvePath } from '../../dashboards/files';
import { openCheckpoints } from '../checkpoints';
import { currentSafety, needLinks, readPinned } from '../safety';
import { shortId } from '../store';
import { noteAppWrite } from './app-writes';
import { changedFiles, type FileEdit } from './reviews';

/**
 * The one path every kept edit takes (M6): an editor save, a kept chat review (typed edit, change job or swept files).
 * The writes go to a staged copy in app data first, which must load; the safety settings and the targets of
 * pre-approved schedules are compared before and after. Then the files are written, committed alone, and recorded as
 * one change.
 */

export const EDIT_JOB_BUSY = 'An agent is editing this pipeline; wait or stop it.';

/** True while an edit job (Create, a dashboard change, parameters) works on the pipeline, as its `job.json` says. */
export function editJobRunning(dataDir: string, pipelineId: string): boolean {
  try {
    return (JSON.parse(readFileSync(jobFile(dataDir, pipelineId), 'utf8')) as { status?: unknown }).status === 'working';
  } catch {
    return false;
  }
}

// One edit at a time per pipeline (saves, Keep, the sweep), so two never interleave their stage and commit.
const queues = new Map<string, Promise<unknown>>();
export function oneAtATime<T>(pipelineId: string, task: () => Promise<T>): Promise<T> {
  const run = (queues.get(pipelineId) ?? Promise.resolve()).then(task);
  queues.set(pipelineId, run.catch(() => undefined));
  return run;
}

export interface Checked {
  /** The files that change, with their bytes now and after. */
  files: FileEdit[];
  /** Why the result doesn't load (file and line). Empty when it does. */
  problems: PipelineProblem[];
  /** The edit's own changes to the safety settings. */
  safety: SafetyChange[];
  /** The settings that would hold after it, to list against the pinned ones. */
  after: SafetySettings | null;
  /** Pre-approved schedules whose target it changes, by title. */
  schedules: string[];
}

/**
 * Stages the folder in `<data>/staging/<id>/` (not `<data>/edits/`, which edit jobs clear at start-up), applies the
 * writes (null deletes) and loads the result. Before and after are measured on the same copy, so files the copy leaves
 * out (over 1 MB) can't look changed. A folder that doesn't load now is compared with its pinned settings instead.
 */
export async function checkWrites(
  dataDir: string,
  pipelineId: string,
  folder: string,
  writes: Map<string, Buffer | null>,
  schedules: Schedule[] = [],
): Promise<Checked> {
  const files = changedFiles(
    [...writes].map(([path, after]) => {
      const before = fileBytes(folder, path);
      return { path, change: before === null ? 'added' : after === null ? 'deleted' : 'modified', before, after };
    }),
  ).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const dir = join(dataDir, 'staging', shortId());
  const stage = join(dir, 'pipeline');
  try {
    stagePipeline(folder, stage);
    const loadedBefore = await loadPipeline(stage);
    let before: SafetySettings | null = loadedBefore.ok ? await currentSafety(loadedBefore.pipeline, needLinks(dataDir, pipelineId, loadedBefore.pipeline)) : null;
    if (!before) {
      try {
        before = readPinned(dataDir, pipelineId)?.settings ?? null;
      } catch {
        before = null;
      }
    }
    const hashesBefore = schedules.map((schedule) =>
      loadedBefore.ok && before ? scheduleTargetHash(loadedBefore.pipeline, schedule.target, before) : null,
    );
    writeFiles(
      stage,
      files.map((file) => ({ path: file.path, data: file.after })),
    );
    const loaded = await loadPipeline(stage);
    if (!loaded.ok) return { files, problems: loaded.problems, safety: [], after: null, schedules: [] };
    const after = await currentSafety(loaded.pipeline, needLinks(dataDir, pipelineId, loaded.pipeline));
    return {
      files,
      problems: [],
      safety: before ? safetyChanges(before, after) : [],
      after,
      schedules: schedules.filter((schedule, i) => scheduleTargetHash(loaded.pipeline, schedule.target, after) !== hashesBefore[i]).map((schedule) => schedule.title),
    };
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

/** Everything the pinned settings would change to on a confirm: what the save confirm lists. */
export function confirmList(dataDir: string, pipelineId: string, checked: Checked): SafetyChange[] {
  if (checked.safety.length === 0 || !checked.after) return checked.safety;
  try {
    const pinned = readPinned(dataDir, pipelineId)?.settings;
    return pinned ? safetyChanges(pinned, checked.after) : checked.safety;
  } catch {
    return checked.safety;
  }
}

export interface ChangeFields {
  kind: ChangeKind;
  by: ChangeAuthor;
  summary: string;
  request?: string | null;
  /** M6b: the agent and model that made it, when one did (an accepted suggestion). */
  agentId?: AgentId | null;
  modelLabel?: string | null;
}

/**
 * Writes the files into the folder and records them as one change. Edits not yet in a checkpoint (yours by hand, a
 * run's) are committed first, so undoing this change keeps them. Every path is noted as the app's own write, so the
 * chat's sweep leaves it alone. Null when nothing needed committing.
 */
export async function applyWrites(deps: ChangeDeps, pipelineId: string, folder: string, files: FileEdit[], fields: ChangeFields): Promise<PipelineChange | null> {
  // Every path is checked before the first write, so a refused one leaves the folder as it was.
  for (const file of files) resolvePath(folder, file.path, 'write');
  const checkpoints = openCheckpoints({ dataDir: deps.dataDir, pipelineId, folder });
  await checkpoints.ensureRepo();
  const paths = files.map((file) => file.path);
  await checkpoints.commitPaths(
    files.filter((file) => file.change !== 'added').map((file) => file.path),
    'Changes before the edit',
  );
  noteAppWrite(pipelineId, paths);
  writeFiles(
    folder,
    files.map((file) => ({ path: file.path, data: file.after })),
  );
  const commit = await checkpoints.commitPaths(paths, `${CHANGE_KINDS[fields.kind].title}: ${fields.summary}`);
  if (!commit) return null;
  return recordChange(
    deps,
    pipelineId,
    {
      kind: fields.kind,
      by: fields.by,
      summary: fields.summary,
      request: fields.request ?? null,
      commit,
      files: files.map(({ path, change }) => ({ path, change })),
      agentId: fields.agentId ?? null,
      modelLabel: fields.modelLabel ?? null,
    },
    checkpoints,
  );
}

/** A note for a change record whose safety changes wait for the app's "Safety settings changed" card. */
export function safetyNote(safety: SafetyChange[]): string {
  if (safety.length === 0) return '';
  return ` Waiting for your confirmation in the app: ${safety.map((item) => `${item.what}: ${item.before ?? 'none'} → ${item.after ?? 'none'}`).join('; ')}.`;
}
