import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { DASHBOARD_DIR } from '@dashagent/pipeline';
import type { BuildProblem, DashboardInfo, EditJob } from '@dashagent/types';
import { z } from 'zod';
import { writeJsonAtomic } from '../runs/files';
import { CODE_FILE, DASHBOARD_ENTRY, classWarnings, importProblems, type SourceFile } from './build-check';

/**
 * Building a pipeline's `dashboard/` into one script (M5 "Building and serving"). Builds are cached by a hash of the
 * sources in `<data>/dashboards/<pipelineId>/<hash>/`; the frame always gets the last good build, and a failed build
 * reports its problems beside it. While a dashboard is in use, a change on disk rebuilds it.
 */

export interface BuildResult {
  ok: boolean;
  /** The compiled script, when it built. */
  script: string | null;
  problems: BuildProblem[];
  warnings: BuildProblem[];
}

/** Compiles checked sources into one script, with the runtime's modules (react, the SDK, the kit) left out. */
export interface Compiler {
  /** Part of the cache key, so a new compiler or runtime rebuilds every dashboard. */
  id: string;
  compile(input: { folder: string; entry: string; files: SourceFile[] }): Promise<BuildResult>;
}

// TODO(M5 task 5, waiting for the spike's pick in m5/frame.md question 4): the real compiler (esbuild-wasm, native
// esbuild or rolldown) goes here, with an onResolve hook that refuses imports outside ALLOWED_IMPORTS and dashboard/,
// and the runtime's modules marked external (or mapped to the runtime's globals, per the spike).
export const NO_COMPILER: Compiler = {
  id: 'none',
  compile: async () => ({
    ok: false,
    script: null,
    problems: [{ file: DASHBOARD_ENTRY, line: null, message: "This build of the app can't compile dashboards yet." }],
    warnings: [],
  }),
};

/** Bumped when the checks change, so cached results are rebuilt. */
const CHECKS_VERSION = '1';
const MAX_FILES = 400;
const MAX_BYTES = 10_000_000;
/** Cached builds kept per pipeline, besides the last good one. */
const KEEP_BUILDS = 5;

interface Sources {
  files: SourceFile[];
  /** Every file's bytes, for the hash (assets included). */
  hash: string;
  problems: BuildProblem[];
}

/** Reads `dashboard/` (links skipped), or null when the pipeline has none. */
export function readSources(folder: string, compilerId: string): Sources | null {
  const root = join(folder, DASHBOARD_DIR);
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return null;
  const hash = createHash('sha256').update(`${CHECKS_VERSION}\0${compilerId}\0`);
  const files: SourceFile[] = [];
  const problems: BuildProblem[] = [];
  let count = 0;
  let bytes = 0;
  const walk = (relative: string) => {
    const entries = readdirSync(join(folder, relative), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (problems.length > 0) return;
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      if (!entry.isFile()) continue;
      const data = readFileSync(join(folder, path));
      count += 1;
      bytes += data.length;
      if (count > MAX_FILES || bytes > MAX_BYTES) {
        if (problems.length === 0) problems.push({ file: DASHBOARD_DIR, line: null, message: `dashboard/ is too big: at most ${MAX_FILES} files and ${MAX_BYTES / 1_000_000} MB.` });
        return;
      }
      hash.update(`${path}\0${data.length}\0`).update(data);
      if (CODE_FILE.test(path) || path.endsWith('.css') || path.endsWith('.json')) files.push({ path, text: data.toString('utf8') });
    }
  };
  walk(DASHBOARD_DIR);
  return { files, hash: hash.digest('hex').slice(0, 16), problems };
}

async function buildSources(folder: string, sources: Sources, compiler: Compiler, classes: ReadonlySet<string> | null): Promise<BuildResult> {
  const fail = (problems: BuildProblem[]): BuildResult => ({ ok: false, script: null, problems, warnings: [] });
  if (sources.problems.length > 0) return fail(sources.problems);
  if (!sources.files.some((file) => file.path === DASHBOARD_ENTRY)) {
    return fail([{ file: DASHBOARD_ENTRY, line: null, message: 'The entry file dashboard/App.tsx is missing. It default-exports the dashboard.' }]);
  }
  const refused = importProblems(sources.files);
  if (refused.length > 0) return fail(refused);
  let result: BuildResult;
  try {
    result = await compiler.compile({ folder, entry: DASHBOARD_ENTRY, files: sources.files });
  } catch (error) {
    return fail([{ file: DASHBOARD_ENTRY, line: null, message: `The build stopped: ${(error as Error).message}` }]);
  }
  return { ...result, warnings: [...result.warnings, ...(classes ? classWarnings(sources.files, classes) : [])] };
}

