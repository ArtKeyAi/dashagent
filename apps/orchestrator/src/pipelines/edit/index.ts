import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathProblem } from '@dashagent/dashboard/check';
import { applyOps, loadPipeline, MANIFEST_FILE, pathsToRead, type TaskSource } from '@dashagent/pipeline';
import type { EditOp, EditResult, PendingReview, Schedule } from '@dashagent/types';
import { changeDiff } from '../../changes';
import type { CallOrigin, ServiceContext } from '../../context';
import { fileBytes } from '../../dashboards/edits/staging';
import type { HandlerGroup } from '../../handlers';
import { openCheckpoints } from '../checkpoints';
import { pinSafety } from '../safety';
import { applyWrites, checkWrites, confirmList, EDIT_JOB_BUSY, editJobRunning, oneAtATime, safetyNote } from './apply';
import { agentDetail, editableFiles, readEditableFile } from './files';
import { createReview, decideReview, findReview, listReviews, reviewDiff, reviewFiles } from './reviews';

/**
 * Editing without the chat, and chat reviews (M6 task 5). `pipelines.edit` applies typed ops (`@dashagent/pipeline`'s
 * `applyOps`) to a staged copy that must load, then by who asked:
 * - the app: saved as one change you can undo; a change to safety settings or to a pre-approved schedule's target first
 *   returns `needsConfirm`, and the confirmed save re-pins the safety settings (the app's click is D10's confirm);
 * - the chat: never applied, parked as a review for Keep or Discard (Keep never re-pins);
 * - a dashboard: refused.
 */
export type EditingMethods =
  | 'pipelines.edit'
  | 'pipelines.files'
  | 'pipelines.readFile'
  | 'pipelines.agent'
  | 'pipelines.changeDiff'
  | 'pipelines.reviews'
  | 'pipelines.reviewDiff'
  | 'pipelines.review';

const SUMMARY_LIMIT = 300;
const summaryOf = (lines: string[]) => {
  const text = lines.join('; ');
  return text.length > SUMMARY_LIMIT ? `${text.slice(0, SUMMARY_LIMIT - 1)}…` : text;
};

const NOTHING = { status: 'refused', problems: [{ file: '.', line: null, message: 'This edit changes nothing.' }] } as const satisfies EditResult;

