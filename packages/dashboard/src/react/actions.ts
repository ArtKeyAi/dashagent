import type { EditJob, InputValues, PipelineChange, RecordLink, RecordRow, RunInfo, Schedule } from '@dashagent/types';
import type { SdkMethod, SdkParams, SdkResult } from '../protocol';
import { current } from './dashboard';

/**
 * The SDK's actions: plain async functions to call from event handlers. Each takes one options object (so later
 * versions can add options without breaking a dashboard) and rejects with a readable reason when the app refuses.
 */

const call = <M extends SdkMethod>(method: M, params: SdkParams<M>): Promise<SdkResult<M>> => current().call(method, params);

async function runCall<M extends SdkMethod>(method: M, params: SdkParams<M>): Promise<RunInfo> {
  const run = (await call(method, params)) as RunInfo;
  current().putRun(run);
  return run;
}

// ---- Runs --------------------------------------------------------------------------------------

/**
 * Runs a workflow: `workflow` names one of `usePipeline().data.workflows` (the `default` one when left out), and
 * `inputs` are checked against that workflow's inputs. `record` links the run to the data row its inputs came from
 * (`{ collection, id }`), so the row's history shows the run.
 */
export const startRun = (options: SdkParams<'runs.start'>) => runCall('runs.start', options);

export const stopRun = (options: SdkParams<'runs.stop'>) => runCall('runs.stop', options);

export const resumeRun = (options: SdkParams<'runs.resume'>) => runCall('runs.resume', options);

/** Undoes the pipeline's last run: puts back the files it changed. What it sent or published stays. */
export const undoLastRun = (options: SdkParams<'runs.undo'> = {}) => runCall('runs.undo', options);

/**
 * An ad-hoc task: `prompt` is the instruction. With `agents` (subagent names from `usePipeline().data.agents`, from
 * any workflow), an orchestrator agent runs it and hands work to them by message, up to `maxTurns` subagent turns
 * (20 by default). Without, the agent works alone. `inputs` and `record` work as in `startRun`. It's a run
 * (`kind: 'task'`), kept in history with its messages, cost and Undo.
 */
export const runTask = (options: SdkParams<'runs.task'>) => runCall('runs.task', options);

/** Runs a script under `scripts/` or `bin/` with the pipeline's keys: a run with one step (`kind: 'script'`). */
export const runScript = (options: SdkParams<'runs.script'>) => runCall('runs.script', options);

// ---- Approvals and feedback --------------------------------------------------------------------

/**
 * Approves or rejects an `approval` gate. Rejecting ends the run (stopped, "Rejected at …"). Money, publish, send and
 * delete gates can't be decided by a dashboard (refused): open the app's approval sheet with `showApproval` instead.
 */
export const decide = (options: SdkParams<'runs.decide'>) => runCall('runs.decide', options);

/** Opens the app's own approval sheet on a gate, where the user's click decides it. For money, publish, send and delete gates. */
export async function showApproval(options: SdkParams<'approvals.show'>): Promise<void> {
  await call('approvals.show', options);
}

/** Answers a step's permission or question request. */
export async function answer(options: SdkParams<'runs.answer'>): Promise<void> {
  await call('runs.answer', options);
}

/** What you thought of a run: approve, reject or comment. Kept with the run. */
export const feedback = ({ comment = null, ...options }: Omit<SdkParams<'runs.feedback'>, 'comment'> & { comment?: string | null }) =>
  runCall('runs.feedback', { ...options, comment });

/**
 * Records how a run turned out (M6): `values` sets the pipeline's `outcomes:` fields (null clears one). Kept on the
 * run and as the run's row of the `outcomes` collection, with history, by the dashboard.
 */
export async function recordOutcome(options: SdkParams<'outcomes.set'>): Promise<RunInfo> {
  const run = await runCall('outcomes.set', options);
  current().store.invalidate('records:outcomes');
  return run;
}

// ---- Schedules ---------------------------------------------------------------------------------

/**
 * Proposes a schedule (M6): `target.workflow` runs at the times `cron` gives (5 fields, such as `0 9 * * *` for every
 * day at 09:00), with `target.inputs` (checked like a run's) or a data row (`target.record`). It stays off until you
 * turn it on in the app, which asks you at once; a dashboard can't switch one on or skip its approvals.
 */
