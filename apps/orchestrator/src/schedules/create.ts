import { checkInputs, loadPipeline, scheduleTargetHash, type Pipeline } from '@dashagent/pipeline';
import type { ScheduleCreator, ScheduleTarget } from '@dashagent/types';
import type { ServiceContext } from '../context';
import { currentSafety } from '../pipelines/safety';
import { shortId } from '../pipelines/store';
import { problemText } from '../runs/kit';
import { cronProblem, systemZone } from './cron';
import { allScheduleIds, updateSchedules, type StoredSchedule } from './store';

/** Making schedules, shared by `schedules.create` and the run sessions' `schedule_propose` tool (an agent's proposal). */

export async function loadTargetPipeline(context: Pick<ServiceContext, 'call'>, pipelineId: string): Promise<Pipeline> {
  const { folder } = await context.call('pipelines.get', { pipelineId });
  const loaded = await loadPipeline(folder);
  if (!loaded.ok) throw new Error(`This pipeline doesn't load: ${problemText(loaded.problems)}`);
  return loaded.pipeline;
}

/** Checks a target against the pipeline as it is: a real workflow, valid inputs, a collection it has. Returns it with the inputs as a run would take them. */
export function checkTarget(pipeline: Pipeline, target: ScheduleTarget): { target: ScheduleTarget; title: string } {
  const workflow = pipeline.workflows.find((candidate) => candidate.id === target.workflow);
  if (!workflow) throw new Error(`This pipeline has no workflow "${target.workflow}".`);
  const checked = checkInputs(workflow.inputs, target.inputs);
  if (!checked.ok) throw new Error(checked.problems.map((problem) => problem.message).join(' '));
  if (target.record && !pipeline.collections.some((collection) => collection.name === target.record?.collection)) {
    throw new Error(`This pipeline has no collection "${target.record.collection}".`);
  }
  return { target: { workflow: workflow.id, inputs: checked.values, record: target.record ?? null }, title: workflow.title };
}

export function checkCron(cron: string, timezone: string): void {
  const problem = cronProblem(cron, timezone);
  if (problem) throw new Error(`That schedule doesn't work: ${problem}`);
}

/** What you pre-approve: the target's hash as the pipeline is now (null when its workflow is gone). */
export async function targetHash(pipeline: Pipeline, target: ScheduleTarget): Promise<string | null> {
  return scheduleTargetHash(pipeline, target, await currentSafety(pipeline));
}

export interface NewSchedule {
  pipelineId: string;
  title?: string;
  target: ScheduleTarget;
  cron: string;
  timezone?: string;
  on?: boolean;
  skipApproval?: boolean;
  /** "Approve everything" for its runs; implies `skipApproval`, and yours only. */
  approveAll?: boolean;
}

/**
 * Saves a new schedule. Yours is on by default and may skip approval (or approve everything); a dashboard's or an
 * agent's is a proposal: off, pending your Turn on, never pre-approved.
 */
export async function addSchedule(context: Pick<ServiceContext, 'call' | 'emit' | 'dataDir'>, params: NewSchedule, createdBy: ScheduleCreator, now = Date.now()): Promise<StoredSchedule> {
  const yours = createdBy === 'you';
  const timezone = params.timezone ?? systemZone();
  checkCron(params.cron, timezone);
  const pipeline = await loadTargetPipeline(context, params.pipelineId);
  const { target, title } = checkTarget(pipeline, params.target);
  const skip = yours && (params.skipApproval === true || params.approveAll === true);
  const taken = allScheduleIds(context.dataDir);
  const schedule: StoredSchedule = {
    id: shortId((id) => taken.has(id)),
    pipelineId: params.pipelineId,
    title: params.title?.trim() || title,
    target,
    cron: params.cron.trim(),
    timezone,
    on: yours ? (params.on ?? true) : false,
    preApproved: skip,
    ...(skip && params.approveAll === true ? { approveAll: true } : {}),
    preApprovalPaused: false,
    createdBy,
    proposal: yours ? null : 'pending',
    createdAt: now,
    lastFireAt: null,
    lastRunId: null,
    problem: null,
    events: [],
    approvedHash: skip ? await targetHash(pipeline, target) : null,
    armedAt: now,
  };
  updateSchedules(context.dataDir, params.pipelineId, (list) => [...list, schedule]);
  context.emit({ name: 'schedules.changed', payload: { pipelineId: params.pipelineId } });
  return schedule;
}
