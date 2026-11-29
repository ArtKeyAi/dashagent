import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { checkInputs, defaultRunner, gateFor, loadSuite, MANIFEST_FILE, NO_DECLARES, type DeclaredStep, type LoadResult, type Suite } from '@dashagent/suite';
import type {
  AgentId,
  InputValues,
  McpServer,
  PermissionMode,
  SuiteDetail,
  SuiteSettings,
  SuiteSetup,
  SuiteSummary,
  RequirementItem,
  RunInfo,
  RunnerKind,
  StepInfo,
  TerminalLaunch,
  WorkflowInfo,
} from '@dashagent/types';
import type { CallOrigin, ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';
import { createRecords } from '../records';
import { createRuns, problemText, type DecideGate } from '../runs';
import { removeTree } from '../remove-tree';
import { checkpointsGitDir, openCheckpoints, type Checkpoints } from './checkpoints';
import { launchTerminal as defaultLaunchTerminal, type LaunchTerminal } from '../terminal';
import { findPackages, installDepsScript } from './deps';
import { checkRequirements, requirementIds, requirementsInput, type ConnectDeps } from './requirements';
import { effectiveFor, pinSafety, registerSharedServers, safetyState } from './safety';
import { missingSetup, readSetup, saveSetup, setupState } from './setup';
import { suiteSource, type SourceRecord } from './source';
import { copySuiteFolder, folderSlug, openSuiteStore, shortId, type SuiteEntry } from './store';
import { stepRouting } from '../routing/work';

/** Suites and their runs (M3 task 4), with their onboarding setup (M4). */

export type SuiteMethods =
  | 'suites.list'
  | 'suites.get'
  | 'suites.add'
  | 'suites.remove'
  | 'suites.update'
  | 'suites.setup'
  | 'suites.setSetup'
  | 'suites.requirements'
  | 'suites.installDeps'
  | 'runs.start'
  | 'runs.stop'
  | 'runs.resume'
  | 'runs.list'
  | 'runs.get'
  | 'runs.answer'
  | 'runs.decide'
  | 'runs.feedback'
  | 'runs.undo'
  | 'runs.estimate'
  | 'runs.task'
  | 'runs.script'
  | 'records.collections'
  | 'records.list'
  | 'records.get'
  | 'records.upsert'
  | 'records.delete'
  | 'records.history'
  | 'records.problems'
  | 'suites.safety'
  | 'suites.confirmSafety';

const samePath = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/** M6: `enabled: false` on a step turned off; absent on one that runs. */
const offFlag = (step: DeclaredStep) => (step.enabled ? {} : { enabled: false });

/**
 * A step as the app shows it, on or off (M6). Its gate is the one that holds for its agent or script wherever it runs
 * (M5b D8).
 */
function stepInfo(suite: Suite, step: DeclaredStep): StepInfo {
  const target = step.script ? { kind: 'script' as const, ref: step.script.ref } : { kind: 'agent' as const, name: step.agent };
  const title = step.script
    ? (suite.scripts.find((script) => script.name === step.script?.ref)?.title ?? step.script.ref)
    : (suite.agents.find((agent) => agent.name === step.agent)?.description ?? step.agent);
  return {
    id: step.id,
    agent: step.agent,
    title,
    tier: step.tier,
    gate: gateFor(suite, target),
    outputs: step.outputs,
    locks: step.locks,
    script: step.script?.ref ?? null,
    ...offFlag(step),
    // M6b: the kind of work (declared or inferred) and the model hint, for the editor's model picker.
    ...(step.script ? {} : stepRouting(suite, step)),
  };
}

/** The workflows (M5b), `default` first, each with every step, turned off ones marked (M6). */
function workflowInfos(suite: Suite): WorkflowInfo[] {
  return suite.workflows.map((workflow) => ({
    id: workflow.id,
    title: workflow.title,
    description: workflow.description,
    kind: workflow.kind,
    inputs: workflow.inputs,
    steps: workflow.allSteps.map((step) => stepInfo(suite, step)),
    agents: workflow.agents,
    maxTurns: workflow.maxTurns,
    outputs: workflow.outputs,
    instructions: workflow.instructions,
    tier: workflow.tier,
  }));
}

async function load(folder: string): Promise<LoadResult> {
  if (!existsSync(folder)) {
    return { ok: false, name: basename(folder), problems: [{ file: '.', line: null, message: `The folder is missing: ${folder}` }] };
  }
  try {
    return await loadSuite(folder);
  } catch (error) {
    return { ok: false, name: basename(folder), problems: [{ file: '.', line: null, message: (error as Error).message }] };
  }
}

/** What the import service needs from the suites: registering a suite it built, and its source record. */
export interface SuiteInternals {
  entry(suiteId: string): SuiteEntry;
  /** Registers a folder already in the suites folder, after its first checkpoint; `source` records where it came from. */
  register(options: {
    folder: string;
    mode: PermissionMode;
    source: (suiteId: string, checkpoints: Checkpoints) => Promise<SourceRecord>;
  }): Promise<SuiteEntry>;
  setSource(suiteId: string, source: SourceRecord): void;
  setMode(suiteId: string, mode: PermissionMode): void;
  /** True while a run of the suite is going or waiting. */
  isActive(suiteId: string): boolean;
  /** Decides a gate, recording whether a dashboard did (M5 decision 5). */
  decide: DecideGate;
  /** M6: keeps a run's recorded outcome. */
  setOutcome(runId: string, values: Record<string, string | number | boolean | null>): Promise<RunInfo> | RunInfo;
  detail(suiteId: string): Promise<SuiteDetail>;
}

/** What the suite service gets from the rest of the app: MCP sign-in and the source project, and the visible terminal. */
export interface SuiteServiceDeps extends ConnectDeps {
  launchTerminal?: LaunchTerminal;
}

/**
 * Names linked to one stored key or shared server where one name is reserved and another isn't (or is someone else's):
 * the reserved value would reach sessions the reservation keeps it from.
 */
function sharedLinks(what: string, links: Record<string, string | null>, reserved: Map<string, string>, servers: McpServer[] = []): string[] {
  const byTarget = new Map<string, string[]>();
  for (const [name, target] of Object.entries(links)) if (target) byTarget.set(target, [...(byTarget.get(target) ?? []), name]);
  const problems: string[] = [];
  for (const [target, names] of byTarget) {
    if (new Set(names.map((name) => reserved.get(name) ?? 'none')).size < 2) continue;
    const owned = names.find((name) => reserved.has(name))!;
    const shown = servers.find((server) => server.id === target)?.name ?? target;
    problems.push(`The ${what} ${shown} is linked to ${owned}, which ${reserved.get(owned)!.replace(':', ' ')} reserves, so it can't also be linked to ${names.filter((name) => name !== owned).join(', ')}.`);
  }
  return problems;
}

export function createSuiteService(
  context: ServiceContext,
  now: () => number = Date.now,
  { launchTerminal = defaultLaunchTerminal, ...connect }: SuiteServiceDeps = {},
): HandlerGroup<SuiteMethods> & { closeAll(): Promise<void>; internals: SuiteInternals } {
  const { dataDir, suitesDir } = context;
  const store = openSuiteStore(dataDir);
  // Reserved MCP needs pin the slot names of the shared server they're linked to (`needLinks`).
  registerSharedServers(dataDir, () => context.settings.get().mcpServers);

  let emitting: Promise<void> = Promise.resolve();
  function emitSuites(): void {
    emitting = emitting
      .then(async () => context.emit({ name: 'suites.changed', payload: await list() }))
      .catch((error: unknown) => console.error("[orchestrator] Couldn't send the suites:", error));
  }

  const records = createRecords({ context, entry: store.get, now });
  const runs = createRuns({
    context,
    entry: store.get,
    suiteIds: () => store.list().map((item) => item.id),
    records,
    onStateChange: emitSuites,
    now,
    connect,
  });

  async function summary(item: SuiteEntry, loaded?: LoadResult): Promise<SuiteSummary> {
    const result = loaded ?? (await load(item.folder));
    const suite = result.ok ? result.suite : null;
    const last = runs.latest(item.id);
    // M6: waiting when any run waits for you, not only the latest; otherwise where the latest run stands.
    const state = runs.waiting(item.id) ? 'waiting' : last?.status === 'running' || last?.status === 'failed' ? last.status : 'idle';
    return {
      id: item.id,
      name: suite?.name ?? (result.ok ? item.id : result.name),
      description: suite?.description ?? null,
      folder: item.folder,
      settings: {
        mode: item.settings.mode,
        runner: item.settings.runner ?? (suite ? defaultRunner(suite) : 'steps'),
        alwaysAsk: item.settings.alwaysAsk,
        agentId: item.settings.agentId,
        ...(item.settings.models ? { models: item.settings.models } : {}),
      },
      state,
      lastRunAt: last?.startedAt ?? null,
      problems: result.ok ? [] : result.problems,
    };
  }

  async function detail(item: SuiteEntry): Promise<SuiteDetail> {
    const loaded = await load(item.folder);
    const suite = loaded.ok ? loaded.suite : null;
    const description = (agent: string) => suite?.agents.find((candidate) => candidate.name === agent)?.description ?? agent;
    return {
      ...(await summary(item, loaded)),
      declares: suite?.declares ?? NO_DECLARES,
      source: suiteSource(item.source),
      needsSetup: suite
        ? missingSetup(suite.declares, readSetup(dataDir, item.id), context.settings.get().keys.map((key) => key.name)).length > 0
        : false,
      hasManifest: suite?.hasManifest ?? existsSync(join(item.folder, MANIFEST_FILE)),
      declaredRunner: suite?.declaredRunner ?? null,
      coordinator: suite?.coordinator ?? null,
      inputs: suite?.inputs ?? [],
      // Every top-level step, turned off ones marked (M6), as the default workflow lists them.
      steps:
        suite?.allSteps.map((step) => ({
          id: step.id,
          agent: step.agent,
          title: description(step.agent),
          tier: step.tier,
          gate: step.gate,
          outputs: step.outputs,
          locks: step.locks,
          ...offFlag(step),
        })) ?? [],
      agents: suite?.agents.map((agent) => ({ name: agent.name, description: agent.description, tier: agent.tier })) ?? [],
      workflows: suite ? workflowInfos(suite) : [],
    };
  }

  function list(): Promise<SuiteSummary[]> {
    return Promise.all(store.list().map((item) => summary(item)));
  }

  async function add({ path }: { path: string }): Promise<SuiteDetail> {
    const source = resolve(path);
    if (!existsSync(source) || !statSync(source).isDirectory()) throw new Error(`There is no folder at ${source}.`);
    const real = realpathSync.native(source);
    if (store.list().some((item) => samePath(item.folder, real))) throw new Error('This suite is already in the app.');
    const loaded = await loadSuite(real);
    if (!loaded.ok) throw new Error(`This folder isn't a suite: ${problemText(loaded.problems)}`);

    mkdirSync(suitesDir, { recursive: true });
    const root = realpathSync.native(suitesDir);
    let folder = real;
    // A folder already in the suites folder (one removed earlier, say) is added where it is.
    if (!samePath(dirname(real), root)) {
      folder = join(root, folderSlug(loaded.suite.name, (slug) => existsSync(join(root, slug))));
      try {
        copySuiteFolder(real, folder);
      } catch (error) {
        removeTree(folder);
        throw new Error(`Couldn't copy the suite: ${(error as Error).message}`);
      }
    }

    const item: SuiteEntry = {
      id: shortId((id) => store.list().some((candidate) => candidate.id === id)),
      folder,
      settings: { mode: 'manual', runner: null, alwaysAsk: true, agentId: null },
      addedAt: now(),
    };
    try {
      await openCheckpoints({ dataDir, suiteId: item.id, folder }).ensureRepo();
    } catch (error) {
      // Leave nothing behind: no half-made copy, no history without a suite.
      if (folder !== real) removeTree(folder);
      removeTree(checkpointsGitDir(dataDir, item.id));
      throw new Error(`Couldn't start the suite's history: ${(error as Error).message}`);
    }
    store.add(item);
    // Its safety settings as they are now are what the user added (M5b D10): later edits wait for their click.
    await pinSafety(dataDir, item.id, loaded.suite, now());
    emitSuites();
    return detail(item);
  }

  async function loadOrThrow(suiteId: string): Promise<Suite> {
    const result = await load(store.get(suiteId).folder);
    if (!result.ok) throw new Error(`This suite doesn't load: ${problemText(result.problems)}`);
    return result.suite;
  }

  /** The changes to gates and reservations since they were pinned; they wait for the user's click (D10). */
  async function safety({ suiteId }: { suiteId: string }) {
    return safetyState(dataDir, suiteId, await loadOrThrow(suiteId));
  }

  /** The user's click in the app: the settings as they are now become the pinned ones. Never a chat tool or a dashboard call. */
  async function confirmSafety({ suiteId }: { suiteId: string }, origin?: CallOrigin) {
    if (origin && origin.by !== 'host') throw new Error('Confirm safety changes in the app.');
    const suite = await loadOrThrow(suiteId);
    await pinSafety(dataDir, suiteId, suite, now());
    emitSuites();
    return safetyState(dataDir, suiteId, suite);
  }

  async function update(params: {
    suiteId: string;
    mode?: PermissionMode;
    runner?: RunnerKind;
    alwaysAsk?: boolean;
    agentId?: AgentId | null;
    models?: SuiteSettings['models'];
  }): Promise<SuiteDetail> {
    const item = store.get(params.suiteId);
    if (params.runner === 'steps') {
      const loaded = await load(item.folder);
      if (loaded.ok && loaded.suite.steps.length === 0) {
        throw new Error('This suite has no steps yet. Use "Optimize into steps" to write a suite.yaml first.');
      }
    }
    const change: Partial<SuiteEntry['settings']> = {};
    if (params.mode !== undefined) change.mode = params.mode;
    if (params.runner !== undefined) change.runner = params.runner;
    if (params.alwaysAsk !== undefined) change.alwaysAsk = params.alwaysAsk;
    if (params.agentId !== undefined) change.agentId = params.agentId;
    if (params.models !== undefined) change.models = params.models;
    const next = store.update(params.suiteId, change);
    emitSuites();
    return detail(next);
  }

  const storedKeys = () => context.settings.get().keys.map((key) => key.name);

  async function setup({ suiteId }: { suiteId: string }): Promise<SuiteSetup> {
    const item = store.get(suiteId);
    const loaded = await load(item.folder);
    return setupState(loaded.ok ? loaded.suite.declares : NO_DECLARES, readSetup(dataDir, suiteId), storedKeys());
  }

  /**
   * Saves what's given, each part checked; absent parts stay as saved. The setup values (each checked like a run input),
   * which stored key each declared key uses, which shared server each MCP need is linked to, and what the user set to
   * "Run without it". Links and skips are the user's call: a dashboard, or a chat turn a dashboard started, can't change them.
   */
  async function setSetup(
    params: { suiteId: string; values?: InputValues; keys?: Record<string, string | null>; mcp?: Record<string, string | null>; skip?: string[] },
    origin?: CallOrigin,
  ): Promise<SuiteSetup> {
    const item = store.get(params.suiteId);
    const loaded = await load(item.folder);
    if (!loaded.ok) throw new Error(`This suite doesn't load: ${problemText(loaded.problems)}`);
    const { declares } = loaded.suite;
    const saved = readSetup(dataDir, item.id);
    const byDashboard = origin?.by === 'dashboard' || !!origin?.fromDashboard;
    const problems: string[] = [];

    let values = saved.values;
    if (params.values) {
      values = {};
      for (const field of declares.setup) {
        const value = params.values[field.id];
        if (value === undefined || value === '') continue;
        // A required field may stay empty while the form is being filled in; the run checks it. Types are checked here.
        const checked = checkInputs([{ ...field, required: false, default: null }], { [field.id]: value });
        if (checked.ok) Object.assign(values, checked.values);
        else problems.push(...checked.problems.map((problem) => problem.message));
      }
      const unknown = Object.keys(params.values).filter((id) => !declares.setup.some((field) => field.id === id));
      if (unknown.length > 0) problems.push(`This suite has no setup field ${unknown.join(', ')}.`);
    }

    const stored = storedKeys();
    const keys = { ...saved.keys };
    for (const [name, bound] of Object.entries(params.keys ?? {})) {
      if (!declares.keys.some((key) => key.name === name)) problems.push(`${name} isn't a key this suite declares.`);
      else if (bound !== null && !stored.includes(bound)) problems.push(`There is no stored key named ${bound}. Store it first.`);
      else keys[name] = bound;
    }
    if (byDashboard && Object.keys(params.keys ?? {}).some((name) => (saved.keys[name] ?? null) !== (keys[name] ?? null))) {
      problems.push('Only you can link keys, from the app or in your own words in the chat.');
    }

    const mcp = { ...(saved.mcp ?? {}) };
    const servers = context.settings.get().mcpServers;
    for (const [need, serverId] of Object.entries(params.mcp ?? {})) {
      if (!(declares.requirements.mcp ?? []).some((item) => item.name === need)) problems.push(`${need} isn't an MCP server this suite needs.`);
      else if (serverId !== null && !servers.some((server) => server.id === serverId)) problems.push(`There is no MCP server ${serverId} in the app. Add it on the Environment page first.`);
      else mcp[need] = serverId;
    }
    if (byDashboard && Object.keys(params.mcp ?? {}).some((need) => (saved.mcp?.[need] ?? null) !== (mcp[need] ?? null))) {
      problems.push('Only you can link MCP servers, from the app or in your own words in the chat.');
    }

    let skip = saved.skip ?? [];
    if (params.skip) {
      const known = requirementIds(declares, findPackages(item.folder));
      const unknown = params.skip.filter((id) => !known.has(id));
      if (unknown.length > 0) problems.push(`This suite doesn't need ${unknown.join(', ')}. Use ids from its requirements, such as mcp:<name> or key:<NAME>.`);
      const next = [...new Set(params.skip)];
      if (byDashboard && (next.length !== skip.length || next.some((id) => !skip.includes(id)))) {
        problems.push('Only you can choose to run without something, from the app or in your own words in the chat.');
      }
      skip = next;
    }

    // A saved key or shared server linked to a reserved key or need can't also be linked to one its owner doesn't
    // reserve: its value would reach the sessions the reservation keeps it from. Pinned reservations count until the
    // user confirms a change.
    const effective = await effectiveFor(dataDir, item.id, loaded.suite);
    problems.push(...sharedLinks('saved key', keys, effective.reservedKeys), ...sharedLinks('MCP server', mcp, effective.reservedServers, servers));
    if (problems.length > 0) throw new Error(problems.join(' '));
    saveSetup(dataDir, item.id, {
      ...saved,
      version: 1,
      values,
      keys,
      ...(Object.keys(mcp).length > 0 ? { mcp } : {}),
      ...(skip.length > 0 || saved.skip ? { skip } : {}),
    });
    emitSuites();
    return setupState(declares, readSetup(dataDir, item.id), stored);
  }

  /** What a run needs, met or not, with the ways to meet each (onboarding's checklist, the chat's `suites_requirements`). */
  async function requirements({ suiteId }: { suiteId: string }): Promise<RequirementItem[]> {
    return checkRequirements(await requirementsInput(context, suiteId, await loadOrThrow(suiteId), connect));
  }

  /** Runs `npm install --ignore-scripts` in a visible terminal, in a folder the requirements check found (`deps:<folder>`). */
  async function installDeps({ suiteId, folder }: { suiteId: string; folder: string }): Promise<TerminalLaunch> {
    const item = store.get(suiteId);
    const wanted = folder.replaceAll('\\', '/').replace(/\/+$/, '') || '.';
    const found = findPackages(item.folder).find((pkg) => pkg.folder === wanted);
    if (!found) throw new Error(`There's no package.json with dependencies at ${wanted} in this suite.`);
    const label = found.folder === '.' ? 'the suite folder' : found.folder;
    return launchTerminal(installDepsScript(join(item.folder, ...found.folder.split('/'))), `Install dependencies in ${label}`);
  }

  const internals: SuiteInternals = {
    entry: store.get,
    async register({ folder, mode, source }) {
      const id = shortId((candidate) => store.list().some((item) => item.id === candidate));
      const checkpoints = openCheckpoints({ dataDir, suiteId: id, folder });
      try {
        await checkpoints.ensureRepo();
        const item: SuiteEntry = {
          id,
          folder,
          settings: { mode, runner: null, alwaysAsk: true, agentId: null },
          addedAt: now(),
          source: await source(id, checkpoints),
        };
        store.add(item);
        emitSuites();
        return item;
      } catch (error) {
        removeTree(checkpointsGitDir(dataDir, id));
        throw error;
      }
    },
    setSource(suiteId, source) {
      store.setSource(suiteId, source);
      emitSuites();
    },
    setMode(suiteId, mode) {
      store.update(suiteId, { mode });
      emitSuites();
    },
    isActive: (suiteId) => runs.isActive(suiteId),
    decide: runs.decide,
    setOutcome: (runId, values) => runs.setOutcome(runId, values),
    detail: (suiteId) => detail(store.get(suiteId)),
  };

  return {
    'suites.list': list,
    'suites.get': ({ suiteId }) => detail(store.get(suiteId)),
    'suites.add': add,
    'suites.remove': ({ suiteId }) => {
      store.get(suiteId);
      if (runs.isActive(suiteId)) throw new Error('A run of this suite is still going. Stop it first.');
      store.remove(suiteId);
      emitSuites();
      return {};
    },
    'suites.update': update,
    'suites.setup': setup,
    'suites.setSetup': setSetup,
    'suites.requirements': requirements,
    'suites.installDeps': installDeps,
    'suites.safety': safety,
    'suites.confirmSafety': confirmSafety,
    ...runs.handlers,
    ...records.handlers,
    closeAll: runs.closeAll,
    internals,
  };
}
