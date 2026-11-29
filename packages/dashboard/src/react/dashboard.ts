import type { DashboardFrameEvent, EditJob, RunId, RunInfo } from '@dashagent/types';
import type { Connection } from '../client';
import type { SdkMethod, SdkParams, SdkResult } from '../protocol';
import { emptyRuns, foldChatEvent, foldRunEvent, mergeFetched, putRun, runEnded, type ChatState, type LiveRuns } from './live';
import { createStore, errorMessage, type Topic } from './store';

/** How many runs `useRuns` fetches unless a page asks for more. */
export const DEFAULT_RUNS = 50;

type RunsList = { limit: number; loaded: boolean; error: string | null };

/**
 * One connected dashboard: the cache, the live runs and the edit job, kept current by the host's events.
 * The provider creates it; hooks read it; the SDK's actions write through it.
 */
export function createDashboard(connection: Connection) {
  const store = createStore();
  let runs: LiveRuns = emptyRuns;
  let list: RunsList = { limit: 0, loaded: false, error: null };
  let listing = false;
  let fresh = new Set<RunId>();
  const missing = new Map<RunId, string>();
  const loadingRuns = new Set<RunId>();
  let job: EditJob | null = connection.hello.job;
  const listeners = new Set<() => void>();

  /** What hooks read: a new object whenever anything in it changed. */
  const build = () => ({ runs, list, job, missing: new Map(missing) });
  let snapshot = build();

  const emit = () => {
    snapshot = build();
    for (const listener of listeners) listener();
  };

  const call = <M extends SdkMethod>(method: M, params: SdkParams<M>): Promise<SdkResult<M>> => connection.call(method, params);

  const setRuns = (next: LiveRuns) => {
    if (next === runs) return;
    runs = next;
    emit();
  };

  const putRunAndTrack = (run: RunInfo) => {
    const before = runs.byId[run.id];
    if (listing) fresh.add(run.id);
    missing.delete(run.id);
    setRuns(putRun(runs, run));
    if (runEnded(before, run)) store.invalidate('estimate');
  };

  /** The most runs any hook asked for. A larger ask while a smaller fetch is on its way is fetched once it lands. */
  let wanted = 0;

  const loadRuns = (limit: number) => {
    wanted = Math.max(wanted, limit);
    if (listing || (list.loaded && list.limit >= wanted && !list.error)) return;
    listing = true;
    fresh = new Set();
    list = { ...list, limit: wanted };
    call('runs.list', { limit: list.limit }).then(
      (fetched) => {
        list = { ...list, loaded: true, error: null };
        runs = mergeFetched(runs, fetched, fresh);
      },
      (error: unknown) => {
        list = { ...list, error: errorMessage(error) };
      },
    ).finally(() => {
      listing = false;
      emit();
      if (!list.error && wanted > list.limit) loadRuns(wanted);
    });
  };

  const loadRun = (runId: RunId) => {
    if (runs.byId[runId] || loadingRuns.has(runId)) return;
    loadingRuns.add(runId);
    call('runs.get', { runId }).then(
      (run) => {
        if (!runs.byId[run.id]) runs = putRun(runs, run);
        missing.delete(runId);
      },
      (error: unknown) => missing.set(runId, errorMessage(error)),
    ).finally(() => {
      loadingRuns.delete(runId);
      emit();
    });
  };

  const onEvent = (event: DashboardFrameEvent) => {
    switch (event.type) {
      case 'run':
        putRunAndTrack(event.run);
        return;
      case 'step':
        setRuns(foldRunEvent(runs, event));
        return;
      case 'changed':
        store.invalidate(event.what as Topic);
        if (event.what === 'suite') store.invalidate('estimate');
        return;
      case 'chat':
      case 'chatBusy':
        store.update<ChatState>('chat', (chat) => (chat ? foldChatEvent(chat, event) : chat));
        // Chat events carry no index, so a snapshot fetched meanwhile can't be matched to them: refetch once the
        // agent's turn is over, and the transcript is exactly the host's.
        if (event.type === 'chatBusy' && !event.busy) store.refresh('chat');
        return;
      case 'job':
        job = event.job;
        emit();
        return;
      case 'records':
        // The collection's rows and history, and the suite for its row counts.
        store.invalidate(`records:${event.collection}`);
        store.invalidate('suite');
        return;
      // M6d: files in the folder changed (a run writing, say): documents, bundles and file lists read them again.
      case 'files':
        store.invalidate('files');
        return;
    }
  };
  const stop = connection.onEvent(onEvent);

  return {
    connection,
    store,
    call,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => snapshot,
    loadRuns,
    loadRun,
    retryRuns() {
      list = { ...list, error: null, loaded: false };
      loadRuns(list.limit || DEFAULT_RUNS);
    },
    retryRun(runId: RunId) {
      missing.delete(runId);
      loadRun(runId);
      emit();
    },
    /** A run a call returned (start, decide, stop…), in place at once, before its event arrives. */
    putRun: putRunAndTrack,

    setJob(next: EditJob | null) {
      job = next;
      emit();
    },
    close() {
      stop();
      listeners.clear();
    },
  };
}

export type Dashboard = ReturnType<typeof createDashboard>;

// ---- The active dashboard, for the SDK's plain action functions ---------------------------------

let active: Dashboard | null = null;

export function activate(dashboard: Dashboard | null) {
  active = dashboard;
}

export function current(): Dashboard {
  if (!active) throw new Error('The dashboard isn\'t connected to the app yet. Call actions from event handlers, not while rendering.');
  return active;
}
