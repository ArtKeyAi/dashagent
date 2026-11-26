import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { collectionOfPath, isLogPath, ONE_STEP_ID, type OtherRun, type Pipeline, type RunRecord } from '@dashagent/pipeline';
import { DEFAULT_WORKFLOW, type AgentEvent } from '@dashagent/types';
import { noteAppWrite } from '../pipelines/edit/app-writes';
import { runLogFiles } from '../records/files';
import { runIsActive, type Live, type RunKit } from './kit';

/**
 * What a run's agents hear about the pipeline's other active runs (decision 2 after M5b): runs may overlap, so each
 * prompt carries a note built from these facts, read at the moment the prompt is built. Best-effort: files are the
 * finished steps' outputs plus the edits agents reported; collections are the run's own record logs.
 */

/** The other active runs of the record's pipeline, right now. */
export function otherRunsOf(kit: RunKit, record: RunRecord, pipeline: Pipeline | null): OtherRun[] {
  const others = [...kit.history.runsOf(record.pipelineId).values()].filter((other) => other.id !== record.id && runIsActive(kit.live, other));
  if (others.length === 0) return [];
  let folder: string | null = null;
  try {
    folder = kit.entry(record.pipelineId).folder;
  } catch {
    folder = null;
  }
  return others.sort((a, b) => a.number - b.number).map((other) => factsOf(kit, other, pipeline, folder));
}

function factsOf(kit: RunKit, other: RunRecord, pipeline: Pipeline | null, folder: string | null): OtherRun {
  const state = kit.live.get(other.id);
  const agentOf = (stepId: string) => other.plan.find((step) => step.id === stepId)?.agent ?? stepId;
  const working = [...(state?.active.keys() ?? [])].map((stepId) => {
    const agent = agentOf(stepId);
    return agent === ONE_STEP_ID.task ? 'its agent' : agent === ONE_STEP_ID.script ? 'its script' : agent;
  });
  if (working.length === 0 && state && other.runner === 'coordinator' && !other.gates.some((gate) => gate.state === 'pending')) {
    working.push(other.kind === 'task' || other.turns ? 'its orchestrator' : 'its coordinator');
  }
  const files = new Set<string>();
  for (const result of kit.history.resultsOf(other).values()) for (const path of result.outputs) files.add(path);
  for (const path of state?.touched ?? []) files.add(path);
  const collections = folder ? runLogFiles(folder, other.number, other.id).flatMap((path) => collectionOfPath(path) ?? []) : [];
  return {
    number: other.number,
    what: whatOf(other, pipeline),
    working: [...new Set(working)],
    waiting: other.status === 'waiting' || other.gates.some((gate) => gate.state === 'pending'),
    files: [...files].filter((path) => !isLogPath(path)),
    collections: [...new Set(collections)],
  };
}

function whatOf(run: RunRecord, pipeline: Pipeline | null): string {
  if (run.kind === 'task' && run.task) return `the task "${run.task.title}"`;
  if (run.kind === 'script' && run.script) return `the script ${run.script.path}`;
  if (run.workflow && run.workflow !== DEFAULT_WORKFLOW) {
    return `the workflow "${pipeline?.workflows.find((workflow) => workflow.id === run.workflow)?.title ?? run.workflow}"`;
  }
  return "the pipeline's default workflow";
}

/**
 * The files an agent event says it edits, relative to the folder: a permission request's paths, or a finished edit
 * tool's title when it names files that exist in the folder (Claude Code's is the path; Codex lists them with commas).
 */
export function editedPaths(event: AgentEvent, folder: string): string[] {
  let candidates: string[] = [];
  if (event.type === 'permission' && event.kind === 'edit') candidates = event.paths;
  else if (event.type === 'tool' && event.kind === 'edit' && event.status === 'done') candidates = event.title.split(', ');
  else return [];
  const checkExists = event.type === 'tool';
  return candidates.flatMap((candidate) => {
    const text = candidate.trim();
    if (!text || text.includes('\n')) return [];
    const full = resolve(folder, text);
    const inside = relative(folder, full);
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) return [];
    if (checkExists && !existsSync(full)) return [];
    return [inside.split(sep).join('/')];
  });
}

/**
 * Keeps what a session's agent edits on the run, for the other runs' notes. A finished edit is also the app's own
 * write (M6), so the chat's after-turn sweep leaves it alone.
 */
export function noteEdits(state: Live, event: AgentEvent, folder: string, pipelineId: string): void {
  const paths = editedPaths(event, folder);
  for (const path of paths) state.touched.add(path);
  if (event.type === 'tool' && paths.length > 0) noteAppWrite(pipelineId, paths);
}
