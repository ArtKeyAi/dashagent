import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { McpFind, McpNeed, McpServer, PipelineDetail, PipelineSetup } from '@dashagent/types';
import type { CallOrigin, ServiceContext } from '../../context';
import type { HandlerGroup } from '../../handlers';
import { linkSetup, saveSetup } from '../../pipelines/setup';
import type { Work, WorkKind } from '../../routing';
import { detectionOf } from '../../runs/kit';
import { searchRegistry } from '../registry';
import { checkProposal, signInTransport } from './check';
import { fetchFetcher, fetchPage, httpsFetcher, systemLookup, type Lookup } from './fetch';
import { findPrompt, FindStopped, runFindSession } from './session';
import { findsDir, loadFinds, removeFind, saveFind } from './store';

/**
 * "Find it for me" (Connect round 2): a quick model searches the MCP Registry and the vendor's pages for a pipeline's
 * missing MCP server and proposes one; code checks the proposal and probes it for sign-in; the user adds it
 * (`mcp.findAccept`), and nothing runs before that. One live search per pipeline need, in memory and in
 * `<data>/finds/`, each change sent as `mcp.findChanged`.
 */

export type McpFindMethods = 'mcp.find' | 'mcp.findGet' | 'mcp.findAccept' | 'mcp.findDiscard';

export interface McpFindDeps {
  context: Pick<ServiceContext, 'dataDir' | 'settings' | 'emit' | 'call' | 'routing' | 'registry' | 'bridge' | 'activity'>;
  /** True when an HTTP MCP URL offers Dashagent's sign-in (`mcp.probe`). */
  probeSignIn(url: string): Promise<boolean>;
  /** Tests: a fake MCP Registry and web. Without it, the registry uses fetch and pages node's https. */
  fetch?: typeof fetch;
  /** Tests: host lookups. */
  lookup?: Lookup;
  now?: () => number;
  timeoutMs?: number;
}

/**
 * Until routing has its own kind for this: `rule` is movable (a usage limit moves it), and with the extraction role
 * and the fast tier it routes to a quick, cheap model.
 */
const FIND_KIND: WorkKind = 'rule';
const TIMEOUT_MS = 6 * 60_000;
export const ONLY_YOU_FIND = "Only you can look for and add MCP servers, from the app or in your own words in the chat: a dashboard's message can't.";

const fromDashboard = (origin?: CallOrigin) => origin?.by === 'dashboard' || !!origin?.fromDashboard;

interface Job {
  info: McpFind;
  controller: AbortController | null;
  running: Promise<void> | null;
}

