import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { LearningJob } from '@dashagent/types';
import { z } from 'zod';
import { writeJsonAtomic } from '../runs/files';

/**
 * `<data>/pipelines/<id>/learning.json`: which of your words were already picked up (so a restart doesn't learn them
 * twice), the latest jobs, and the rules a consolidation already started from or produced (so it isn't run again on
 * them by itself).
 */

/** Ended jobs kept for `rules.list`. */
export const ENDED_KEPT = 5;
/** Picked-up keys kept; older ones are dropped and `since` moves past them. */
const SEEN_KEPT = 1000;
const TRIED_KEPT = 20;

const LearningFile = z.object({
  version: z.literal(1),
  /** Words given before this were never picked up (they predate the learning loop, or their key was dropped). */
  since: z.number(),
  /** Picked-up words: their key, and when they were given. */
  seen: z.record(z.string(), z.number()),
  jobs: z.array(LearningJob),
  /** Hashes of rule lists a consolidation started from or produced: the size trigger skips them. */
  tried: z.array(z.string()),
});
export type LearningState = z.infer<typeof LearningFile>;

export const learningFile = (dataDir: string, pipelineId: string) => join(dataDir, 'pipelines', pipelineId, 'learning.json');

/** The pipeline's state; a new one (picking up words from `since`) when there is none or it is damaged. */
export function readLearning(dataDir: string, pipelineId: string, since: number): LearningState {
  const file = learningFile(dataDir, pipelineId);
  const fresh: LearningState = { version: 1, since, seen: {}, jobs: [], tried: [] };
  if (!existsSync(file)) return fresh;
  try {
    return LearningFile.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    const aside = `${file.slice(0, -'.json'.length)}.invalid-${Date.now()}.json`;
    renameSync(file, aside);
    console.error(`[orchestrator] ${file} was invalid (${(error as Error).message.split('\n')[0]}); kept it as ${aside}.`);
    return fresh;
  }
}

export function saveLearning(dataDir: string, pipelineId: string, state: LearningState): void {
  const pending = state.jobs.filter((job) => job.status === 'queued' || job.status === 'working');
  const ended = state.jobs.filter((job) => job.status === 'done' || job.status === 'failed').slice(-ENDED_KEPT);
  state.jobs = state.jobs.filter((job) => pending.includes(job) || ended.includes(job));
  const keys = Object.entries(state.seen).sort((a, b) => a[1] - b[1]);
  if (keys.length > SEEN_KEPT) {
    const kept = keys.slice(-SEEN_KEPT);
    state.seen = Object.fromEntries(kept);
    state.since = Math.max(state.since, kept[0]![1]);
  }
  state.tried = state.tried.slice(-TRIED_KEPT);
  try {
    writeJsonAtomic(learningFile(dataDir, pipelineId), state);
  } catch (error) {
    console.error(`[orchestrator] Couldn't save the learning state of ${pipelineId}: ${(error as Error).message}`);
  }
}
