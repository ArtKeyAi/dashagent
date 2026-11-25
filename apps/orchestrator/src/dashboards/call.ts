import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkCall, type CheckedCall } from '@dashagent/dashboard/check';
import { dashboardSdk, type DashboardPipeline, type PipelineDetail } from '@dashagent/types';
import type { ServiceContext } from '../context';
import { readSetup } from '../pipelines/setup';
import type { DecideGate } from '../runs';
import { declaredKeyValues } from '../runs/keys';
import { listScripts } from '../runs/script';
import { deleteFile, forDashboard, listFiles, readText, writeText } from './files';
import { netFetch } from './net';
import { scrub, type Secrets } from './secrets';

/**
 * `dashboards.call` (M5 "The message path"): a frame's SDK call, checked with `checkCall` against its pipeline, run on
 * the existing services or the dashboard's own (files, network), and shaped by the SDK's result schema, so nothing
 * the dashboard shouldn't see (folder paths, key values, setup values) gets out.
 */

/** Dashboard messages to the chat are marked, so the agent and the user see where they came from. */
export const FROM_DASHBOARD = '[From the dashboard]';
/** The most chat items `chat.get` returns: the latest ones. */
const CHAT_ITEMS = 200;

/** This pipeline's run ids: the folders under `<data>/runs/<pipelineId>/`. */
export function runIdsOf(dataDir: string, pipelineId: string): string[] {
  try {
    return readdirSync(join(dataDir, 'runs', pipelineId), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

export function dashboardPipeline(detail: PipelineDetail, scripts: string[]): DashboardPipeline {
  return {
    id: detail.id,
    name: detail.name,
    description: detail.description,
    state: detail.state,
    runner: detail.settings.runner,
    mode: detail.settings.mode,
    needsSetup: detail.needsSetup,
    steps: detail.steps,
    inputs: detail.inputs,
    parameters: detail.declares.parameters,
    keys: detail.declares.keys.map((key) => key.name),
    scripts,
  };
}

export interface CallDeps {
  context: ServiceContext;
  /** The runs' own gate decision, which records that a dashboard decided. */
  decide: DecideGate;
  /** The key values to scrub from what goes back to the frame. */
  secrets(pipelineId: string): Promise<Secrets>;
  /** A file the dashboard wrote or deleted: its frame lists files again. */
  filesChanged(pipelineId: string): void;
}

export async function dashboardCall(deps: CallDeps, request: { pipelineId: string; method: string; params: unknown }): Promise<unknown> {
  const { context } = deps;
  const { pipelineId } = request;
  const detail = await context.call('pipelines.get', { pipelineId });
  const scripts = listScripts(detail.folder);
  const checked = checkCall(
    {
      inputs: detail.inputs,
      parameters: detail.declares.parameters,
      keys: detail.declares.keys.map((key) => key.name),
      scripts,
      domains: detail.declares.domains.map((domain) => domain.host),
      runIds: runIdsOf(context.dataDir, pipelineId),
    },
    { method: request.method, params: request.params },
  );
  if (!checked.ok) throw new Error(checked.reason);
  // Everything that goes back to the frame, results and errors alike, is scrubbed of key values.
  const secrets = await deps.secrets(pipelineId);
  try {
    return scrub(dashboardSdk[checked.method].result.parse(await run(deps, detail, scripts, checked)), secrets);
  } catch (error) {
    throw new Error(scrub((error as Error).message, secrets));
  }
}

async function run(deps: CallDeps, detail: PipelineDetail, scripts: string[], checked: Extract<CheckedCall, { ok: true }>): Promise<unknown> {
  const { context } = deps;
  const pipelineId = detail.id;
  const { folder } = detail;
  switch (checked.method) {
    case 'pipeline.get':
      return dashboardPipeline(detail, scripts);
    case 'runs.list':
      return (await context.call('runs.list', { pipelineId })).slice(0, checked.params.limit ?? 50);
    case 'runs.get':
      return context.call('runs.get', checked.params);
    case 'runs.start':
      return context.call('runs.start', { ...checked.params, pipelineId });
    case 'runs.task':
      return context.call('runs.task', { ...checked.params, pipelineId });
    case 'runs.script':
      return context.call('runs.script', { ...checked.params, pipelineId });
    case 'runs.stop':
      return context.call('runs.stop', checked.params);
    case 'runs.resume':
      return context.call('runs.resume', checked.params);
    // Decision 5: a dashboard may approve gates and answer a step's requests, like the user.
    case 'runs.decide': {
      // Recorded as the dashboard's decision, through the runs themselves: the public API has no such parameter.
      return deps.decide(checked.params, { byDashboard: true });
    }
    case 'runs.answer':
      return context.call('runs.answer', checked.params);
    case 'runs.feedback':
      return context.call('runs.feedback', checked.params);
    case 'runs.undo':
      return context.call('runs.undo', { pipelineId });
    case 'runs.estimate':
      return context.call('runs.estimate', { pipelineId });
    case 'files.list':
      return forDashboard(checked.params.glob ?? '.', () => listFiles(folder, checked.params.glob));
    case 'files.read':
      return forDashboard(checked.params.path, () => readText(folder, checked.params.path, checked.params.maxBytes));
    case 'files.write': {
      const file = await forDashboard(checked.params.path, () => writeText(folder, checked.params.path, checked.params.text));
      deps.filesChanged(pipelineId);
      return file;
    }
    case 'files.delete':
      await forDashboard(checked.params.path, () => deleteFile(folder, checked.params.path));
      deps.filesChanged(pipelineId);
      return {};
    case 'net.fetch': {
      const named = new Set((checked.params.keyHeaders ?? []).map((header) => header.key));
      const declared = detail.declares.keys.filter((key) => named.has(key.name));
      const { values } = await declaredKeyValues({ keys: declared }, readSetup(context.dataDir, pipelineId), context.keychain);
      return netFetch(checked.params, values, detail.declares.domains.map((domain) => domain.host));
    }
    case 'files.open':
    case 'files.reveal':
      throw new Error(`${checked.method} is handled by the app: it resolves the path with dashboards.filePath and opens it itself.`);
    case 'parameters.get':
      return context.call('pipelines.parameters', { pipelineId });
    case 'parameters.save':
      return context.call('pipelines.setParameters', { pipelineId, values: checked.params.values });
    case 'changes.list':
      return context.call('pipelines.changes', { pipelineId });
    case 'changes.undo':
      return context.call('pipelines.undoChange', { pipelineId });
    case 'chat.get': {
      const chat = await context.call('chat.open', { chatId: pipelineId });
      return { busy: chat.busy, items: chat.items.slice(-CHAT_ITEMS) };
    }
    case 'chat.send':
      await context.call('chat.send', { chatId: pipelineId, text: `${FROM_DASHBOARD} ${checked.params.text}`.slice(0, 20_000) });
      return {};
  }
}