export function createMcpFind({ context, probeSignIn, fetch: fetchImpl, lookup = systemLookup, now = Date.now, timeoutMs = TIMEOUT_MS }: McpFindDeps) {
  const { dataDir } = context;
  const jobs = new Map<string, Job>();
  for (const info of loadFinds(dataDir, now())) jobs.set(info.id, { info, controller: null, running: null });

  const fetcher = fetchImpl ? fetchFetcher(fetchImpl) : httpsFetcher;
  const registry = async (query: string) => (await searchRegistry(query, null, fetchImpl)).entries;
  const taken = () => context.settings.get().mcpServers.map((server) => server.name);

  function set(job: Job, change: Partial<McpFind>): void {
    job.info = { ...job.info, ...change };
    if (job.info.status === 'discarded') removeFind(dataDir, job.info.id);
    else saveFind(dataDir, job.info);
    context.emit({ name: 'mcp.findChanged', payload: job.info });
  }
  const say = (job: Job, line: string) => set(job, { progress: [...job.info.progress, line].slice(-50) });

  function jobOf(findId: string): Job {
    const job = jobs.get(findId);
    if (!job) throw new Error(`There is no search with the id ${findId}.`);
    return job;
  }

  async function needOf(pipelineId: string, need: string): Promise<{ detail: PipelineDetail; declared: McpNeed }> {
    const detail = await context.call('pipelines.get', { pipelineId });
    const declared = detail.declares.requirements.mcp?.find((item) => item.name === need);
    if (!declared) throw new Error(`"${detail.name}" doesn't need an MCP server named ${need}.`);
    if (detail.declares.mcpServers.some((server) => server.name === need)) throw new Error(`"${detail.name}" brings its own ${need} server, so there is nothing to find.`);
    return { detail, declared };
  }

  async function search(job: Job, detail: PipelineDetail, need: McpNeed, signal: AbortSignal): Promise<void> {
    const work: Work = { kind: FIND_KIND, tier: 'fast', role: 'extraction', pipelineId: detail.id, wanted: detail.settings.agentId, wantedBy: 'pipeline' };
    const route = await context.routing.pick(work);
    set(job, { modelLabel: route.modelLabel });
    const proposal = await context.routing.session(
      work,
      route,
      async (used) => {
        // M6b: the route the session runs on (a fallback's after a usage limit).
        set(job, { modelLabel: used.modelLabel });
        const cwd = join(findsDir(dataDir), 'w', job.info.id.slice(0, 8));
        mkdirSync(cwd, { recursive: true });
        try {
          return await runFindSession({
            context,
            label: `Find a server · ${need.name}`,
            pipelineId: detail.id,
            agentId: used.agentId,
            detection: await detectionOf(context.registry, used.agentId),
            model: used.model,
            modelLabel: used.modelLabel,
            cwd: realpathSync.native(cwd),
            prompt: findPrompt(need, taken()),
            searchRegistry: registry,
            fetchPage: (url, callSignal) => fetchPage(url, { fetcher, lookup }, callSignal),
            check: (given) => checkProposal(given, { need, taken: taken(), searchRegistry: registry, lookup, probeSignIn }),
            signal,
            timeoutMs,
            say: (line) => say(job, line),
          });
        } finally {
          await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((error: unknown) =>
            console.error(`[orchestrator] Couldn't remove ${cwd}: ${(error as Error).message}`),
          );
        }
      },
      // A search ends in a thrown error, never a failed result.
      () => null,
    );
    if (job.info.status !== 'searching') return;
    set(job, { status: 'proposed', proposal });
  }

  function start(detail: PipelineDetail, need: McpNeed): McpFind {
    // A newer search for the need replaces an older one that failed.
    for (const old of jobs.values()) {
      if (old.info.pipelineId === detail.id && old.info.need === need.name && old.info.status === 'failed') {
        jobs.delete(old.info.id);
        removeFind(dataDir, old.info.id);
      }
    }
    const info: McpFind = { id: randomUUID(), pipelineId: detail.id, need: need.name, status: 'searching', progress: [], modelLabel: null, proposal: null, error: null, startedAt: now() };
    const controller = new AbortController();
    const job: Job = { info, controller, running: null };
    jobs.set(info.id, job);
    set(job, { progress: [`Looking for a ${need.title ?? need.name} server.`] });
    job.running = search(job, detail, need, controller.signal)
      .catch((error: unknown) => {
        if (job.info.status !== 'searching') return;
        set(job, { status: 'failed', error: error instanceof FindStopped ? error.message : (error as Error).message });
      })
      .finally(() => {
        job.controller = null;
        job.running = null;
      });
    return job.info;
  }

  const liveJob = (pipelineId: string, need: string) =>
    [...jobs.values()].find((job) => job.info.pipelineId === pipelineId && job.info.need === need && (job.info.status === 'searching' || job.info.status === 'proposed'));

  /** Links the need to the server and takes it off "Run without it", as accepted imports do. */
  function link(pipelineId: string, need: string, serverId: string): void {
    const setup = linkSetup(dataDir, pipelineId, { mcp: { [need]: serverId } });
    if (setup.skip?.includes(`mcp:${need}`)) saveSetup(dataDir, pipelineId, { ...setup, skip: setup.skip.filter((id) => id !== `mcp:${need}`) });
  }

  const handlers = {
    async 'mcp.find'({ pipelineId, need }, origin?: CallOrigin): Promise<McpFind> {
      if (fromDashboard(origin)) throw new Error(ONLY_YOU_FIND);
      // One live search per need: a second ask (or a reloaded window) gets the running search or its proposal.
      const live = liveJob(pipelineId, need);
      if (live) return live.info;
      const { detail, declared } = await needOf(pipelineId, need);
      // Checked again after the await: two asks at once start one search.
      return liveJob(pipelineId, need)?.info ?? start(detail, declared);
    },
    async 'mcp.findGet'({ findId }): Promise<McpFind> {
      return jobOf(findId).info;
    },
    async 'mcp.findAccept'({ findId }, origin?: CallOrigin): Promise<{ server: McpServer; setup: PipelineSetup }> {
      if (fromDashboard(origin)) throw new Error(ONLY_YOU_FIND);
      const job = jobOf(findId);
      const { proposal, pipelineId, need } = job.info;
      if (job.info.status === 'accepted') throw new Error('This server was already added.');
      if (job.info.status !== 'proposed' || !proposal) throw new Error('This search has no proposal to add.');
      await needOf(pipelineId, need);
      // A server offering sign-in is added as `oauth`: its sign-in replaces the keys, whose slots stay unbound otherwise.
      const server = await context.call('mcp.add', {
        name: proposal.name,
        title: proposal.title,
        registryName: proposal.source.registryName,
        transport: proposal.signIn ? signInTransport(proposal.transport) : proposal.transport,
        auth: proposal.signIn ? 'oauth' : 'none',
      });
      link(pipelineId, need, server.id);
      const setup = await context.call('pipelines.setup', { pipelineId });
      set(job, { status: 'accepted', progress: [...job.info.progress, `Added ${server.name}.`] });
      return { server, setup };
    },
    async 'mcp.findDiscard'({ findId }): Promise<Record<string, never>> {
      const job = jobOf(findId);
      if (job.info.status === 'discarded') return {};
      job.controller?.abort();
      set(job, { status: 'discarded' });
      return {};
    },
  } satisfies HandlerGroup<McpFindMethods>;

  return {
    ...handlers,
    /** Stops every running search (the app is closing). */
    async closeAll(): Promise<void> {
      const running = [...jobs.values()].flatMap((job) => (job.running ? [job] : []));
      for (const job of running) job.controller?.abort();
      await Promise.all(running.map((job) => job.running));
    },
  };
}
