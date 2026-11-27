import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fireable, MERGES_KEPT, outdateSignals, recordKeys, retryable, setStatus, shapeOf, strippable, stripSuggested, type Detected, type KeyStatus, type SuggestState } from '@dashagent/pipeline';
import type { EventOf, OrchestratorEvents, PipelineDetail, RunStatus, Suggestion } from '@dashagent/types';
import { fileDiff, readChanges } from '../changes';
import type { CallOrigin, ServiceContext } from '../context';
import { EditStopped } from '../dashboards/edits/session';
import { fileBytes } from '../dashboards/edits/staging';
import type { HandlerGroup } from '../handlers';
import { onRuleMerged } from '../learning';
import { applyWrites, EDIT_JOB_BUSY, editJobRunning, oneAtATime } from '../pipelines/edit/apply';
import { changedFiles } from '../pipelines/edit/reviews';
import { shortId } from '../pipelines/store';
import { checkDraft, dashboardHash, rebaseFiles } from './draft';
import { gatherSignals } from './gather';
import { jobsDir, runSuggestionJob, type JobResult } from './job';
import { revisionPrompt, suggestionPrompt } from './prompt';
import {
  listStored,
  pruneDecided,
  readDraft,
  readShape,
  readState,
  readSuggestion,
  removeBuild,
  saveBuild,
  saveDraft,
  saveShape,
  saveState,
  saveSuggestion,
  suggestionDir,
  findSuggestion,
  view,
  type DraftFile,
  type StoredSuggestion,
} from './store';

/**
 * Suggested dashboard updates (M6b). Code notices signals at fixed points (a change in the history, an update from
 * source, a run's end, a merged rule, the app's start), gathers for a while after the last one, and only then runs
 * one suggestion job per pipeline, when no edit job of yours is working. The job drafts a change to `dashboard/**` on
 * a copy, or judges none worth it. A draft waits as a pending suggestion: the dashboard runs it with the new parts
 * marked, and you Accept (one change with undo), Discard or Adjust it in the chat. Drafts follow the dashboard: when
 * `dashboard/**` changes, each pending one is merged onto it again, or turns outdated.
 *
 * The job is never one of your edit jobs: it has its own lock, no job file and no request box, it always yields (your
 * edit, Create, parameter save, editor save, Keep, undo or a run's checkpoint stops it, and its signals queue again),
 * and an app that closes mid-job drops it silently.
 */

export type SuggestionMethods = 'suggestions.list' | 'suggestions.diff' | 'suggestions.accept' | 'suggestions.discard' | 'suggestions.fail' | 'suggestions.revise';

/** How long signals gather after the last event; when the start-up look happens. Tests shorten them. */
export const suggestionTiming = {
  gatherMs: 2 * 60_000,
  startMs: 15_000,
  /** After a job fails (not a stop), the pipeline gets no new job for this long, so a broken agent burns no prompts. */
  failureCooldownMs: 30 * 60_000,
};
/** The most signals one job gets. */
const MAX_SIGNALS = 6;
/** Decided suggestions `suggestions.list` returns after the pending ones. */
const DECIDED_LISTED = 10;
const ENDED = new Set<RunStatus>(['completed', 'failed', 'stopped', 'undone']);

export const ONLY_YOU_SUGGESTION =
  "Only you decide on a suggested update, in the app or in your own words in the chat: a dashboard's message can't. Use the bar on the dashboard or the suggestion's card.";
const refused = (origin?: CallOrigin) => origin?.by === 'dashboard' || origin?.by === 'schedule' || origin?.fromDashboard === true;

/** The running services' "yield now", by data folder: the edit engine calls it as your edit or undo starts. */
const yielders = new Map<string, (pipelineId: string) => void>();

/** Stops the pipeline's suggestion job at once, without waiting for it: your edit job or undo is starting. */
export function yieldSuggestions(dataDir: string, pipelineId: string): void {
  yielders.get(dataDir)?.(pipelineId);
}

interface Running {
  kind: 'suggest' | 'revise';
  abort: AbortController;
  done: Promise<void>;
}