/** Builds a pipeline's dashboard once, without the cache. Null sources (no `dashboard/`) fail. */
export async function buildDashboard(folder: string, compiler: Compiler = NO_COMPILER, classes: ReadonlySet<string> | null = null): Promise<BuildResult> {
  const sources = readSources(folder, compiler.id);
  if (!sources) return { ok: false, script: null, problems: [{ file: DASHBOARD_DIR, line: null, message: 'This pipeline has no dashboard/ folder.' }], warnings: [] };
  return buildSources(folder, sources, compiler, classes);
}

// ---- The cache and live rebuilds --------------------------------------------------------------

const Stored = z.object({
  ok: z.boolean(),
  problems: z.array(z.object({ file: z.string(), line: z.number().nullable(), message: z.string() })),
  warnings: z.array(z.object({ file: z.string(), line: z.number().nullable(), message: z.string() })),
  builtAt: z.number(),
});
type Stored = z.infer<typeof Stored>;
const Good = z.object({ hash: z.string(), builtAt: z.number() });
type Good = z.infer<typeof Good>;

interface State {
  folder: string;
  /** False once the pipeline has no `dashboard/`. */
  exists: boolean;
  /** The sources the latest result is for. */
  hash: string | null;
  latest: Stored | null;
  good: Good | null;
  building: Promise<void> | null;
  again: boolean;
  watcher: FSWatcher | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface BuildsOptions {
  dataDir: string;
  /** Sends `dashboards.changed`. */
  emit(info: DashboardInfo): void;
  compiler?: Compiler;
  /** The kit's utility classes, for the class warning; null skips it. */
  classes?: ReadonlySet<string> | null;
  /** The pipeline's edit job, from the edit jobs (task 6). */
  job?: (pipelineId: string) => EditJob | null;
  debounceMs?: number;
  now?: () => number;
}

export function createBuilds({ dataDir, emit, compiler = NO_COMPILER, classes = null, job = () => null, debounceMs = 300, now = Date.now }: BuildsOptions) {
  const states = new Map<string, State>();
  const dir = (pipelineId: string) => join(dataDir, 'dashboards', pipelineId);
  const goodFile = (pipelineId: string) => join(dir(pipelineId), 'good.json');

  function readJson<T>(file: string, schema: z.ZodType<T>): T | null {
    try {
      return existsSync(file) ? schema.parse(JSON.parse(readFileSync(file, 'utf8'))) : null;
    } catch {
      return null;
    }
  }

  function stateOf(pipelineId: string, folder: string): State {
    let state = states.get(pipelineId);
    if (!state) {
      const good = readJson(goodFile(pipelineId), Good);
      state = { folder, exists: true, hash: null, latest: null, good: good && existsSync(join(dir(pipelineId), good.hash, 'bundle.js')) ? good : null, building: null, again: false, watcher: null, timer: null };
      states.set(pipelineId, state);
    }
    state.folder = folder;
    return state;
  }

  function info(pipelineId: string, state: State): DashboardInfo {
    const status = !state.exists ? 'none' : !state.latest ? 'building' : state.latest.ok ? 'ready' : 'failed';
    return {
      pipelineId,
      status,
      buildId: state.exists ? (state.good?.hash ?? null) : null,
      builtAt: state.exists ? (state.good?.builtAt ?? null) : null,
      problems: state.exists ? (state.latest?.problems ?? []) : [],
      warnings: state.exists ? (state.latest?.warnings ?? []) : [],
      job: job(pipelineId),
    };
  }

  function prune(pipelineId: string, keep: string | null): void {
    try {
      const builds = readdirSync(dir(pipelineId), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => ({ name: entry.name, at: statSync(join(dir(pipelineId), entry.name)).mtimeMs }))
        .sort((a, b) => b.at - a.at);
      for (const build of builds.slice(KEEP_BUILDS)) if (build.name !== keep) rmSync(join(dir(pipelineId), build.name), { recursive: true, force: true });
    } catch {
      // Nothing to prune.
    }
  }

  /** Brings the build up to date with the files: from the cache, or by compiling. Emits when the info changes. */
  function refresh(pipelineId: string, state: State): Promise<void> {
    if (state.building) {
      state.again = true;
      return state.building;
    }
    state.building = (async () => {
      do {
        state.again = false;
        const sources = readSources(state.folder, compiler.id);
        if (!sources) {
          if (state.exists) {
            Object.assign(state, { exists: false, hash: null, latest: null });
            stopWatching(state);
            emit(info(pipelineId, state));
          }
          continue;
        }
        if (state.exists && sources.hash === state.hash) continue;
        Object.assign(state, { exists: true, hash: sources.hash, latest: null });
        const buildDir = join(dir(pipelineId), sources.hash);
        let stored = readJson(join(buildDir, 'result.json'), Stored);
        if (!stored || (stored.ok && !existsSync(join(buildDir, 'bundle.js')))) {
          emit(info(pipelineId, state));
          const result = await buildSources(state.folder, sources, compiler, classes);
          stored = { ok: result.ok && result.script !== null, problems: result.problems, warnings: result.warnings, builtAt: now() };
          mkdirSync(buildDir, { recursive: true });
          if (stored.ok) writeFileAtomic(join(buildDir, 'bundle.js'), result.script!);
          writeJsonAtomic(join(buildDir, 'result.json'), stored);
          prune(pipelineId, state.good?.hash ?? null);
        }
        state.latest = stored;
        if (stored.ok) {
          state.good = { hash: sources.hash, builtAt: stored.builtAt };
          writeJsonAtomic(goodFile(pipelineId), state.good);
        }
        emit(info(pipelineId, state));
      } while (state.again);
    })()
      .catch((error: unknown) => console.error(`[orchestrator] The dashboard of ${pipelineId} didn't build: ${(error as Error).message}`))
      .finally(() => {
        state.building = null;
      });
    return state.building;
  }

  function stopWatching(state: State): void {
    state.watcher?.close();
    state.watcher = null;
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
  }

  /** Rebuilds on changes under `dashboard/` (your editor, an agent), debounced. */
  function watchFolder(pipelineId: string, state: State): void {
    if (state.watcher || !state.exists) return;
    try {
      const watcher = watch(join(state.folder, DASHBOARD_DIR), { recursive: true }, () => {
        if (state.timer) clearTimeout(state.timer);
        state.timer = setTimeout(() => {
          state.timer = null;
          void refresh(pipelineId, state);
        }, debounceMs);
        state.timer.unref?.();
      });
      // Deleting the folder (an undone Create) ends the watch with an error on Windows; the next refresh sees it gone.
      watcher.on('error', () => {
        stopWatching(state);
        void refresh(pipelineId, state);
      });
      watcher.unref?.();
      state.watcher = watcher;
    } catch {
      // The folder went away between the check and the watch.
    }
  }

  return {
    /** The dashboard's state, built from the cache or building. Starts watching it, since its page is open. */
    async get(pipelineId: string, folder: string): Promise<DashboardInfo> {
      const state = stateOf(pipelineId, folder);
      // A cached or quick build answers at once; a slow one answers `building` and emits when it's done.
      await Promise.race([refresh(pipelineId, state), new Promise((resolve) => setTimeout(resolve, 2_000).unref?.())]);
      watchFolder(pipelineId, state);
      return info(pipelineId, state);
    },
    /** The last good build's script. */
    async bundle(pipelineId: string, folder: string): Promise<{ buildId: string; script: string }> {
      const state = stateOf(pipelineId, folder);
      await refresh(pipelineId, state);
      watchFolder(pipelineId, state);
      if (!state.exists) throw new Error('This pipeline has no dashboard.');
      if (!state.good) throw new Error(`The dashboard hasn't built yet: ${state.latest?.problems.map((problem) => problem.message).join(' ') || 'it is building.'}`);
      return { buildId: state.good.hash, script: readFileSync(join(dir(pipelineId), state.good.hash, 'bundle.js'), 'utf8') };
    },
    /** Checks the files again, for a dashboard in use (after an edit job or an undo, or when the pipelines change). */
    async refresh(pipelineId: string, folder?: string): Promise<void> {
      const state = states.get(pipelineId);
      if (!state) return;
      if (folder) state.folder = folder;
      await refresh(pipelineId, state);
      watchFolder(pipelineId, state);
    },
    /** Sends the current info again (an edit job changed). */
    emitInfo(pipelineId: string): void {
      const state = states.get(pipelineId);
      if (state) emit(info(pipelineId, state));
    },
    inUse: () => [...states.keys()],
    async closeAll(): Promise<void> {
      for (const state of states.values()) stopWatching(state);
      await Promise.allSettled([...states.values()].map((state) => state.building));
    },
  };
}

export type Builds = ReturnType<typeof createBuilds>;

function writeFileAtomic(file: string, text: string): void {
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, text, 'utf8');
  renameSync(temp, file);
}
