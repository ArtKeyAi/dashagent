import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import {
  archonChoices,
  detectSource,
  Draft,
  draftFromPipeline,
  fileHashes,
  finishImport,
  IMPORTER_VERSION,
  readMarketplace,
  readSource,
  regenerateNativeFiles,
  resolveChoice,
  setPipelineName,
  treeHash,
  type CopyReport,
  type Detection,
  type FinishResult,
  type ReadOptions,
  type SourceSummary,
} from '@dashagent/importer';
import {
  ImportInfo,
  ImportSource,
  McpTransport,
  type AgentId,
  type ImportReview,
  type PermissionMode,
  type PipelineDetail,
  type Tier,
} from '@dashagent/types';
import { loadPipeline } from '@dashagent/pipeline';
import { z } from 'zod';
import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';
import { UPSTREAM_REF, UndoConflictError, openCheckpoints } from '../pipelines/checkpoints';
import type { PipelineInternals } from '../pipelines';
import { noteAppWrite } from '../pipelines/edit/app-writes';
import { pinSafety } from '../pipelines/safety';
import { boundKey, linkedServer, readSetup } from '../pipelines/setup';
import { OutsideRecord, type SourceRecord } from '../pipelines/source';
import { isInside, projectMcpPath, readProjectMcp } from '../env/source-values';
import { folderSlug, shortId } from '../pipelines/store';
import { writeJsonAtomic } from '../runs/files';
import { detectionOf } from '../runs/kit';
import type { Work } from '../routing';
import { linkAndClear } from './connect';
import { fetchSource, scrubbedSource, sourceLabel, type FetchDeps } from './fetch';
import { gatherOutside, sameOutside, type Origin, type Outside } from './outside';
import { projectEntries, runImportSession, type ProjectMcp } from './session';
import { applyUpdate, planUpdate } from './update';
import { removeTree } from '../remove-tree';

/**
 * Imports (M4 task 8): fetch a source into a safe copy, read it, find the outside files its texts use, run the import
 * agent (unless it already is a Dashagent pipeline), build and review; then accept it as a pipeline, or apply it as an
 * update from source. Each import lives in `<data>/imports/<id>/` (`info.json`, the safe copy `src`, the outside files
 * `outside`, the agent's empty folder `w`, the build `stage`, and `built.json`, what a rebuild at accept needs); a clone
 * lives in `c` only until its outside files are copied.
 */

export type ImportMethods =
  | 'imports.start'
  | 'imports.update'
  | 'imports.choose'
  | 'imports.get'
  | 'imports.list'
  | 'imports.file'
  | 'imports.accept'
  | 'imports.discard'
  | 'pipelines.undoUpdate';

/**
 * The tier imports run on unless the user picks one. Picked by the M4 comparison (three public samples on each tier,
 * Claude Code): only the strong tier found every sample's keys, gates and paid actions, each on its first submit. An
 * import runs once per pipeline and decides its gates, so accuracy beats cost here ($0.18–0.59 on Opus).
 */
export const DEFAULT_IMPORT_TIER: Tier = 'strong';
const IMPORT_TIMEOUT_MS = 10 * 60_000;
/** Finished imports stay listed (and on disk) this long. */
const KEEP_MS = 7 * 24 * 60 * 60_000;
const FILE_LIMIT = 100_000;
const UNFINISHED = new Set(['fetching', 'reading', 'choosing', 'importing', 'building']);

/** What an import keeps beside its info, for accept and update. */
const JobData = z.object({
  /** How to fetch the source again (pasted config scrubbed). */
  location: ImportSource,
  /** The folder the summary was read from, relative to the import's folder. */
  root: z.string().nullable(),
  hash: z.string().nullable(),
  ref: z.string().nullable(),
  plugin: z.string().nullable(),
  /** Import gaps (absent in older imports): the source folder on this computer and its repo root, or null. */
  sourceDir: z.string().nullable().optional(),
  repoRoot: z.string().nullable().optional(),
  /** Every outside file offered, with its hash. */
  outside: z.array(OutsideRecord).optional(),
  /** The project `.mcp.json` entries the steps use, as `projectMcpEntries` reads them: every value is a key slot. */
  sourceMcp: z
    .array(
      z.object({
        name: z.string(),
        file: z.string(),
        type: z.enum(['stdio', 'http']),
        target: z.string(),
        slots: z.array(z.string()),
        transport: McpTransport.nullable(),
        reason: z.string().nullable(),
      }),
    )
    .optional(),
});
type JobData = z.infer<typeof JobData>;

/**
 * What a rebuild at accept needs (`built.json`, beside `info.json`): the summary, the draft as submitted, and the copy
 * report. Read from the safe copy, so it holds no value; gone once the import is accepted.
 */
interface Built {
  summary: SourceSummary;
  submitted: unknown;
  copy: CopyReport;
  /** The draft the build used (with what code added), for the source record. */
  draft: Draft;
}

