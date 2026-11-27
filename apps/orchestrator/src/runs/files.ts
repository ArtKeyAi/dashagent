import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RunRecord, StepResult, type UsageSample } from '@dashagent/pipeline';
import { RouteInfo, RunMessage } from '@dashagent/types';
import type { z } from 'zod';

/**
 * Runs on disk, in app data: `<data>/runs/<pipelineId>/<runId>/run.json`, and one
 * `steps/<stepId>.json` per finished step. Files are read back through their schemas; a damaged
 * one is reported in the log and skipped.
 */

/** M6b: a step's result with where it ran and why (the agent, the model, the reason), shown as `RunStep.route`. */
export const RoutedResult = StepResult.extend({ route: RouteInfo.nullable().optional() });
export type RoutedResult = z.infer<typeof RoutedResult>;

export const runDir = (dataDir: string, pipelineId: string, runId: string) => join(dataDir, 'runs', pipelineId, runId);
const resultFile = (dataDir: string, pipelineId: string, runId: string, stepId: string) =>
  join(runDir(dataDir, pipelineId, runId), 'steps', `${stepId}.json`);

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

export function readRuns(dataDir: string, pipelineId: string): RunRecord[] {
  return subfolders(join(dataDir, 'runs', pipelineId)).flatMap((runId) => {
    const file = join(runDir(dataDir, pipelineId, runId), 'run.json');
    if (!existsSync(file)) return [];
    const record = readJson(file, RunRecord);
    return record && record.id === runId && record.pipelineId === pipelineId ? [record] : [];
  });
}

export function saveRun(dataDir: string, record: RunRecord): void {
  writeJsonAtomic(join(runDir(dataDir, record.pipelineId, record.id), 'run.json'), record);
}

export function readResults(dataDir: string, pipelineId: string, runId: string): Map<string, StepResult> {
  const dir = join(runDir(dataDir, pipelineId, runId), 'steps');
  const results = new Map<string, StepResult>();
  if (!existsSync(dir)) return results;
  for (const name of readdirSync(dir).filter((item) => item.endsWith('.json'))) {
    const result = readJson(join(dir, name), RoutedResult);
    if (result && `${result.stepId}.json` === name) results.set(result.stepId, result);
  }
  return results;
}

export function saveResult(dataDir: string, pipelineId: string, runId: string, result: RoutedResult): void {
  writeJsonAtomic(resultFile(dataDir, pipelineId, runId, result.stepId), result);
}

export function removeResult(dataDir: string, pipelineId: string, runId: string, stepId: string): void {
  rmSync(resultFile(dataDir, pipelineId, runId, stepId), { force: true });
}

/** The step version of a task's or a script's one step (M5), or the orchestrator's usage (M5b). Estimates don't learn from them. */
export const oneStepVersion = (kind: 'task' | 'script' | 'orchestrator') => `one-step:${kind}`;

/** A task's or free workflow's messages (M5b), one JSON line each, oldest first. */
const messagesFile = (dataDir: string, pipelineId: string, runId: string) => join(runDir(dataDir, pipelineId, runId), 'messages.jsonl');

export function readMessages(dataDir: string, pipelineId: string, runId: string): RunMessage[] {
  const file = messagesFile(dataDir, pipelineId, runId);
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

export function appendMessage(dataDir: string, pipelineId: string, runId: string, message: RunMessage): void {
  const file = messagesFile(dataDir, pipelineId, runId);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(message)}\n`, 'utf8');
}

/** Every ok step in the history, removed pipelines included: what estimates learn from. */
export function readSamples(dataDir: string): UsageSample[] {
  const root = join(dataDir, 'runs');
  return subfolders(root).flatMap((pipelineId) =>
    subfolders(join(root, pipelineId)).flatMap((runId) =>
      [...readResults(dataDir, pipelineId, runId).values()]
        .filter((result) => result.ok && !result.stepVersion.startsWith('one-step:'))
        .map((result) => sample(pipelineId, result)),
    ),
  );
}

export function sample(pipelineId: string, result: StepResult): UsageSample {
  const { stepId, stepVersion, agentId, model, usage, endedAt } = result;
  return { pipelineId, stepId, stepVersion, agentId, model, usage, endedAt };
}
