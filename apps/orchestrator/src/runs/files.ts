import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RunRecord, StepResult } from '@dashagent/suite';
import { RouteInfo, RunMessage } from '@dashagent/types';
import type { z } from 'zod';

/**
 * Runs on disk, in app data: `<data>/runs/<suiteId>/<runId>/run.json`, and one
 * `steps/<stepId>.json` per finished step. Files are read back through their schemas; a damaged
 * one is reported in the log and skipped.
 */

/** M6b: a step's result with where it ran and why (the agent, the model, the reason), shown as `RunStep.route`. */
export const RoutedResult = StepResult.extend({ route: RouteInfo.nullable().optional() });
export type RoutedResult = z.infer<typeof RoutedResult>;

export const runDir = (dataDir: string, suiteId: string, runId: string) => join(dataDir, 'runs', suiteId, runId);
const resultFile = (dataDir: string, suiteId: string, runId: string, stepId: string) =>
  join(runDir(dataDir, suiteId, runId), 'steps', `${stepId}.json`);

/** Through a temp file and a rename, so a crash never leaves half a file. */
export function writeJsonAtomic(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(temp, file);
}

function readJson<T>(file: string, schema: z.ZodType<T>): T | null {
  try {
    return schema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    const issue = (error as z.ZodError).issues?.[0];
    const why = issue ? `${issue.path.join('.')}: ${issue.message}` : (error as Error).message;
    console.error(`[orchestrator] Skipped a damaged file, ${file} (${why}).`);
    return null;
  }
}

function subfolders(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

export function readRuns(dataDir: string, suiteId: string): RunRecord[] {
  return subfolders(join(dataDir, 'runs', suiteId)).flatMap((runId) => {
    const file = join(runDir(dataDir, suiteId, runId), 'run.json');
    if (!existsSync(file)) return [];
    const record = readJson(file, RunRecord);
    return record && record.id === runId && record.suiteId === suiteId ? [record] : [];
  });
}

export function saveRun(dataDir: string, record: RunRecord): void {
  writeJsonAtomic(join(runDir(dataDir, record.suiteId, record.id), 'run.json'), record);
}

/**
 * M6e QA: the last time anything of the run was written (its record, results, messages or transcripts), for a run the
 * app left without its shutdown: that's when it stopped going. Null when nothing is there.
 */
export function lastWriteAt(dataDir: string, suiteId: string, runId: string): number | null {
  const dir = runDir(dataDir, suiteId, runId);
  const files = [join(dir, 'run.json'), join(dir, 'messages.jsonl')];
  for (const sub of ['steps', 'transcripts']) {
    if (existsSync(join(dir, sub))) files.push(...readdirSync(join(dir, sub)).map((name) => join(dir, sub, name)));
  }
  let last: number | null = null;
  for (const file of files) {
    try {
      last = Math.max(last ?? 0, statSync(file).mtimeMs);
    } catch {
      // Not there: nothing to read.
    }
  }
  return last === null ? null : Math.floor(last);
}

export function readResults(dataDir: string, suiteId: string, runId: string): Map<string, StepResult> {
  const dir = join(runDir(dataDir, suiteId, runId), 'steps');
  const results = new Map<string, StepResult>();
  if (!existsSync(dir)) return results;
  for (const name of readdirSync(dir).filter((item) => item.endsWith('.json'))) {
    const result = readJson(join(dir, name), RoutedResult);
    if (result && `${result.stepId}.json` === name) results.set(result.stepId, result);
  }
  return results;
}

export function saveResult(dataDir: string, suiteId: string, runId: string, result: RoutedResult): void {
  writeJsonAtomic(resultFile(dataDir, suiteId, runId, result.stepId), result);
}

export function removeResult(dataDir: string, suiteId: string, runId: string, stepId: string): void {
  rmSync(resultFile(dataDir, suiteId, runId, stepId), { force: true });
}

/** The step version of a solo run's or an action's one step, or the orchestrator's usage (M5b). */
export const oneStepVersion = (kind: 'task' | 'action' | 'orchestrator') => `one-step:${kind}`;

/** An orchestrator run's messages (M5b), one JSON line each, oldest first. */
const messagesFile = (dataDir: string, suiteId: string, runId: string) => join(runDir(dataDir, suiteId, runId), 'messages.jsonl');

export function readMessages(dataDir: string, suiteId: string, runId: string): RunMessage[] {
  const file = messagesFile(dataDir, suiteId, runId);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .flatMap((line) => {
      if (!line.trim()) return [];
      try {
        return [RunMessage.parse(JSON.parse(line))];
      } catch {
        console.error(`[orchestrator] Skipped a damaged line in ${file}.`);
        return [];
      }
    });
}

export function appendMessage(dataDir: string, suiteId: string, runId: string, message: RunMessage): void {
  const file = messagesFile(dataDir, suiteId, runId);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(message)}\n`, 'utf8');
}