/** The stage as accepted: the review, its generated files and the draft it was built from. */
interface Prepared {
  review: ImportReview;
  generated: string[];
  draft: Draft | null;
}
const JobFile = z.object({ version: z.literal(1), info: ImportInfo, data: JobData });

/** The agent and model an import was asked to use, if any. */
type Want = Pick<Work, 'wanted' | 'wantedBy' | 'model' | 'pipelineId'>;

interface Job {
  info: ImportInfo;
  data: JobData;
  abort: AbortController;
  choose: ((plugin: string) => void) | null;
  running: Promise<void>;
  accepting: boolean;
}

export interface ImportServiceOptions {
  context: ServiceContext;
  pipelines: PipelineInternals;
  now?: () => number;
  /** Tests: local repos instead of github.com, a fake registry. */
  fetch?: Omit<FetchDeps, 'dataDir'>;
  timeoutMs?: number;
}

export function createImportService({ context, pipelines, now = Date.now, fetch: fetchDeps = {}, timeoutMs = IMPORT_TIMEOUT_MS }: ImportServiceOptions) {
  const { dataDir, pipelinesDir, registry } = context;
  const importsDir = join(dataDir, 'imports');
  const jobs = new Map<string, Job>();
  const dirOf = (id: string) => join(importsDir, id);
  const folders = (id: string) => ({
    copy: join(dirOf(id), 'src'),
    clone: join(dirOf(id), 'c'),
    plugin: join(dirOf(id), 'p'),
    work: join(dirOf(id), 'w'),
    stage: join(dirOf(id), 'stage'),
    scratch: join(dirOf(id), 'm'),
    outside: join(dirOf(id), 'outside'),
    rebuild: join(dirOf(id), 'r'),
  });
  const builtFile = (id: string) => join(dirOf(id), 'built.json');
  const sharedServers = () => context.settings.get().mcpServers.map(({ id, name }) => ({ id, name }));
  const storedKeys = () => context.settings.get().keys.map((key) => key.name);

  function save(job: Job): void {
    if (job.info.status === 'discarded') return;
    writeJsonAtomic(join(dirOf(job.info.id), 'info.json'), { version: 1, info: job.info, data: job.data } satisfies z.infer<typeof JobFile>);
  }
  function set(job: Job, change: Partial<ImportInfo>): void {
    job.info = { ...job.info, ...change };
    save(job);
    context.emit({ name: 'imports.changed', payload: job.info });
  }
  const say = (job: Job, line: string) => set(job, { progress: [...job.info.progress, line].slice(-200) });
  const fail = (job: Job, error: string) => set(job, { status: 'failed', error, endedAt: now() });

  // Imports from an earlier start: unfinished ones failed with the app; old finished ones are cleaned up.
  if (existsSync(importsDir)) {
    for (const id of readdirSync(importsDir)) {
      const file = join(dirOf(id), 'info.json');
      let parsed: z.infer<typeof JobFile> | null = null;
      try {
        parsed = existsSync(file) ? JobFile.parse(JSON.parse(readFileSync(file, 'utf8'))) : null;
      } catch {
        parsed = null;
      }
      if (!parsed || (parsed.info.endedAt !== null && now() - parsed.info.endedAt > KEEP_MS)) {
        removeTree(dirOf(id));
        continue;
      }
      const job: Job = { info: parsed.info, data: parsed.data, abort: new AbortController(), choose: null, running: Promise.resolve(), accepting: false };
      if (UNFINISHED.has(job.info.status)) {
        job.info = { ...job.info, status: 'failed', error: 'The app restarted during the import.', endedAt: now() };
        save(job);
      }
      jobs.set(id, job);
    }
  }

  function jobOf(importId: string): Job {
    const job = jobs.get(importId);
    if (!job || job.info.status === 'discarded') throw new Error('That import is no longer in the app.');
    return job;
  }

  function newJob(source: ImportSource, extra: { updateOf: string | null; label: string; tier: Tier; plugin: string | null }): Job {
    const id = shortId((candidate) => jobs.has(candidate) || existsSync(dirOf(candidate)));
    const location = scrubbedSource(source);
    const info: ImportInfo = {
      id,
      source: location,
      label: extra.label,
      kind: null,
      status: 'fetching',
      updateOf: extra.updateOf,
      agentId: null,
      tier: extra.tier,
      startedAt: now(),
      endedAt: null,
      progress: [],
      choices: [],
      error: null,
      review: null,
      usage: null,
      pipelineId: null,
    };
    const job: Job = {
      info,
      data: { location, root: null, hash: null, ref: null, plugin: extra.plugin },
      abort: new AbortController(),
      choose: null,
      running: Promise.resolve(),
      accepting: false,
    };
    jobs.set(id, job);
    mkdirSync(dirOf(id), { recursive: true });
    set(job, {});
    return job;
  }

  /** Waits for `imports.choose`, unless an update already knows the plugin. */
  function choice(job: Job, choices: ImportInfo['choices']): Promise<string> {
    if (job.data.plugin) {
      const known = choices.find((item) => item.name === job.data.plugin);
      if (!known) throw new Error(`The source no longer lists ${job.data.plugin}.`);
      return Promise.resolve(known.name);
    }
    set(job, { status: 'choosing', choices });
    return new Promise<string>((resolve, reject) => {
      job.choose = resolve;
      job.abort.signal.addEventListener('abort', () => reject(new Error('The import was stopped.')), { once: true });
    });
  }

  /**
   * `want` is the agent and model asked for, if any. `original` is the source as given (pasted text unscrubbed, so the
   * copy reports what it replaced); records keep the scrubbed one.
   */
  async function drive(job: Job, want: Want, original: ImportSource = job.data.location): Promise<void> {
    const { signal } = job.abort;
    const dirs = folders(job.info.id);
    const fetched = await fetchSource({ dataDir, ...fetchDeps }, original, dirs, (line) => say(job, line), signal, true);
    job.data.ref = fetched.ref;
    let origin: Origin | null = fetched.origin;
    set(job, { status: 'reading' });
    const detected = await detectSource(dirs.copy, fetched.copy.entry);
    if (!detected.ok) {
      const problems = detected.problems.map((problem) => `${problem.file}${problem.line ? `:${problem.line}` : ''}: ${problem.message}`);
      throw new Error([detected.message, ...problems].join('\n'));
    }
    let detection: Detection = detected.detection;
    let root = dirs.copy;
    let market: ReadOptions['market'];
    let copy: CopyReport = fetched.copy;

    if (detection.kind === 'claudeMarketplace' || detection.kind === 'codexMarketplace') {
      const list = await readMarketplace(dirs.copy);
      say(job, `Found a marketplace with ${list.choices.length} plugin${list.choices.length === 1 ? '' : 's'}.`);
      const plugin = await choice(job, list.choices);
      job.choose = null;
      const resolved = resolveChoice(list, plugin);
      if (resolved.type === 'refused') throw new Error(`${plugin} can't be imported: ${resolved.reason}`);
      job.data.plugin = plugin;
      set(job, { status: 'reading', label: `${job.info.label} · ${plugin}` });
      if (resolved.type === 'local') {
        const parts = resolved.folder.split('/').filter(Boolean);
        root = join(dirs.copy, ...parts);
        if (origin) origin = { ...origin, dir: join(origin.dir, ...parts) };
      } else {
        const url = `https://github.com/${resolved.repo}${resolved.ref || resolved.subdir ? `/tree/${resolved.ref ?? 'HEAD'}${resolved.subdir ? `/${resolved.subdir}` : ''}` : ''}`;
        // The plugin's own clone goes where the marketplace's was.
        removeTree(dirs.clone);
        const second = await fetchSource({ dataDir, ...fetchDeps }, { type: 'github', url }, { copy: dirs.plugin, clone: dirs.clone }, (line) => say(job, line), signal, true);
        root = dirs.plugin;
        copy = second.copy;
        origin = second.origin;
        job.data.ref = second.ref;
      }
      market = { kind: detection.kind, entry: resolved.entry };
      const inner = await detectSource(root);
      if (!inner.ok) throw new Error(`${plugin}: ${inner.message}`);
      detection = inner.detection;
    } else if (detection.kind === 'archonWorkflow' && detection.workflows.length > 1) {
      const choices = await archonChoices(dirs.copy);
      const picked = await choice(job, choices);
      job.choose = null;
      job.data.plugin = picked;
      set(job, { status: 'reading', label: `${job.info.label} · ${picked}` });
      detection = { ...detection, entry: choices.find((item) => item.name === picked)?.where ?? null };
    }

    let summary = await readSource(root, detection, { name: fetched.name, copy, market });
    job.data.root = root.slice(dirOf(job.info.id).length + 1).replaceAll('\\', '/');
    job.data.hash = treeHash(await fileHashes(root));

    // Outside files the texts use, copied through the same filter, then the source read again with them.
    let outside: Outside = { files: [], records: [] };
    let projectMcp: ProjectMcp | null = null;
    // A clone lives in the import's folder and goes now; a folder on this computer is where values are read later.
    const temporary = origin !== null && isInside(origin.dir, dirOf(job.info.id));
    if (origin) {
      outside = await gatherOutside({ dataDir, summary, origin, root, dest: dirs.outside, homeDir: homedir(), signal });
      if (outside.files.length > 0) {
        summary = await readSource(root, detection, { name: fetched.name, copy, market, outside: { dir: dirs.outside, files: outside.files } });
        say(job, `Found ${outside.files.length} file${outside.files.length === 1 ? '' : 's'} outside the folder that its steps use.`);
      }
      projectMcp = projectMcpOf(origin, temporary);
    }
    removeTree(dirs.clone);
    job.data.sourceDir = origin && !temporary ? origin.dir : null;
    job.data.repoRoot = origin && !temporary ? origin.repoRoot : null;
    job.data.outside = outside.records;
    set(job, { kind: summary.kind });
    say(job, `Read it as ${kindWords(summary.kind)}${summary.detectedBy ? ` (${summary.detectedBy})` : ''}.`);

    const update = job.info.updateOf ? pipelines.entry(job.info.updateOf) : null;
    const record = update?.source;
    // Up to date only when nothing the import reads changed: the folder, the outside files and the importer itself.
    if (record && record.hash === job.data.hash && record.importer === IMPORTER_VERSION && sameOutside(record.outside ?? [], outside.records)) {
      say(job, 'The source is unchanged since the last import.');
      set(job, { status: 'upToDate', endedAt: now() });
      return;
    }

    let result: Extract<FinishResult, { ok: true }>;
    let submitted: unknown;
    let previous: Draft | undefined;
    if (summary.kind === 'pipeline') {
      say(job, 'It already holds a Dashagent pipeline, so no agent is needed.');
      set(job, { status: 'building' });
      submitted = summary.baseline;
      const built = await finishImport({
        summary,
        draft: summary.baseline,
        copy,
        source: root,
        stage: dirs.stage,
        storedKeys: storedKeys(),
        sharedServers: sharedServers(),
        sourceMcp: projectEntries(projectMcp, summary, summary.baseline),
      });
      if (!built.ok) throw new Error(`The pipeline couldn't be built: ${built.problems.join(' ')}`);
      result = built;
    } else {
      previous = record && update ? await previousDraft(record, update.folder) : undefined;
      const routed: Work = { kind: 'import', tier: job.info.tier, ...want };
      const route = await context.routing.pick(routed);
      set(job, { status: 'importing', agentId: route.agentId, route });
      mkdirSync(dirs.work, { recursive: true });
      const accepted = await context.routing.session(
        routed,
        route,
        async (used) => {
          // M6b: the route the session runs on, as the import shows it.
          set(job, { agentId: used.agentId, route: used });
          return runImportSession({
            context,
            label: job.info.id,
            agentId: used.agentId,
            detection: await detectionOf(registry, used.agentId),
            model: used.model,
            modelLabel: used.modelLabel,
            cwd: realpathSync.native(dirs.work),
            root,
            summary,
            copy,
            stage: dirs.stage,
            storedKeys: storedKeys(),
            sharedServers: sharedServers(),
            projectMcp,
            ...(previous ? { previous } : {}),
            signal,
            timeoutMs,
            say: (line) => say(job, line),
            onUsage: (usage) => set(job, { usage }),
          });
        },
        // A session ends in a thrown error, never a failed result; an import stays on the agent you chose.
        () => null,
      );
      result = accepted;
      submitted = accepted.submitted;
      set(job, { status: 'building' });
    }
    job.data.sourceMcp = projectEntries(projectMcp, summary, result.draft);
    writeJsonAtomic(builtFile(job.info.id), { summary, submitted, copy, draft: result.draft } satisfies Built);

    let review: ImportReview = result.review;
    if (previous) review = { ...review, notes: [...review.notes, ...renamedNotes(previous, review)] };
    if (update?.source) {
      const plan = await planUpdate({
        dataDir,
        checkpoints: openCheckpoints({ dataDir, pipelineId: update.id, folder: update.folder }),
        folder: update.folder,
        stage: dirs.stage,
        upstream: update.source.upstream,
        isGenerated: generatedCheck(update.source.generated, review),
        scratch: dirs.scratch,
      });
      review = { ...review, merge: plan.summary };
      say(job, `Compared with your copy: ${plan.summary.updated.length} updated, ${plan.summary.added.length} added, ${plan.summary.removed.length} removed, ${plan.summary.clashes.length} clash${plan.summary.clashes.length === 1 ? '' : 'es'}.`);
    }
    set(job, { status: 'ready', review, endedAt: now() });
  }

  function launch(job: Job, want: Want, original?: ImportSource): void {
    job.running = drive(job, want, original)
      .catch((error: unknown) => {
        if (job.info.status === 'discarded') return;
        fail(job, job.abort.signal.aborted ? 'The import was stopped.' : (error as Error).message);
      })
      .finally(() => {
        job.choose = null;
        removeTree(folders(job.info.id).clone);
      });
  }

  async function start(params: { source: ImportSource; agentId?: AgentId | null; tier?: Tier; model?: string }): Promise<ImportInfo> {
    const job = newJob(params.source, { updateOf: null, label: sourceLabel(params.source), tier: params.tier ?? DEFAULT_IMPORT_TIER, plugin: null });
    launch(job, { wanted: params.agentId, model: params.model }, params.source);
    return job.info;
  }

  async function update(params: { pipelineId: string; agentId?: AgentId | null; tier?: Tier; model?: string }): Promise<ImportInfo> {
    const item = pipelines.entry(params.pipelineId);
    if (!item.source) throw new Error("This pipeline wasn't imported, so there's no source to update it from.");
    const busy = [...jobs.values()].find((job) => job.info.updateOf === item.id && (UNFINISHED.has(job.info.status) || job.info.status === 'ready'));
    if (busy) throw new Error('An update of this pipeline is already open. Accept or discard it first.');
    const job = newJob(item.source.location, { updateOf: item.id, label: sourceLabel(item.source.location), tier: params.tier ?? DEFAULT_IMPORT_TIER, plugin: item.source.plugin });
    launch(job, {
      wanted: params.agentId ?? item.settings.agentId,
      wantedBy: params.agentId ? 'request' : 'pipeline',
      model: params.model,
      pipelineId: item.id,
    });
    return job.info;
  }

  function choose({ importId, plugin }: { importId: string; plugin: string }): ImportInfo {
    const job = jobOf(importId);
    if (job.info.status !== 'choosing' || !job.choose) throw new Error("This import isn't waiting for a choice any more.");
    const option = job.info.choices.find((item) => item.name === plugin);
    if (!option) throw new Error(`There is no ${plugin} to choose.`);
    if (!option.supported) throw new Error(`${plugin} can't be imported: ${option.reason ?? 'its source type is not supported.'}`);
    job.choose(plugin);
    job.choose = null;
    return job.info;
  }

  function file({ importId, path }: { importId: string; path: string }) {
    const job = jobOf(importId);
    if (job.info.status !== 'ready' || !job.info.review?.files.some((item) => item.path === path)) throw new Error(`${path} isn't part of this import.`);
    const full = join(folders(importId).stage, ...path.split('/'));
    const data = readFileSync(full);
    if (data.subarray(0, 8192).includes(0)) return { path, text: '(A binary file.)', truncated: false };
    const text = data.toString('utf8');
    return { path, text: text.slice(0, FILE_LIMIT), truncated: text.length > FILE_LIMIT };
  }

  async function accept(params: { importId: string; mode: PermissionMode; name?: string; include?: string[]; leaveOut?: string[] }): Promise<PipelineDetail> {
    const job = jobOf(params.importId);
    if (job.info.status !== 'ready' || !job.info.review) throw new Error('Only a ready import can be accepted.');
    if (job.accepting) throw new Error('This import is already being accepted.');
    job.accepting = true;
    try {
      const pipelineId = job.info.updateOf ? await acceptUpdate(job, params) : await acceptNew(job, params);
      set(job, { status: 'accepted', pipelineId, endedAt: now() });
      for (const dir of ['src', 'p', 'w', 'stage', 'm', 'outside', 'r']) removeTree(join(dirOf(job.info.id), dir));
      rmSync(builtFile(job.info.id), { force: true });
      return pipelines.detail(pipelineId);
    } finally {
      job.accepting = false;
    }
  }

  /** What `built.json` holds, or null when it's missing or unreadable (an import from before it was kept). */
  function readBuilt(job: Job): Built | null {
    try {
      return JSON.parse(readFileSync(builtFile(job.info.id), 'utf8')) as Built;
    } catch {
      return null;
    }
  }

  /**
   * The stage as the user accepts it. Outside files switched off: a rebuild without them (a file the steps need stays in
   * `requirements.files`). Bundled servers left out: dropped from `.mcp.json`, and each agent's files made again. Both
   * happen in a copy that replaces the stage only when it loads, so a failed accept can be tried again.
   */
  async function prepareStage(job: Job, params: { include?: string[]; leaveOut?: string[] }): Promise<Prepared> {
    const dirs = folders(job.info.id);
    const shown = job.info.review!;
    const built = readBuilt(job);
    const offered = shown.outside ?? [];
    const wanted = params.include;
    const include = wanted === undefined ? undefined : offered.filter((file) => wanted.includes(file.to) || wanted.includes(file.from)).map((file) => file.to);
    const switchedOff = include !== undefined && include.length < offered.length;
    const leaveOut = [...new Set(params.leaveOut ?? [])].filter((name) => shown.mcpServers.some((server) => server.name === name));
    if (!switchedOff && leaveOut.length === 0) return { review: shown, generated: generatedOf(shown), draft: built?.draft ?? null };

    let review = shown;
    let draft = built?.draft ?? null;
    removeTree(dirs.rebuild);
    if (switchedOff) {
      if (!built || job.data.root === null) throw new Error("This import can't leave out files any more: import it again, or accept it with every file.");
      const rebuilt = await finishImport({
        summary: built.summary,
        draft: built.submitted,
        copy: built.copy,
        source: join(dirOf(job.info.id), ...job.data.root.split('/')),
        stage: dirs.rebuild,
        storedKeys: storedKeys(),
        include,
        sharedServers: sharedServers(),
        sourceMcp: job.data.sourceMcp ?? [],
      });
      if (!rebuilt.ok) {
        removeTree(dirs.rebuild);
        throw new Error(`The pipeline couldn't be built without those files: ${rebuilt.problems.join(' ')}`);
      }
      review = { ...rebuilt.review, notes: [...new Set([...rebuilt.review.notes, ...shown.notes])], merge: shown.merge };
      draft = rebuilt.draft;
    } else {
      cpSync(dirs.stage, dirs.rebuild, { recursive: true });
    }
    let generated = generatedOf(review);
    if (leaveOut.length > 0) {
      try {
        generated = await leaveOutServers(dirs.rebuild, leaveOut, generated, `${dirs.scratch}-lo`);
      } catch (error) {
        removeTree(dirs.rebuild);
        throw error;
      }
      review = {
        ...review,
        mcpServers: review.mcpServers.filter((server) => !leaveOut.includes(server.name)),
        mcpNeeds: review.mcpNeeds?.map((need) => (need.metBy === 'bundled' && leaveOut.includes(need.name) ? { ...need, metBy: 'none' as const } : need)),
      };
    }
    removeTree(dirs.stage);
    renameSync(dirs.rebuild, dirs.stage);
    set(job, { review });
    return { review, generated, draft };
  }

  /**
   * Links what the accepted review offers to link: a declared key to a stored key of the same name, and an MCP need met
   * by a project `.mcp.json` entry to that entry, added to the app as a shared server (with key slots, never values).
   * Same-named shared servers aren't linked here: onboarding offers them. Runs before the safety pin, which reads links.
   */
  async function linkAccepted(job: Job, pipelineId: string, review: ImportReview, leaveOut: readonly string[]): Promise<void> {
    const setup = readSetup(dataDir, pipelineId);
    const stored = storedKeys();
    const keys = Object.fromEntries(review.keys.filter((key) => stored.includes(key.name) && boundKey(setup, key.name) === null).map((key) => [key.name, key.name]));
    const mcp: Record<string, string> = {};
    for (const need of review.mcpNeeds ?? []) {
      if (need.metBy !== 'source' || leaveOut.includes(need.name)) continue;
      const servers = context.settings.get().mcpServers;
      const linked = linkedServer(setup, need.name);
      if (linked && servers.some((server) => server.id === linked)) continue;
      const entry = job.data.sourceMcp?.find((item) => item.name === need.name);
      if (!entry?.transport) continue;
      try {
        const existing = servers.find((server) => server.name === need.name);
        const server = existing ?? (await context.call('mcp.add', { name: need.name, title: need.title, registryName: null, transport: entry.transport }));
        mcp[need.name] = server.id;
        if (!existing) say(job, `Added the MCP server ${need.name} to Dashagent, from ${entry.file}.`);
      } catch (error) {
        say(job, `Couldn't add the MCP server ${need.name}: ${(error as Error).message}`);
      }
    }
    linkAndClear(dataDir, pipelineId, { keys, mcp });
  }

  async function acceptNew(job: Job, params: { mode: PermissionMode; name?: string; include?: string[]; leaveOut?: string[] }): Promise<string> {
    const prepared = await prepareStage(job, params);
    const { review } = prepared;
    const stage = folders(job.info.id).stage;
    mkdirSync(pipelinesDir, { recursive: true });
    const parent = realpathSync.native(pipelinesDir);
    const folder = join(parent, folderSlug(params.name ?? review.name, (slug) => existsSync(join(parent, slug))));
    move(stage, folder);
    let registered: string | null = null;
    try {
      const item = await pipelines.register({
        folder,
        mode: params.mode,
        source: async (_id, checkpoints) => {
          // The snapshot is the build as the source made it; a rename is the user's own edit after it, so an update keeps it.
          const head = (await checkpoints.head()) as string;
          await checkpoints.setRef(UPSTREAM_REF, head);
          return sourceRecord(job, head, prepared.generated, prepared.draft);
        },
      });
      registered = item.id;
      if (params.name && params.name !== review.name) {
        await setPipelineName(folder, params.name);
        await openCheckpoints({ dataDir, pipelineId: item.id, folder }).checkpoint('Rename');
      }
      // Links first: the pin records which shared server each need is linked to.
      await linkAccepted(job, item.id, review, params.leaveOut ?? []);
      // The accepted review is what the user saw: its gates and reservations are pinned (M5b D10).
      const accepted = await loadPipeline(folder);
      if (accepted.ok) await pinSafety(dataDir, item.id, accepted.pipeline, now());
      return item.id;
    } catch (error) {
      // Before the pipeline joined the app, the build goes back to the stage, so the import can be accepted again.
      if (!registered) move(folder, stage);
      throw error;
    }
  }

  async function acceptUpdate(job: Job, params: { mode: PermissionMode; include?: string[]; leaveOut?: string[] }): Promise<string> {
    const item = pipelines.entry(job.info.updateOf!);
    const record = item.source;
    if (!record) throw new Error("This pipeline wasn't imported, so it can't be updated.");
    if (pipelines.isActive(item.id)) throw new Error('A run of this pipeline is still going. Stop it first.');
    const prepared = await prepareStage(job, params);
    const dirs = folders(job.info.id);
    const checkpoints = openCheckpoints({ dataDir, pipelineId: item.id, folder: item.folder });
    await checkpoints.ensureRepo();
    // Local edits get their own commit, so the update is exactly one commit that undo can revert.
    await checkpoints.checkpoint('Changes before update from source');
    const isGenerated = generatedCheck(record.generated, prepared.review);
    const options = { dataDir, checkpoints, folder: item.folder, stage: dirs.stage, upstream: record.upstream, isGenerated, scratch: dirs.scratch };
    const plan = await planUpdate(options);
    const applied = await applyUpdate({ ...options, plan, previousGenerated: record.generated });
    const commit = await checkpoints.checkpoint('Update from source');
    // The update is the app's own write: a chat turn going on now doesn't sweep it into a review (M6).
    if (commit) noteAppWrite(item.id, (await checkpoints.changedFiles(`${commit}~1`, commit)).map((file) => file.path));
    // The merged folder must still load; if it doesn't, the update is taken back at once.
    const merged = await loadPipeline(item.folder);
    if (!merged.ok) {
      if (commit) await checkpoints.undo(commit, 'Undo update from source (the merge did not load)');
      throw new Error(`The merged pipeline doesn't load, so the update was undone: ${merged.problems.map((problem) => `${problem.file}: ${problem.message}`).join(' ')}`);
    }
    await linkAccepted(job, item.id, prepared.review, params.leaveOut ?? []);
    // The accepted update review is what the user saw: its gates and reservations are pinned (M5b D10).
    await pinSafety(dataDir, item.id, merged.pipeline, now());
    const upstream = await checkpoints.snapshot(dirs.stage, record.upstream, 'Import snapshot');
    await checkpoints.setRef(UPSTREAM_REF, upstream);
    pipelines.setSource(item.id, {
      ...sourceRecord(job, upstream, applied.generated, prepared.draft),
      importedAt: record.importedAt,
      updatedAt: now(),
      update: {
        commit,
        previousUpstream: record.upstream,
        previousHash: record.hash,
        previousRef: record.ref,
        previousUpdatedAt: record.updatedAt,
        previousGenerated: record.generated,
        previousImporter: record.importer ?? null,
        previousOutside: record.outside ?? null,
        previousDraft: record.draft,
      },
    });
    if (params.mode !== item.settings.mode) pipelines.setMode(item.id, params.mode);
    if (applied.clashes.length > 0) say(job, `Kept your version of ${applied.clashes.join(', ')}.`);
    return item.id;
  }

  function sourceRecord(job: Job, upstream: string, generated: string[], draft: Draft | null): SourceRecord {
    return {
      kind: job.info.kind ?? 'agentProject',
      label: job.info.label,
      location: job.data.location,
      ref: job.data.ref,
      plugin: job.data.plugin,
      hash: job.data.hash ?? '',
      importedAt: now(),
      updatedAt: null,
      upstream,
      generated,
      update: null,
      importer: IMPORTER_VERSION,
      outside: job.data.outside ?? [],
      ...(draft ? { draft } : {}),
      sourceDir: job.data.sourceDir ?? null,
      repoRoot: job.data.repoRoot ?? null,
    };
  }

  async function undoUpdate({ pipelineId }: { pipelineId: string }): Promise<PipelineDetail> {
    const item = pipelines.entry(pipelineId);
    const record = item.source;
    if (!record?.update) throw new Error('There is no update from source to undo.');
    if (pipelines.isActive(pipelineId)) throw new Error('A run of this pipeline is still going. Stop it first.');
    const checkpoints = openCheckpoints({ dataDir, pipelineId, folder: item.folder });
    const { update: last } = record;
    if (last.commit) {
      try {
        await checkpoints.undo(last.commit, 'Undo update from source');
        noteAppWrite(pipelineId, (await checkpoints.changedFiles(`${last.commit}~1`, last.commit)).map((file) => file.path));
      } catch (error) {
        if (error instanceof UndoConflictError) throw new Error(`Can't undo the update: ${error.files.join(', ') || 'some files'} changed since.`);
        throw error;
      }
    }
    await checkpoints.setRef(UPSTREAM_REF, last.previousUpstream);
    // What the folder holds again is the previous import, so "up to date" compares with that one.
    pipelines.setSource(pipelineId, {
      ...record,
      upstream: last.previousUpstream,
      hash: last.previousHash,
      ref: last.previousRef,
      updatedAt: last.previousUpdatedAt,
      generated: last.previousGenerated,
      importer: last.previousImporter ?? undefined,
      outside: last.previousOutside ?? undefined,
      draft: last.previousDraft,
      update: null,
    });
    return pipelines.detail(pipelineId);
  }

  async function discard({ importId }: { importId: string }): Promise<Record<string, never>> {
    const job = jobOf(importId);
    if (job.info.status === 'accepted') throw new Error('This import was already accepted. Remove the pipeline instead.');
    if (job.accepting) throw new Error('This import is being accepted.');
    job.abort.abort();
    // The session closes (its process tree ends) before its folder goes, or Windows keeps it busy.
    await job.running;
    job.info = { ...job.info, status: 'discarded', endedAt: job.info.endedAt ?? now() };
    context.emit({ name: 'imports.changed', payload: job.info });
    jobs.delete(importId);
    removeTree(dirOf(importId));
    return {};
  }

  const handlers: HandlerGroup<ImportMethods> = {
    'imports.start': start,
    'imports.update': update,
    'imports.choose': choose,
    'imports.get': ({ importId }) => jobOf(importId).info,
    'imports.list': () =>
      [...jobs.values()]
        .map((job) => job.info)
        .filter((info) => info.status !== 'discarded')
        .sort((a, b) => b.startedAt - a.startedAt),
    'imports.file': file,
    'imports.accept': accept,
    'imports.discard': discard,
    'pipelines.undoUpdate': undoUpdate,
  };

  return {
    handlers,
    async closeAll(): Promise<void> {
      for (const job of jobs.values()) job.abort.abort();
      await Promise.allSettled([...jobs.values()].map((job) => job.running));
    },
  };
}

