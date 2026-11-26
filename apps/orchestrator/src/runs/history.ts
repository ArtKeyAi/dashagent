import type { RunRecord, StepResult, UsageSample } from '@dashagent/pipeline';
import type { RunMessage } from '@dashagent/types';
import { appendMessage, readMessages, readResults, readRuns, readSamples, sample, saveRun } from './files';

/**
 * The runs the app knows, read from disk once and kept in memory: the records, their step results, and the
 * samples estimates learn from. A run left `running` by an app that closed is stopped when it's first read, unless the
 * usage guard held it (M6).
 */
export function createHistory({ dataDir, pipelineIds, now }: { dataDir: string; pipelineIds: () => string[]; now: () => number }) {
  const records = new Map<string, Map<string, RunRecord>>();
  const results = new Map<string, Map<string, StepResult>>();
  const messages = new Map<string, RunMessage[]>();
  let samples: UsageSample[] | null = null;

  function runsOf(pipelineId: string): Map<string, RunRecord> {
    let runs = records.get(pipelineId);
    if (!runs) {
      runs = new Map();
      for (const record of readRuns(dataDir, pipelineId)) {
        // M6: a run the usage guard held stays `running`; the scheduler continues it.
        if (record.status === 'running' && !record.held) {
          Object.assign(record, { status: 'stopped', error: 'The app closed during this run.', endedAt: record.endedAt ?? now() });
          saveRun(dataDir, record);
        }
        runs.set(record.id, record);
      }
      records.set(pipelineId, runs);
    }
    return runs;
  }

  function latest(pipelineId: string): RunRecord | null {
    let found: RunRecord | null = null;
    for (const record of runsOf(pipelineId).values()) if (!found || record.number > found.number) found = record;
    return found;
  }

  /** A task's or free workflow's messages, oldest first (M5b). */
  function messagesOf(record: RunRecord): RunMessage[] {
    let found = messages.get(record.id);
    if (!found) {
      found = readMessages(dataDir, record.pipelineId, record.id);
      messages.set(record.id, found);
    }
    return found;
  }

  return {
    runsOf,
    latest,
    findRun(runId: string): RunRecord {
      for (const pipelineId of pipelineIds()) {
        const record = runsOf(pipelineId).get(runId);
        if (record) return record;
      }
      throw new Error('That run is no longer in the app.');
    },
    resultsOf(record: RunRecord): Map<string, StepResult> {
      let found = results.get(record.id);
      if (!found) {
        found = readResults(dataDir, record.pipelineId, record.id);
        results.set(record.id, found);
      }
      return found;
    },
    messagesOf,
    addMessage(record: RunRecord, message: RunMessage): void {
      appendMessage(dataDir, record.pipelineId, record.id, message);
      messagesOf(record).push(message);
    },
    samples(): UsageSample[] {
      samples ??= readSamples(dataDir);
      return samples;
    },
    /** Once loaded, the samples stay current here; before that, the next load reads the result file. */
    addSample(pipelineId: string, result: StepResult): void {
      samples?.push(sample(pipelineId, result));
    },
  };
}

export type History = ReturnType<typeof createHistory>;
