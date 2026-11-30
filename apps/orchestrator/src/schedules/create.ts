import { checkInputs, loadSuite, scheduleTargetHash, type Suite } from '@dashagent/suite';
import { DEFAULT_WORKFLOW, type ScheduleCreator, type ScheduleTarget } from '@dashagent/types';
import type { ServiceContext } from '../context';
import { currentSafety } from '../suites/safety';
import { shortId } from '../suites/store';
import { problemText } from '../runs/kit';
import { cronProblem, systemZone } from './cron';
import { allScheduleIds, updateSchedules, type StoredSchedule } from './store';

/** Making schedules, shared by `schedules.create` and the run sessions' `schedule_propose` tool (an agent's proposal). */

export async function loadTargetSuite(context: Pick<ServiceContext, 'call'>, suiteId: string): Promise<Suite> {
  const { folder } = await context.call('suites.get', { suiteId });
  const loaded = await loadSuite(folder);
  if (!loaded.ok) throw new Error(`This suite doesn't load: ${problemText(loaded.problems)}`);
  return loaded.suite;
}

/**
 * Checks a target against the suite as it is: a real workflow or action, valid inputs, a collection it has. Returns it
 * with the inputs as a run would take them, and the schedule's default title: the default workflow's is the suite's name.
 */
export function checkTarget(suite: Suite, target: ScheduleTarget): { target: ScheduleTarget; title: string } {
  const record = target.record ?? null;
  if (record && !suite.collections.some((collection) => collection.name === record.collection)) {
    throw new Error(`This suite has no collection "${record.collection}".`);
  }
  const inputsOf = (fields: Suite['inputs']) => {
    const checked = checkInputs(fields, target.inputs);
    if (!checked.ok) throw new Error(checked.problems.map((problem) => problem.message).join(' '));
    return checked.values;
  };
  if (target.kind === 'action') {
    const action = suite.actions.find((candidate) => candidate.name === target.name);
    if (!action) throw new Error(`This suite has no action "${target.name}".`);
    return { target: { kind: 'action', name: action.name, inputs: inputsOf(action.inputs), record }, title: action.title };
  }
  const workflow = suite.workflows.find((candidate) => candidate.id === target.workflow);
  if (!workflow) throw new Error(`This suite has no workflow "${target.workflow}".`);
  return { target: { workflow: workflow.id, inputs: inputsOf(workflow.inputs), record }, title: workflow.id === DEFAULT_WORKFLOW ? suite.name : workflow.title };
}

export function checkCron(cron: string, timezone: string): void {
  const problem = cronProblem(cron, timezone);
  if (problem) throw new Error(`That schedule doesn't work: ${problem}`);
}

/** What you pre-approve: the target's hash as the suite is now (null when its workflow or action is gone). */
export async function targetHash(suite: Suite, target: ScheduleTarget): Promise<string | null> {
  return scheduleTargetHash(suite, target, await currentSafety(suite));
}

export interface NewSchedule {
  suiteId: string;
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
  const suite = await loadTargetSuite(context, params.suiteId);
  const { target, title } = checkTarget(suite, params.target);
  const skip = yours && (params.skipApproval === true || params.approveAll === true);
  const taken = allScheduleIds(context.dataDir);
  const schedule: StoredSchedule = {
    id: shortId((id) => taken.has(id)),
    suiteId: params.suiteId,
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
    approvedHash: skip ? await targetHash(suite, target) : null,
    armedAt: now,
  };
  updateSchedules(context.dataDir, params.suiteId, (list) => [...list, schedule]);
  context.emit({ name: 'schedules.changed', payload: { suiteId: params.suiteId } });
  return schedule;
}