/** Moves the stage into the pipelines folder; across volumes, a copy then a delete. */
function move(from: string, to: string): void {
  try {
    renameSync(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw new Error(`Couldn't write the pipeline folder: ${(error as Error).message}`);
    cpSync(from, to, { recursive: true, errorOnExist: true, force: false });
    removeTree(from);
  }
  if (!statSync(to).isDirectory()) throw new Error("Couldn't write the pipeline folder.");
}

const generatedOf = (review: ImportReview) => review.files.filter((file) => file.kind === 'generated').map((file) => file.path);

/** One predicate for base, ours and theirs: the last import's generated files and the new build's. */
function generatedCheck(previous: readonly string[], review: ImportReview): (path: string) => boolean {
  const all = new Set([...previous, ...generatedOf(review)]);
  return (path) => all.has(path);
}

function kindWords(kind: ImportReview['kind']): string {
  const words: Record<ImportReview['kind'], string> = {
    pipeline: 'a Dashagent pipeline',
    agentProject: 'an agent project',
    claudePlugin: 'a Claude plugin',
    claudeMarketplace: 'a plugin from a Claude marketplace',
    codexPlugin: 'a Codex plugin',
    codexMarketplace: 'a plugin from a Codex marketplace',
    skill: 'a skill',
    mcpServer: 'an MCP server',
    gooseRecipe: 'a Goose recipe',
    archonWorkflow: 'an Archon workflow',
  };
  return words[kind];
}

/**
 * The project `.mcp.json` above the source, named relative to it (`../.mcp.json`). A folder's is read at each submit;
 * a clone's is read now, before the clone goes, and kept in memory only.
 */
function projectMcpOf(origin: Origin, temporary: boolean): ProjectMcp | null {
  const path = projectMcpPath({ sourceDir: origin.dir, repoRoot: origin.repoRoot }, homedir());
  if (!path) return null;
  const file = relative(origin.dir, path).replaceAll('\\', '/');
  if (!temporary) return { file, read: () => readProjectMcp(path) };
  const text = readProjectMcp(path);
  return { file, read: () => text };
}

/** An update's baseline: the draft the last import accepted, or, for an import from before drafts were kept, the folder's. */
async function previousDraft(record: SourceRecord, folder: string): Promise<Draft | undefined> {
  const stored = Draft.safeParse(record.draft);
  if (stored.success) return stored.data;
  return draftFromPipeline(folder).catch(() => undefined);
}

/** A step id or agent name the last import had and this one doesn't: the review's risk notes. */
function renamedNotes(previous: Draft, review: ImportReview): string[] {
  const steps = new Set(review.steps.map((step) => step.id));
  const agents = new Set(review.agents.map((agent) => agent.name));
  const notes: string[] = [];
  for (const id of new Set((previous.steps ?? []).map((step) => step.id ?? step.agent))) {
    if (!steps.has(id)) notes.push(`The step "${id}" from the last import isn't in this one: it was renamed or removed. Check the runs, schedules and dashboards that use it.`);
  }
  for (const agent of previous.agents) {
    if (!agents.has(agent.name)) notes.push(`The agent "${agent.name}" from the last import isn't in this one: it was renamed or removed.`);
  }
  return notes;
}

/** Drops bundled servers from a built folder's `.mcp.json`, makes each agent's files again, and checks it still loads. */
async function leaveOutServers(folder: string, names: string[], previous: string[], work: string): Promise<string[]> {
  const file = join(folder, '.mcp.json');
  if (existsSync(file)) {
    const config = JSON.parse(readFileSync(file, 'utf8')) as { mcpServers?: Record<string, unknown> };
    const servers = { ...(config.mcpServers ?? {}) };
    for (const name of names) delete servers[name];
    if (Object.keys(servers).length === 0) rmSync(file);
    else writeFileSync(file, `${JSON.stringify({ ...config, mcpServers: servers }, null, 2)}\n`);
  }
  const generated = await regenerateNativeFiles(folder, work, previous.filter((path) => existsSync(join(folder, ...path.split('/')))));
  const loaded = await loadPipeline(folder);
  if (!loaded.ok) {
    throw new Error(`The pipeline doesn't load without ${names.join(', ')}: ${loaded.problems.map((problem) => `${problem.file}: ${problem.message}`).join(' ')}`);
  }
  return generated;
}
