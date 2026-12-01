import { existsSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { detectSource } from '@dashagent/importer';
import { summarize } from '@dashagent/host';
import type { DashboardInfo, DevStatus, RunInfo } from '@dashagent/types';
import type { CallOrigin, ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';
import type { PullOutcome } from '../imports';
import type { SuiteInternals } from '../suites';
import { writeJsonAtomic } from '../runs/files';
import { appLogPath, type DevLogs } from './log';
import { watchSource } from './watch';

/**
 * M8b: developer mode. For a suite imported from a folder on this computer, the app watches that folder and pulls
 * each save in (`pullIn`: the update job, no agent; a save that needs the user's click waits in the import review),
 * and writes the developer log into the developer's project. It's kept on in `<data>/suites/<id>/dev.json` until
 * turned off, so it comes back on at the next start. Pulls of a suite go one at a time; saves made meanwhile, or while
 * a run is going or an update waits in the review, are pulled in together once it ends.
 */

export type DevMethods = 'dev.status' | 'dev.start' | 'dev.stop' | 'dev.log' | 'dev.frameLog' | 'dev.openFolder';

const ONLY_YOU = "Only you turn on developer mode: a dashboard or a dashboard's message can't.";
const NOT_A_FOLDER = 'Developer mode needs a suite imported from a folder on this computer.';
/** A build that ends this soon after a pull applied counts as that save's reload. */
const RELOAD_WINDOW_MS = 60_000;

interface Watching {
  suiteId: string;
  close: () => void;
  pulling: boolean;
  /** Saved paths not pulled in yet. */
  saved: Set<string>;
  /** Saves arrived during a pull, or the pull was blocked: pull again once that ends. */
  again: boolean;
  blocked: 'run' | 'open' | null;
  waiting: DevStatus['waiting'];
  /** The last applied pull, for the build that follows it. */
  applied: { at: number; files: string[] } | null;
}

const devFile = (dataDir: string, suiteId: string) => join(dataDir, 'suites', suiteId, 'dev.json');
const sameFolder = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
};

export function createDevMode({
  context,
  suites,
  pullIn,
  logs,
}: {
  context: ServiceContext;
  suites: SuiteInternals;
  pullIn: (suiteId: string) => Promise<PullOutcome>;
  logs: DevLogs;
}) {
  const { dataDir, suitesDir } = context;
  const watching = new Map<string, Watching>();
  /** Imports started from a `dashagent://dev` link: developer mode goes on once each is accepted. */
  const opening = new Set<string>();
  /** What was logged of each run so far: its status and each gate's state. */
  const runs = new Map<string, { status: string; gates: Map<string, string> }>();
  /** When each suite's dashboard build started. */
  const building = new Map<string, number>();
  let closed = false;

  function sourceOf(suiteId: string): string | null {
    const record = suites.entry(suiteId).source;
    return record?.sourceDir && !record.market ? record.sourceDir : null;
  }

  function status(suiteId: string): DevStatus {
    const folder = sourceOf(suiteId);
    const on = watching.get(suiteId);
    return {
      suiteId,
      available: folder !== null,
      on: on !== undefined,
      folder,
      logPath: folder ? appLogPath(folder, suitesDir) : null,
      waiting: on?.waiting ?? null,
      pulling: on?.pulling ?? false,
    };
  }

  const changed = (suiteId: string) => {
    try {
      context.emit({ name: 'dev.changed', payload: status(suiteId) });
    } catch {
      // The suite was removed meanwhile.
    }
  };

  /** An update of the suite already waiting in the review: later saves wait for it. */
  async function readyUpdate(suiteId: string): Promise<DevStatus['waiting']> {
    const ready = (await context.call('imports.list', {})).find((info) => info.updateOf === suiteId && info.status === 'ready');
    return ready ? { importId: ready.id, reason: 'An update of this suite waits in the review' } : null;
  }

  async function pull(entry: Watching): Promise<void> {
    if (entry.pulling || closed) return;
    entry.pulling = true;
    entry.again = false;
    entry.blocked = null;
    const files = [...entry.saved].sort();
    entry.saved.clear();
    changed(entry.suiteId);
    let outcome: PullOutcome;
    try {
      outcome = await pullIn(entry.suiteId);
    } catch (error) {
      outcome = { kind: 'failed', error: (error as Error).message };
    }
    entry.pulling = false;
    if (watching.get(entry.suiteId) !== entry) return;
    switch (outcome.kind) {
      case 'busy':
        for (const file of files) entry.saved.add(file);
        entry.blocked = outcome.why;
        if (outcome.why === 'open') entry.waiting = await readyUpdate(entry.suiteId).catch(() => null);
        break;
      case 'applied':
        entry.waiting = null;
        entry.applied = { at: Date.now(), files: outcome.files.length > 0 ? outcome.files : files };
        logs.write(entry.suiteId, { type: 'pull', files: entry.applied.files, applied: true, waiting: null, error: null });
        break;
      case 'waiting':
        entry.waiting = { importId: outcome.importId, reason: outcome.reason };
        entry.blocked = 'open';
        logs.write(entry.suiteId, { type: 'pull', files, applied: false, waiting: outcome.reason, error: null });
        break;
      case 'failed':
        logs.write(entry.suiteId, { type: 'pull', files, applied: false, waiting: null, error: outcome.error });
        break;
      case 'unchanged':
        break;
    }
    changed(entry.suiteId);
    if (entry.again && entry.blocked === null) void pull(entry);
  }

  function queue(suiteId: string, files: string[]): void {
    const entry = watching.get(suiteId);
    if (!entry) return;
    for (const file of files) entry.saved.add(file);
    if (entry.pulling || entry.blocked) entry.again = true;
    else void pull(entry);
  }

  /** What stopped a pull has ended: pull what was saved meanwhile. */
  function unblock(suiteId: string, why: 'run' | 'open'): void {
    const entry = watching.get(suiteId);
    if (!entry || entry.blocked !== why) return;
    entry.blocked = null;
    if (why === 'open') entry.waiting = null;
    if (entry.again || entry.saved.size > 0) void pull(entry);
    else changed(suiteId);
  }

  function watch(suiteId: string): void {
    const folder = sourceOf(suiteId);
    if (!folder || watching.has(suiteId) || closed) return;
    const record = suites.entry(suiteId).source!;
    logs.open(suiteId, appLogPath(folder, suitesDir));
    const watcher = watchSource(
      folder,
      record.repoRoot ?? folder,
      (paths) => queue(suiteId, paths),
      () => {
        logs.write(suiteId, { type: 'error', where: 'host', message: `The source folder ${folder} is gone, so developer mode stopped watching it.`, stack: null, file: null, line: null });
        stop(suiteId, false);
      },
    );
    const entry: Watching = { suiteId, close: () => watcher?.close(), pulling: false, saved: new Set(), again: false, blocked: null, waiting: null, applied: null };
    watching.set(suiteId, entry);
    if (!watcher) logs.write(suiteId, { type: 'error', where: 'host', message: `Couldn't watch ${folder}: saves aren't pulled in.`, stack: null, file: null, line: null });
    // Saves made while it was off (or the app was closed) come in at once.
    void pull(entry);
  }

  function stop(suiteId: string, forget: boolean): void {
    const entry = watching.get(suiteId);
    entry?.close();
    watching.delete(suiteId);
    logs.close(suiteId);
    if (forget) rmSync(devFile(dataDir, suiteId), { force: true });
    changed(suiteId);
  }

  /** Turns it on, or, when it's on already, pulls the folder in now. */
  function start(suiteId: string): DevStatus {
    if (!sourceOf(suiteId)) throw new Error(NOT_A_FOLDER);
    if (watching.has(suiteId)) {
      queue(suiteId, []);
      return status(suiteId);
    }
    writeJsonAtomic(devFile(dataDir, suiteId), { version: 1, on: true });
    watch(suiteId);
    changed(suiteId);
    return status(suiteId);
  }

  // ---- What the log hears from the rest of the app ------------------------------------------------------------

  function onRun(run: RunInfo): void {
    if (!logs.active(run.suiteId)) return;
    const seen = runs.get(run.id) ?? { status: '', gates: new Map<string, string>() };
    runs.set(run.id, seen);
    for (const gate of run.gates) {
      const state = gate.state === 'pending' ? 'waiting' : gate.state;
      if (seen.gates.get(gate.stepId) === state) continue;
      seen.gates.set(gate.stepId, state);
      const target = run.kind === 'action' && run.action ? `action:${run.action.name}` : gate.stepId;
      logs.write(run.suiteId, { type: 'gate', target, kind: gate.spec.kind, label: gate.spec.label ?? null, state, runId: run.id });
    }
    if (seen.status === run.status) return;
    seen.status = run.status;
    logs.write(run.suiteId, { type: 'run', runId: run.id, kind: run.kind, workflow: run.workflow ?? null, status: run.status, simulated: false });
    const ended = run.status !== 'running' && run.status !== 'waiting';
    if (ended && run.kind === 'action' && run.action) {
      const step = run.steps[0];
      logs.write(run.suiteId, (clean) => ({
        type: 'action',
        name: run.action!.name,
        inputs: summarize(clean(run.inputs)),
        ok: run.status === 'completed',
        exitCode: null,
        ms: Math.max(0, (run.endedAt ?? Date.now()) - run.startedAt),
        summary: step?.summary ? summarize(clean(step.summary)) : null,
        stderr: run.error ?? step?.error ?? null,
        records: 0,
      }));
    }
    if (ended) runs.delete(run.id);
  }

  function onBuild(info: DashboardInfo): void {
    const { suiteId } = info;
    if (info.status === 'building') {
      if (!building.has(suiteId)) building.set(suiteId, Date.now());
      return;
    }
    const started = building.get(suiteId);
    building.delete(suiteId);
    if (started === undefined || !logs.active(suiteId) || (info.status !== 'ready' && info.status !== 'failed')) return;
    logs.write(suiteId, { type: 'build', ok: info.status === 'ready', ms: Date.now() - started, problems: info.problems, warnings: info.warnings });
    const entry = watching.get(suiteId);
    if (info.status === 'ready' && entry?.applied && Date.now() - entry.applied.at < RELOAD_WINDOW_MS) {
      logs.write(suiteId, { type: 'reload', reason: 'save', files: entry.applied.files });
      entry.applied = null;
    }
  }

  const off = context.on((event) => {
    switch (event.name) {
      case 'runs.event':
        if (event.payload.event.type !== 'run') return;
        onRun(event.payload.event.run);
        if (!['running', 'waiting'].includes(event.payload.event.run.status)) unblock(event.payload.suiteId, 'run');
        return;
      case 'dashboards.changed':
        onBuild(event.payload);
        return;
      case 'imports.changed': {
        const info = event.payload;
        if (info.status === 'accepted' && info.suiteId && opening.delete(info.id)) {
          try {
            start(info.suiteId);
          } catch (error) {
            console.error(`[orchestrator] Couldn't turn on developer mode: ${(error as Error).message}`);
          }
        }
        if (['failed', 'discarded', 'upToDate'].includes(info.status)) opening.delete(info.id);
        if (info.updateOf && ['accepted', 'discarded', 'failed', 'upToDate'].includes(info.status)) unblock(info.updateOf, 'open');
        return;
      }
      case 'suites.changed': {
        const ids = new Set(event.payload.map((suite) => suite.id));
        for (const suiteId of [...watching.keys()]) if (!ids.has(suiteId)) stop(suiteId, false);
        return;
      }
      default:
        return;
    }
  });

  // ---- The link ---------------------------------------------------------------------------------------------

  /** The installed suite imported from that folder, if any. */
  async function suiteFrom(folder: string): Promise<string | null> {
    const wanted = real(folder);
    for (const suite of await context.call('suites.list', {})) {
      const source = sourceOf(suite.id);
      if (source && sameFolder(real(source), wanted)) return suite.id;
    }
    return null;
  }

  const handlers: HandlerGroup<DevMethods> = {
    'dev.status': ({ suiteId }) => status(suiteId),
    'dev.start': ({ suiteId }, origin?: CallOrigin) => {
      if (origin?.by === 'dashboard' || origin?.fromDashboard) throw new Error(ONLY_YOU);
      return start(suiteId);
    },
    'dev.stop': ({ suiteId }) => {
      suites.entry(suiteId);
      stop(suiteId, true);
      return status(suiteId);
    },
    'dev.log': ({ suiteId, types, tail }) => {
      const { logPath } = status(suiteId);
      return { path: logPath, entries: logs.read(suiteId, logPath, types, tail) };
    },
    'dev.frameLog': ({ suiteId, entry }) => {
      if (!logs.active(suiteId)) return {};
      if (entry.type === 'console') {
        logs.write(suiteId, (clean) => ({ type: 'console', level: entry.level, message: summarize(clean(entry.message)) }));
      } else if (entry.type === 'error') {
        logs.write(suiteId, { type: 'error', where: 'frame', message: entry.message, stack: entry.stack, file: null, line: null });
      } else {
        logs.write(suiteId, (clean) => ({ type: 'call', method: entry.method, params: summarize(clean(entry.params ?? {})), ok: entry.ok, result: entry.ok ? '{}' : null, error: entry.error, ms: entry.ms }));
      }
      return {};
    },
    async 'dev.openFolder'({ folder }, origin?: CallOrigin) {
      if (origin && origin.by !== 'host') throw new Error('Only the app opens a folder in developer mode, after you confirm it.');
      if (!isAbsolute(folder)) throw new Error(`${folder} isn't a full path.`);
      // `dashagent open` in a project gives its top folder: the suite is in `suite/`, as the CLI finds it.
      const nested = join(folder, 'suite');
      const target = !existsSync(join(folder, 'suite.yaml')) && existsSync(join(nested, 'suite.yaml')) ? nested : folder;
      const installed = await suiteFrom(target);
      if (installed) {
        start(installed);
        return { suiteId: installed, import: null };
      }
      // Only a folder that holds a suite: a link never starts an agent's import.
      const detected = existsSync(target) ? await detectSource(target).catch(() => null) : null;
      if (!detected?.ok || detected.detection.kind !== 'suite') throw new Error(`${target} doesn't hold an AI Suite that loads (its suite.yaml), so it can't be opened in developer mode.`);
      const info = await context.call('imports.start', { source: { type: 'folder', path: target } });
      opening.add(info.id);
      return { suiteId: null, import: info };
    },
  };

  return {
    handlers,
    /** Turns developer mode back on for the suites that had it on. Call once the handlers exist. */
    resume(): void {
      const dir = join(dataDir, 'suites');
      if (!existsSync(dir)) return;
      for (const suiteId of readdirSync(dir)) {
        if (!existsSync(devFile(dataDir, suiteId))) continue;
        try {
          watch(suiteId);
        } catch {
          // A suite that's gone: its data folder goes with it.
        }
      }
    },
    close(): void {
      closed = true;
      off();
      for (const entry of watching.values()) entry.close();
      watching.clear();
    },
  };
}