export function createEditingService(context: ServiceContext): HandlerGroup<EditingMethods> & { closeAll(): Promise<void> } {
  const { dataDir } = context;
  // Staged copies left by an orchestrator that stopped mid-edit. Edits wait for this.
  const cleared = rm(join(dataDir, 'staging'), { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  const detail = (pipelineId: string) => context.call('pipelines.get', { pipelineId });
  const collectionsOf = (declares: { collections?: Array<{ name: string }> }) => (declares.collections ?? []).map((collection) => collection.name);

  /** The app reads the pipeline again (and dashboards in use rebuild) after an applied write. */
  function emitPipelines(): void {
    context
      .call('pipelines.list', {})
      .then((pipelines) => context.emit({ name: 'pipelines.changed', payload: pipelines }))
      .catch((error: unknown) => console.error(`[orchestrator] Couldn't list the pipelines: ${(error as Error).message}`));
  }

  /** Schedules whose Skip approval is on and in force. The schedules service may not be there yet: then none. */
  async function preApproved(pipelineId: string): Promise<Schedule[]> {
    try {
      return (await context.call('schedules.list', { pipelineId })).filter((schedule) => schedule.preApproved && !schedule.preApprovalPaused);
    } catch {
      return [];
    }
  }

  /** `workflow.fromTask`'s runs: tasks of this pipeline only. */
  async function tasksOf(pipelineId: string, ops: EditOp[]): Promise<Map<string, TaskSource>> {
    const tasks = new Map<string, TaskSource>();
    for (const op of ops) {
      if (op.op !== 'workflow.fromTask') continue;
      const run = await context.call('runs.get', { runId: op.runId }).catch(() => null);
      if (run?.pipelineId !== pipelineId || !run.task) continue;
      const { title, instruction, agents, tier, maxTurns } = run.task;
      tasks.set(op.runId, { title, instruction, agents, tier, maxTurns, inputs: run.inputs });
    }
    return tasks;
  }

  async function edit(
    { pipelineId, ops, confirmSafety, summary }: { pipelineId: string; ops: EditOp[]; confirmSafety?: boolean; summary?: string },
    origin?: CallOrigin,
  ): Promise<EditResult> {
    if (origin && origin.by !== 'host' && origin.by !== 'chat') throw new Error("A dashboard can't edit the pipeline. Use the editor, or ask in the chat.");
    const fromChat = origin?.by === 'chat';
    const pipeline = await detail(pipelineId);
    const folder = pipeline.folder;
    const tasks = await tasksOf(pipelineId, ops);
    await cleared;
    return oneAtATime(pipelineId, async () => {
      if (!fromChat && editJobRunning(dataDir, pipelineId)) throw new Error(EDIT_JOB_BUSY);
      const text = (path: string) => fileBytes(folder, path)?.toString('utf8') ?? null;
      const manifestText = text(MANIFEST_FILE);
      const outcome = applyOps(
        { manifestText, files: new Map(pathsToRead(ops).map((path) => [path, text(path)])), tasks },
        ops,
        { pathProblem: (path) => pathProblem(path, 'write') },
      );
      if (!outcome.ok) return { status: 'refused', problems: outcome.problems };
      const writes = new Map<string, Buffer | null>();
      if (outcome.manifestText !== manifestText) writes.set(MANIFEST_FILE, outcome.manifestText === null ? null : Buffer.from(outcome.manifestText, 'utf8'));
      for (const [path, written] of outcome.writes) writes.set(path, written === null ? null : Buffer.from(written, 'utf8'));
      // A renamed file moves byte for byte: its text was read as UTF-8, which would rewrite a binary or Latin-1 file.
      for (const op of ops) {
        if (op.op !== 'file.rename') continue;
        const [from, to] = [op.from, op.to].map((path) => path.replaceAll('\\', '/')) as [string, string];
        const bytes = fileBytes(folder, from);
        if (bytes && outcome.writes.get(to) === bytes.toString('utf8')) writes.set(to, bytes);
      }
      const checked = await checkWrites(dataDir, pipelineId, folder, writes, fromChat ? [] : await preApproved(pipelineId));
      if (checked.problems.length > 0) return { status: 'refused', problems: checked.problems };
      if (checked.files.length === 0) return NOTHING;
      const said = summary?.trim() || summaryOf(outcome.lines);

      if (fromChat) {
        return { status: 'review', review: createReview(context, { pipelineId, source: 'edit', summary: said, safety: checked.safety, files: checked.files }) };
      }
      // An edit that only puts the settings back as pinned has nothing to confirm.
      const toConfirm = confirmList(dataDir, pipelineId, checked);
      if ((toConfirm.length > 0 || checked.schedules.length > 0) && !confirmSafety) {
        return { status: 'needsConfirm', safety: toConfirm, schedules: checked.schedules };
      }
      const kind = ops.every((op) => op.op === 'rules.set') ? 'rules' : 'edit';
      const change = await applyWrites(context, pipelineId, folder, checked.files, { kind, by: 'you', summary: said });
      if (!change) return NOTHING;
      // The app's save confirm is the user's click on the new settings (D10). Only this edit's own change re-pins.
      if (confirmSafety && checked.safety.length > 0) {
        const loaded = await loadPipeline(folder);
        if (loaded.ok) await pinSafety(dataDir, pipelineId, loaded.pipeline);
      }
      emitPipelines();
      return { status: 'applied', change };
    });
  }

  async function review({ reviewId, keep }: { reviewId: string; keep: boolean }, origin?: CallOrigin): Promise<PendingReview> {
    if (origin && origin.by !== 'host' && origin.by !== 'chat') throw new Error("A dashboard can't keep or discard a chat edit.");
    const found = findReview(dataDir, reviewId);
    if (!found) throw new Error(`There is no review ${reviewId}.`);
    const { pipelineId } = found;
    await cleared;
    return oneAtATime(pipelineId, async () => {
      const current = findReview(dataDir, reviewId)!;
      if (current.state !== 'pending') throw new Error(`This edit was ${current.state} already.`);
      if (!keep) return decideReview(context, current, 'discarded', null);
      if (editJobRunning(dataDir, pipelineId)) throw new Error(EDIT_JOB_BUSY);
      const { folder } = await detail(pipelineId);
      const files = reviewFiles(dataDir, current);
      const moved = files.filter((file) => {
        const now = fileBytes(folder, file.path);
        return now === null ? file.before !== null : file.before === null || !now.equals(file.before);
      });
      if (moved.length > 0) {
        throw new Error(`${moved.map((file) => file.path).join(', ')} changed since this edit was made, so it can't be kept as it is. Discard it, and ask for it again.`);
      }
      const checked = await checkWrites(dataDir, pipelineId, folder, new Map(files.map((file) => [file.path, file.after])));
      if (checked.problems.length > 0) {
        const lines = checked.problems.map((problem) => `${problem.file}${problem.line ? `:${problem.line}` : ''}: ${problem.message}`);
        throw new Error(`With this edit the pipeline doesn't load, so nothing was kept: ${lines.join(' ')}`);
      }
      // Never re-pins: a safety change still waits for "Safety settings changed" in the app.
      const change = await applyWrites(context, pipelineId, folder, checked.files, { kind: 'chat', by: 'chat', summary: `${current.summary}${safetyNote(checked.safety)}` });
      emitPipelines();
      return decideReview(context, current, 'kept', change?.id ?? null);
    });
  }

  return {
    'pipelines.edit': edit,
    async 'pipelines.files'({ pipelineId }) {
      const pipeline = await detail(pipelineId);
      return editableFiles(pipeline.folder, collectionsOf(pipeline.declares));
    },
    async 'pipelines.readFile'({ pipelineId, path }) {
      const pipeline = await detail(pipelineId);
      return readEditableFile(pipeline.folder, path, collectionsOf(pipeline.declares));
    },
    async 'pipelines.agent'({ pipelineId, name }) {
      return agentDetail((await detail(pipelineId)).folder, name);
    },
    async 'pipelines.changeDiff'({ pipelineId, changeId }) {
      const { folder } = await detail(pipelineId);
      return changeDiff(context.dataDir, pipelineId, changeId, openCheckpoints({ dataDir: context.dataDir, pipelineId, folder }));
    },
    async 'pipelines.reviews'({ pipelineId }) {
      await detail(pipelineId);
      return listReviews(dataDir, pipelineId);
    },
    async 'pipelines.reviewDiff'({ reviewId }) {
      const found = findReview(dataDir, reviewId);
      if (!found) throw new Error(`There is no review ${reviewId}.`);
      return reviewDiff(dataDir, found);
    },
    'pipelines.review': review,
    closeAll: async () => {},
  };
}