type JobKind = { kind: 'suggest'; found: Detected[] } | { kind: 'revise'; suggestion: StoredSuggestion; request: string; draft: DraftFile[] };

const same = (a: Buffer | null, b: Buffer | null) => (a === null ? b === null : b !== null && a.equals(b));
const problemText = (problems: Array<{ file: string; line: number | null; message: string }>) =>
  problems.map((problem) => `${problem.file}${problem.line ? `:${problem.line}` : ''}: ${problem.message}`).join(' ');

export function createSuggestionService(
  context: ServiceContext,
  { now = Date.now }: { now?: () => number } = {},
): HandlerGroup<SuggestionMethods> & { closeAll(): Promise<void> } {
  const { dataDir } = context;
  const running = new Map<string, Running>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const cooldown = new Map<string, number>();
  const runs = new Map<string, RunStatus>();
  const queues = new Map<string, Promise<unknown>>();
  const following = new Set<string>();
  let closing = false;
  // Copies a closed app left mid-job. No job runs yet, so all of them are stale.
  const cleared = rm(jobsDir(dataDir), { recursive: true, force: true, maxRetries: 3 }).catch(() => {});

  /** One change at a time to a pipeline's suggestions (a new draft, a rebase, Accept, Discard). */
  function serial<T>(pipelineId: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(pipelineId) ?? Promise.resolve()).then(task);
    queues.set(pipelineId, run.catch(() => undefined));
    return run;
  }

  const changed = (pipelineId: string) => context.emit({ name: 'suggestions.changed', payload: { pipelineId } });
  const detail = (pipelineId: string) => context.call('pipelines.get', { pipelineId });

  function updateState(pipelineId: string, change: (state: SuggestState) => SuggestState): void {
    try {
      saveState(dataDir, pipelineId, change(readState(dataDir, pipelineId)));
    } catch (error) {
      console.error(`[orchestrator] Couldn't save the suggestions of ${pipelineId}: ${(error as Error).message}`);
    }
  }
  const setKeys = (pipelineId: string, suggestion: Pick<Suggestion, 'signals'>, status: KeyStatus) =>
    updateState(pipelineId, (state) => ({ ...state, keys: setStatus(state.keys, suggestion.signals.map((signal) => signal.key), status, now()) }));

  function emitPipelines(): void {
    context
      .call('pipelines.list', {})
      .then((pipelines) => context.emit({ name: 'pipelines.changed', payload: pipelines }))
      .catch((error: unknown) => console.error(`[orchestrator] Couldn't list the pipelines: ${(error as Error).message}`));
  }

  // ---- When to look, and the job ----------------------------------------------------------------

  /** Gathers: the look happens `gatherMs` after the last event. */
  function arm(pipelineId: string): void {
    if (closing) return;
    clearTimeout(timers.get(pipelineId));
    const timer = setTimeout(() => {
      timers.delete(pipelineId);
      void look(pipelineId).catch((error: unknown) => console.error(`[orchestrator] Couldn't look for suggestions in ${pipelineId}: ${(error as Error).message}`));
    }, suggestionTiming.gatherMs);
    timer.unref?.();
    timers.set(pipelineId, timer);
  }

  /** Stops the pipeline's signal job, if one is working. Never waits; a revision you asked for goes on. */
  function yieldJob(pipelineId: string): void {
    const job = running.get(pipelineId);
    if (job?.kind === 'suggest') job.abort.abort();
  }

  const busy = (pipelineId: string) => closing || running.has(pipelineId) || editJobRunning(dataDir, pipelineId);

  /** Runs the detectors, and a job for the signals that may fire, unless something else is working. */
  async function look(pipelineId: string): Promise<void> {
    if (busy(pipelineId)) {
      // Your edit job's end is an event of its own; a suggestion job's end needs nothing new looked at.
      if (!closing && editJobRunning(dataDir, pipelineId)) arm(pipelineId);
      return;
    }
    if ((cooldown.get(pipelineId) ?? 0) > now()) return;
    const pipeline = await detail(pipelineId).catch(() => null);
    if (!pipeline) return;
    const state = readState(dataDir, pipelineId);
    // What code finds now, then an outdated suggestion's signals waiting for their one retry.
    const found = [...(await gatherSignals(context, pipeline, state, now())), ...retryable(state)];
    // A key a waiting suggestion holds waits for that suggestion's end.
    const held = new Set(listStored(dataDir, pipelineId).flatMap((item) => (item.state === 'pending' ? item.signals.map((signal) => signal.key) : [])));
    const fresh = fireable(found, state.keys)
      .filter((item) => !held.has(item.signal.key))
      .slice(0, MAX_SIGNALS);
    if (fresh.length === 0 || busy(pipelineId)) return;
    start(pipeline, { kind: 'suggest', found: fresh });
  }

  function start(pipeline: PipelineDetail, job: JobKind): Running {
    const pipelineId = pipeline.id;
    const abort = new AbortController();
    const prompt =
      job.kind === 'suggest'
        ? suggestionPrompt({ detail: pipeline, signals: job.found.map((item) => item.signal) })
        : revisionPrompt({ detail: pipeline, suggestion: job.suggestion, request: job.request });
    const entry: Running = { kind: job.kind, abort, done: Promise.resolve() };
    running.set(pipelineId, entry);
    entry.done = (async () => {
      try {
        await cleared;
        const result = await runSuggestionJob({ context, detail: pipeline, jobId: shortId(), prompt, signal: abort.signal, ...(job.kind === 'revise' ? { draft: job.draft } : {}) });
        if (abort.signal.aborted) throw new EditStopped('The suggestion job was stopped.');
        if (job.kind === 'suggest') {
          await serial(pipelineId, () => finishSuggestion(pipeline, job.found, result));
          // Looks skipped while it worked, and signals past the cap, get their turn.
          arm(pipelineId);
        } else await serial(pipelineId, () => finishRevision(pipeline, job.suggestion.id, result));
      } catch (error) {
        const stopped = error instanceof EditStopped || abort.signal.aborted;
        if (job.kind === 'revise') {
          await serial(pipelineId, async () => endRevision(pipelineId, job.suggestion.id, stopped ? 'The adjustment was stopped.' : (error as Error).message));
        } else if (!stopped) {
          // Its signals stay unrecorded, so they fire again after the cooldown.
          cooldown.set(pipelineId, now() + suggestionTiming.failureCooldownMs);
          console.error(`[orchestrator] A suggestion job for ${pipelineId} failed: ${(error as Error).message}`);
        } else {
          // Yielded: dropped silently. Its signals weren't recorded, so they queue again.
          arm(pipelineId);
        }
      } finally {
        if (running.get(pipelineId) === entry) running.delete(pipelineId);
      }
    })().catch((error: unknown) => console.error(`[orchestrator] A suggestion job for ${pipelineId} couldn't end cleanly: ${(error as Error).message}`));
    return entry;
  }

  async function finishSuggestion(pipeline: PipelineDetail, found: Detected[], result: JobResult): Promise<void> {
    const pipelineId = pipeline.id;
    // The signals are recorded, so none of them waits for a retry any more.
    const record = (status: KeyStatus) =>
      updateState(pipelineId, (state) => ({
        ...state,
        keys: recordKeys(state.keys, found, status, now()),
        retry: state.retry.filter((item) => !found.some((other) => other.signal.key === item.signal.key)),
      }));
    if ('none' in result) {
      record('none');
      return;
    }
    const at = now();
    const suggestion: StoredSuggestion = {
      id: shortId((id) => existsSync(suggestionDir(dataDir, pipelineId, id))),
      pipelineId,
      title: result.title,
      why: result.why,
      saves: result.saves,
      signals: found.map((item) => item.signal),
      state: 'pending',
      revision: 1,
      revising: false,
      files: result.files.map(({ path, change }) => ({ path, change })),
      buildId: result.buildId,
      route: result.route,
      createdAt: at,
      updatedAt: at,
      changeId: null,
      error: null,
      over: result.over,
    };
    saveDraft(dataDir, suggestion, result.files);
    saveBuild(dataDir, suggestion, result.script);
    saveSuggestion(dataDir, suggestion);
    record('suggested');
    changed(pipelineId);
    // The dashboard may have changed while the agent worked: the draft follows it now.
    await follow(pipeline.folder, suggestion);
  }

  async function finishRevision(pipeline: PipelineDetail, suggestionId: string, result: JobResult): Promise<void> {
    const current = readSuggestion(dataDir, pipeline.id, suggestionId);
    if (!current || current.state !== 'pending') return;
    if ('none' in result) {
      saveSuggestion(dataDir, { ...current, revising: false, error: `Not adjusted: ${result.none}`, updatedAt: now() });
      changed(pipeline.id);
      return;
    }
    const revised: StoredSuggestion = {
      ...current,
      title: result.title,
      why: result.why,
      saves: result.saves,
      files: result.files.map(({ path, change }) => ({ path, change })),
      buildId: result.buildId,
      route: result.route,
      over: result.over,
      revision: current.revision + 1,
      revising: false,
      error: null,
      updatedAt: now(),
    };
    saveDraft(dataDir, revised, result.files);
    saveBuild(dataDir, revised, result.script);
    saveSuggestion(dataDir, revised);
    changed(pipeline.id);
    await follow(pipeline.folder, revised);
  }

  function endRevision(pipelineId: string, suggestionId: string, error: string): void {
    const current = readSuggestion(dataDir, pipelineId, suggestionId);
    if (!current || !current.revising) return;
    saveSuggestion(dataDir, { ...current, revising: false, error, updatedAt: now() });
    changed(pipelineId);
  }

  // ---- Drafts follow the dashboard --------------------------------------------------------------

  /** Marks a suggestion outdated; its signals fire once more, for a fresh draft. */
  function outdate(suggestion: StoredSuggestion, error: string): StoredSuggestion {
    const outdated: StoredSuggestion = { ...suggestion, state: 'outdated', error, updatedAt: now() };
    removeBuild(dataDir, outdated);
    saveSuggestion(dataDir, outdated);
    updateState(outdated.pipelineId, (state) => outdateSignals(state, outdated.signals, now()));
    changed(outdated.pipelineId);
    arm(outdated.pipelineId);
    return outdated;
  }

  /**
   * Moves a pending draft onto the dashboard as it is now: a three-way merge per file, then a build and type check.
   * Clean: it stays pending over the new dashboard. A clash or a failed check: outdated. Call inside `serial`.
   */
  async function follow(folder: string, suggestion: StoredSuggestion): Promise<StoredSuggestion> {
    const hash = dashboardHash(folder);
    const files = readDraft(dataDir, suggestion);
    if (suggestion.over === hash && files.every((file) => same(fileBytes(folder, file.path), file.base))) return suggestion;
    const scratch = join(jobsDir(dataDir), `follow-${suggestion.id}`);
    try {
      const rebased = await rebaseFiles(dataDir, folder, files, join(scratch, 'merge'));
      if (rebased.clashes.length > 0) return outdate(suggestion, `Your dashboard changed in ways that clash with it (${rebased.clashes.join(', ')}).`);
      if (rebased.files.length === 0) return outdate(suggestion, 'Your dashboard has this change already.');
      const checked = await checkDraft(folder, rebased.files, join(scratch, 'check'));
      if (checked.problems.length > 0 || checked.script === null) {
        return outdate(suggestion, `With your dashboard's latest edits, the draft doesn't pass the checks: ${problemText(checked.problems)}`);
      }
      const next: StoredSuggestion = {
        ...suggestion,
        files: rebased.files.map(({ path, change }) => ({ path, change })),
        over: hash,
        buildId: checked.hash ?? suggestion.buildId,
        updatedAt: now(),
      };
      saveDraft(dataDir, next, rebased.files);
      saveBuild(dataDir, next, checked.script);
      saveSuggestion(dataDir, next);
      changed(next.pipelineId);
      return next;
    } finally {
      await rm(scratch, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }

  /**
   * After a change to the pipeline: a Create or a dashboard change snapshots the shape it was made for, and every
   * pending draft follows the dashboard. Queued once per pipeline.
   */
  function followDashboard(pipelineId: string): void {
    if (closing || following.has(pipelineId)) return;
    following.add(pipelineId);
    void serial(pipelineId, async () => {
      following.delete(pipelineId);
      const pipeline = await detail(pipelineId).catch(() => null);
      if (!pipeline) return;
      const latest = readChanges(dataDir, pipelineId).findLast((change) => !change.undone);
      if (latest && (latest.kind === 'create' || latest.kind === 'dashboard') && latest.at > (readShape(dataDir, pipelineId)?.at ?? 0)) {
        saveShape(dataDir, pipelineId, shapeOf(pipeline), latest.at);
      }
      for (const suggestion of listStored(dataDir, pipelineId).filter((item) => item.state === 'pending' && !item.revising)) {
        await follow(pipeline.folder, suggestion);
      }
    }).catch((error: unknown) => console.error(`[orchestrator] Couldn't move the suggestions of ${pipelineId} onto the dashboard: ${(error as Error).message}`));
  }

  // ---- Events -----------------------------------------------------------------------------------

  const offMerges = onRuleMerged(context, ({ pipelineId, rule, merged, at }) => {
    updateState(pipelineId, (state) => ({ ...state, merges: [...state.merges, { rule, merged, at }].slice(-MERGES_KEPT) }));
    arm(pipelineId);
  });

  /** Whether the pipeline's history got a change or an undo since last seen (a chat review parked or decided doesn't count). */
  const histories = new Map<string, string>();
  function historyMoved(pipelineId: string): boolean {
    const changes = readChanges(dataDir, pipelineId);
    const mark = `${changes.length}:${changes.at(-1)?.id ?? ''}:${changes.filter((change) => change.undone).length}`;
    const moved = histories.get(pipelineId) !== mark;
    histories.set(pipelineId, mark);
    return moved;
  }

  const off = context.on((event) => {
    if (closing) return;
    try {
      onEvent(event);
    } catch (error) {
      console.error(`[orchestrator] The suggestions couldn't read an event: ${(error as Error).message}`);
    }
  });

  function onEvent(event: EventOf<OrchestratorEvents>): void {
    switch (event.name) {
      // Your edit, Keep, an editor save, an undo, a rule, a dashboard's own writes: the job yields, drafts follow.
      case 'history.changed': {
        const { pipelineId } = event.payload;
        if (historyMoved(pipelineId)) {
          yieldJob(pipelineId);
          followDashboard(pipelineId);
        }
        arm(pipelineId);
        return;
      }
      case 'runs.event': {
        if (event.payload.event.type !== 'run') return;
        const { run } = event.payload.event;
        const before = runs.get(run.id);
        const ended = ENDED.has(run.status);
        if (ended) runs.delete(run.id);
        else runs.set(run.id, run.status);
        // A run checkpoints as it starts and as it ends: the job yields to both. Its end is a look point, since a
        // run's agent may have changed pipeline.yaml or dashboard/. A later event of an ended run (an outcome
        // recorded) is a look point only.
        if (before === undefined && !ended) yieldJob(run.pipelineId);
        if (ended && before !== undefined) {
          yieldJob(run.pipelineId);
          followDashboard(run.pipelineId);
        }
        if (ended) arm(run.pipelineId);
        return;
      }
      case 'imports.changed': {
        const info = event.payload;
        if (info.status === 'accepted' && info.updateOf) {
          followDashboard(info.updateOf);
          arm(info.updateOf);
        }
        return;
      }
      default:
        return;
    }
  }

  yielders.set(dataDir, yieldJob);

  // Once at start (deferred: the other services aren't callable while this one is made): hand edits made while the
  // app was closed are caught, drafts follow the dashboard, and an adjustment the app closed on is dropped.
  const startTimer = setTimeout(() => {
    void context
      .call('pipelines.list', {})
      .then((pipelines) => {
        for (const pipeline of pipelines) {
          for (const suggestion of listStored(dataDir, pipeline.id).filter((item) => item.revising)) {
            saveSuggestion(dataDir, { ...suggestion, revising: false, updatedAt: now() });
          }
          followDashboard(pipeline.id);
          arm(pipeline.id);
        }
      })
      .catch((error: unknown) => console.error(`[orchestrator] Couldn't look for suggestions at start: ${(error as Error).message}`));
  }, suggestionTiming.startMs);
  startTimer.unref?.();

  // ---- The API ----------------------------------------------------------------------------------

  function storedOf(suggestionId: string): StoredSuggestion {
    const found = findSuggestion(dataDir, suggestionId);
    if (!found) throw new Error(`There is no suggestion ${suggestionId}.`);
    return found;
  }

  async function accept(suggestionId: string): Promise<Suggestion> {
    const { pipelineId } = storedOf(suggestionId);
    return serial(pipelineId, () =>
      oneAtATime(pipelineId, async () => {
        let suggestion = readSuggestion(dataDir, pipelineId, suggestionId)!;
        if (suggestion.state !== 'pending') throw new Error(`This suggestion is ${suggestion.state} already.`);
        if (suggestion.revising) throw new Error('This suggestion is being adjusted. Accept it once the new draft is ready.');
        if (editJobRunning(dataDir, pipelineId)) throw new Error(EDIT_JOB_BUSY);
        const pipeline = await detail(pipelineId);
        const { folder } = pipeline;
        // 1. The base check: a draft made over another dashboard follows it first, or turns outdated.
        suggestion = await follow(folder, suggestion);
        if (suggestion.state !== 'pending') throw new Error(`Your dashboard changed under this suggestion, so it is outdated now: ${suggestion.error ?? ''}`.trim());
        // 2–3. The marks go; the result must build and type-check, or the marks stay (outside a draft they render plainly).
        const draft = readDraft(dataDir, suggestion);
        const stripped = draft.map((file) =>
          file.after && strippable(file.path) ? { ...file, after: Buffer.from(stripSuggested(file.after.toString('utf8')).text, 'utf8') } : file,
        );
        const scratch = join(jobsDir(dataDir), `accept-${suggestion.id}`);
        let kept = stripped;
        const checked = await checkDraft(folder, stripped, scratch);
        if (checked.problems.length > 0) {
          const marked = await checkDraft(folder, draft, scratch);
          if (marked.problems.length > 0) throw new Error(`The draft doesn't pass the checks any more, so nothing was changed: ${problemText(marked.problems)}`);
          kept = draft;
        }
        // Recorded first: this change's own history event must not fire these signals again.
        setKeys(pipelineId, suggestion, 'accepted');
        // 4–5. Committed alone after your own pending edits, as one change by you, with undo. Only dashboard/** changes.
        const files = changedFiles(kept.map((file) => ({ path: file.path, change: file.change, before: fileBytes(folder, file.path), after: file.after })));
        const change = await applyWrites({ dataDir, emit: context.emit, now }, pipelineId, folder, files, {
          kind: 'suggestion',
          by: 'you',
          summary: suggestion.title,
          request: suggestion.why || null,
          agentId: suggestion.route?.agentId ?? null,
          modelLabel: suggestion.route?.modelLabel ?? null,
        });
        const accepted: StoredSuggestion = { ...suggestion, state: 'accepted', changeId: change?.id ?? null, error: null, updatedAt: now() };
        removeBuild(dataDir, accepted);
        saveSuggestion(dataDir, accepted);
        // 6. The dashboard is made for this shape now.
        saveShape(dataDir, pipelineId, shapeOf(pipeline), now());
        pruneDecided(dataDir, pipelineId);
        changed(pipelineId);
        emitPipelines();
        return view(accepted);
      }),
    );
  }

  /** Discard, or a draft that threw in the frame (`failed`): the files never change, and its signals stay quiet. */
  async function drop(suggestionId: string, state: 'discarded' | 'failed', error: string | null): Promise<Suggestion> {
    const { pipelineId } = storedOf(suggestionId);
    const job = running.get(pipelineId);
    if (job?.kind === 'revise' && readSuggestion(dataDir, pipelineId, suggestionId)?.revising) job.abort.abort();
    return serial(pipelineId, async () => {
      const suggestion = readSuggestion(dataDir, pipelineId, suggestionId)!;
      if (suggestion.state !== 'pending') throw new Error(`This suggestion is ${suggestion.state} already.`);
      const dropped: StoredSuggestion = { ...suggestion, state, revising: false, ...(error ? { error } : {}), updatedAt: now() };
      removeBuild(dataDir, dropped);
      saveSuggestion(dataDir, dropped);
      setKeys(pipelineId, dropped, state);
      pruneDecided(dataDir, pipelineId);
      changed(pipelineId);
      return view(dropped);
    });
  }

  async function revise(suggestionId: string, request: string): Promise<Suggestion> {
    const { pipelineId } = storedOf(suggestionId);
    const first = readSuggestion(dataDir, pipelineId, suggestionId)!;
    if (first.state !== 'pending') throw new Error(`This suggestion is ${first.state}: there is no draft to adjust.`);
    if (first.revising || running.get(pipelineId)?.kind === 'revise') throw new Error('A suggestion of this pipeline is being adjusted already. Wait for it to finish.');
    if (editJobRunning(dataDir, pipelineId)) throw new Error(EDIT_JOB_BUSY);
    // One suggestion job per pipeline: a signal job gives way to your request.
    const job = running.get(pipelineId);
    if (job) {
      job.abort.abort();
      await job.done;
    }
    const pipeline = await detail(pipelineId);
    return serial(pipelineId, async () => {
      const suggestion = await follow(pipeline.folder, readSuggestion(dataDir, pipelineId, suggestionId)!);
      if (suggestion.state !== 'pending') throw new Error(`Your dashboard changed under this suggestion, so it is outdated now: ${suggestion.error ?? ''}`.trim());
      if (running.has(pipelineId)) throw new Error('A suggestion of this pipeline is being drafted. Try again in a moment.');
      const revising: StoredSuggestion = { ...suggestion, revising: true, error: null, updatedAt: now() };
      saveSuggestion(dataDir, revising);
      changed(pipelineId);
      start(pipeline, { kind: 'revise', suggestion: revising, request, draft: readDraft(dataDir, revising) });
      return view(revising);
    });
  }

  return {
    async 'suggestions.list'({ pipelineId }) {
      await detail(pipelineId);
      const stored = listStored(dataDir, pipelineId);
      const pending = stored.filter((item) => item.state === 'pending');
      const decided = stored.filter((item) => item.state !== 'pending').sort((a, b) => b.updatedAt - a.updatedAt);
      return [...pending, ...decided.slice(0, DECIDED_LISTED)].map(view);
    },
    async 'suggestions.diff'({ suggestionId }) {
      const suggestion = storedOf(suggestionId);
      return readDraft(dataDir, suggestion).map((file) => fileDiff(file.path, file.change, file.base, file.after));
    },
    async 'suggestions.accept'({ suggestionId }, origin?: CallOrigin) {
      if (refused(origin)) throw new Error(ONLY_YOU_SUGGESTION);
      return accept(suggestionId);
    },
    async 'suggestions.discard'({ suggestionId }, origin?: CallOrigin) {
      if (refused(origin)) throw new Error(ONLY_YOU_SUGGESTION);
      return drop(suggestionId, 'discarded', null);
    },
    // The host's report that the draft threw in the frame; only the app's own frame host sends it.
    async 'suggestions.fail'({ suggestionId, error }, origin?: CallOrigin) {
      if (origin && origin.by !== 'host') throw new Error("Only the app marks a suggestion's draft as failed.");
      return drop(suggestionId, 'failed', `The draft stopped with an error in the dashboard: ${error}`.slice(0, 2000));
    },
    async 'suggestions.revise'({ suggestionId, request }, origin?: CallOrigin) {
      if (refused(origin)) throw new Error(ONLY_YOU_SUGGESTION);
      return revise(suggestionId, request.trim());
    },
    async closeAll() {
      closing = true;
      clearTimeout(startTimer);
      off();
      offMerges();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      if (yielders.get(dataDir) === yieldJob) yielders.delete(dataDir);
      for (const job of running.values()) job.abort.abort();
      await Promise.allSettled([...running.values()].map((job) => job.done));
      await Promise.allSettled(queues.values());
    },
  };
}