export async function proposeSchedule({
  target: { workflow, inputs = {}, record = null },
  ...options
}: Omit<SdkParams<'schedules.propose'>, 'target'> & { target: { workflow: string; inputs?: InputValues; record?: RecordLink | null } }): Promise<Schedule> {
  const schedule = await call('schedules.propose', { ...options, target: { workflow, inputs, record } });
  current().store.invalidate('schedules');
  return schedule;
}

/** Switches a schedule off. Only you switch it on again, in the app. */
export async function pauseSchedule(options: SdkParams<'schedules.pause'>): Promise<Schedule> {
  const schedule = await call('schedules.pause', options);
  current().store.invalidate('schedules');
  return schedule;
}

/** Removes a schedule this dashboard proposed (any other is refused: pause it instead). */
export async function removeSchedule(options: SdkParams<'schedules.remove'>): Promise<void> {
  await call('schedules.remove', options);
  current().store.invalidate('schedules');
}

// ---- Files -------------------------------------------------------------------------------------

/** A text file of the pipeline folder (UTF-8, cut at 5 MB). */
export const readFile = (options: SdkParams<'files.read'>) => call('files.read', options);

/** Writes a text file (folders are created). It's committed with the pipeline's next checkpoint. */
export async function writeFile(options: SdkParams<'files.write'>) {
  const file = await call('files.write', options);
  current().store.invalidate('files');
  return file;
}

/** Writes `data` as formatted JSON, for a dashboard's own data files (`data/<name>.json`). */
export const writeJsonFile = ({ path, data }: { path: string; data: unknown }) =>
  writeFile({ path, text: `${JSON.stringify(data, null, 2)}\n` });

export async function deleteFile(options: SdkParams<'files.delete'>): Promise<void> {
  await call('files.delete', options);
  current().store.invalidate('files');
}

/** Opens a file with the system's app for it. */
export async function openFile(options: SdkParams<'files.open'>): Promise<void> {
  await call('files.open', options);
}

/** Shows a file in Explorer, Finder or the file manager. */
export async function revealFile(options: SdkParams<'files.reveal'>): Promise<void> {
  await call('files.reveal', options);
}

// ---- Records -----------------------------------------------------------------------------------

/**
 * Creates or changes one row: `fields` are merged into it (null clears a field). In a keyed collection the key field
 * names the row, so `id` can be left out. The change is kept in the collection's history, by the dashboard.
 */
export async function upsertRecord(options: SdkParams<'records.upsert'>): Promise<RecordRow> {
  const row = await call('records.upsert', options);
  current().store.invalidate(`records:${options.collection}`);
  return row;
}

/** Deletes one row. Its history keeps the delete. */
export async function deleteRecord(options: SdkParams<'records.delete'>): Promise<void> {
  await call('records.delete', options);
  current().store.invalidate(`records:${options.collection}`);
}

// ---- Network -----------------------------------------------------------------------------------

/**
 * An HTTP request made by the app, not the frame: no CORS, and `keyHeaders` put the pipeline's keys into headers
 * (`{ header: 'Authorization', key: 'SEO_API_KEY', format: 'Bearer {key}' }`) without the key reaching the dashboard.
 */
export const netFetch = (options: SdkParams<'net.fetch'>) => call('net.fetch', options);

// ---- Parameters, changes and chat --------------------------------------------------------------

/** Saves parameter values. An agent then updates the instruction files that need it: watch it with `useJob`. */
export async function saveParameters(options: SdkParams<'parameters.save'>): Promise<EditJob> {
  const job = await call('parameters.save', options);
  current().setJob(job);
  return job;
}

/** Undoes a change the app made to the pipeline (`changeId`, from `useChanges`), or the latest one not undone. */
export async function undoChange(options: SdkParams<'changes.undo'> = {}): Promise<PipelineChange> {
  const change = await call('changes.undo', options);
  const { store } = current();
  store.invalidate('changes');
  store.invalidate('parameters');
  store.invalidate('files');
  store.invalidate('rules');
  return change;
}

/** Sends a message to the pipeline's chat agent, marked as coming from the dashboard. Its reply shows in `useChat`. */
export async function ask(options: SdkParams<'chat.send'>): Promise<void> {
  await call('chat.send', options);
}
