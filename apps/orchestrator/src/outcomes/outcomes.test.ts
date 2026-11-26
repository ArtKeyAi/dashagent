import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AgentAdapter, AgentSession } from '@dashagent/agents';
import type { AgentEvent, CollectionInfo, PipelineDetail, RecordHistoryEntry, RecordRow, RunInfo } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OUTCOMES_READ_ONLY } from '../records';
import { createService } from '../service';
import { defaultSettings, type SettingsStore } from '../settings';
import { NO_OUTCOMES } from '.';

/** Outcomes you record on a run (M6 task 6): kept on the run and in the reserved `outcomes` collection, with history. */

/** An agent that finishes every step at once. */
const quickAdapter: AgentAdapter = {
  id: 'claude',
  name: 'Fake Claude',
  detect: async () => ({ installed: true, path: 'fake', version: '1', source: 'user' as const }),
  inspect: async () => ({ auth: { state: 'signedIn', method: null, plan: null }, providers: [], usage: null, models: [] }),
  defaultTiers: () => ({ strong: 'big', standard: 'mid', fast: 'small' }),
  installScript: () => null,
  signInScript: () => null,
  async start(): Promise<AgentSession> {
    const listeners = new Set<(event: AgentEvent) => void>();
    const emit = (event: AgentEvent) => listeners.forEach((listener) => listener(event));
    return {
      agentId: 'claude',
      sessionId: null,
      onEvent(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async prompt() {
        emit({ type: 'text', delta: 'RESULT: ok - done' });
        emit({ type: 'turnEnd', status: 'completed', error: null });
      },
      answer: async () => {},
      setMode: async () => {},
      interrupt: async () => {},
      close: async () => emit({ type: 'exit', code: 0 }),
    };
  },
};

const YAML = [
  'name: Outreach',
  'steps:',
  '  - agent: writer',
  'collections:',
  '  leads:',
  '    key: name',
  '    fields:',
  '      name: { type: text, required: true }',
  'workflows:',
  '  pitch:',
  '    inputs: { name: { type: text, required: true } }',
  '    steps: [ { agent: writer } ]',
  'outcomes:',
  '  replied: { type: toggle, title: Got a reply, required: true }',
  '  signed: { type: choice, title: Contract signed, options: [yes, no, pending] }',
  '',
].join('\n');

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-outcomes-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

async function open(yaml = YAML, home = 'one') {
  const source = join(base, home, 'source');
  const files = { 'pipeline.yaml': yaml, 'agents/writer.md': '---\ndescription: Writes a pitch.\n---\nWrite.\n' };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(source, path)), { recursive: true });
    writeFileSync(join(source, path), text);
  }
  const service = createService({
    onShutdown: () => {},
    emit: () => {},
    dataDir: join(base, home, 'data'),
    pipelinesDir: join(base, home, 'pipelines'),
    settings: memorySettings(),
    keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
    launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
    adapters: () => [quickAdapter],
  });
  let id = 0;
  async function call<T>(method: string, params: unknown): Promise<T> {
    const response = await service.dispatch({ type: 'request', id: ++id, method, params });
    if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
    return response.result as T;
  }
  const pipeline = await call<PipelineDetail>('pipelines.add', { path: source });
  const dash = <T>(method: string, params: unknown) => call<T>('dashboards.call', { pipelineId: pipeline.id, method, params });
  async function ended(runId: string): Promise<RunInfo> {
    for (let i = 0; i < 250; i++) {
      const run = await call<RunInfo>('runs.get', { runId });
      if (run.status !== 'running') return run;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Run ${runId} never ended.`);
  }
  return { service, call, dash, pipeline, ended };
}

describe('runs.outcome', () => {
  it('keeps a value on the run and in the outcomes collection, with its history; null clears it', async () => {
    const { service, call, dash, pipeline, ended } = await open();
    await call('records.upsert', { pipelineId: pipeline.id, collection: 'leads', fields: { name: 'acme' } });
    const run = await ended((await call<RunInfo>('runs.start', { pipelineId: pipeline.id, workflow: 'pitch', inputs: { name: 'acme' }, record: { collection: 'leads', id: 'acme' } })).id);

    const collections = await call<CollectionInfo[]>('records.collections', { pipelineId: pipeline.id });
    expect(collections.map((collection) => collection.name)).toEqual(['leads', 'outcomes']);
    // Every outcome field is optional on the row, whatever pipeline.yaml says: an outcome is often only partly known.
    expect(collections[1]!.fields.map((field) => [field.id, field.required])).toEqual([
      ['replied', false],
      ['signed', false],
      ['_workflow', false],
      ['_record', false],
    ]);

    const replied = await call<RunInfo>('runs.outcome', { runId: run.id, values: { replied: true } });
    expect(replied.outcome).toEqual({ replied: true });
    expect((await call<RunInfo>('runs.get', { runId: run.id })).outcome).toEqual({ replied: true });
    const row = await call<RecordRow>('records.get', { pipelineId: pipeline.id, collection: 'outcomes', id: run.id });
    expect(row).toMatchObject({ fields: { replied: true, _workflow: 'pitch', _record: 'leads/acme' }, by: { kind: 'user', runId: null } });

    // From a dashboard: recorded by it, merged with what's there.
    const signed = await dash<RunInfo>('outcomes.set', { runId: run.id, values: { signed: 'yes' } });
    expect(signed.outcome).toEqual({ replied: true, signed: 'yes' });
    expect(await dash('outcomes.get', { runId: run.id })).toMatchObject({ fields: [{ id: 'replied', title: 'Got a reply' }, { id: 'signed' }], values: { replied: true, signed: 'yes' } });
    expect((await dash<{ rows: RecordRow[] }>('records.list', { collection: 'outcomes' })).rows).toMatchObject([{ id: run.id, by: { kind: 'dashboard' } }]);

    // Nothing to record leaves the run and the row as they are.
    expect((await call<RunInfo>('runs.outcome', { runId: run.id, values: {} })).outcome).toEqual({ replied: true, signed: 'yes' });
    const cleared = await call<RunInfo>('runs.outcome', { runId: run.id, values: { replied: null } });
    expect(cleared.outcome).toEqual({ signed: 'yes' });
    const history = await call<RecordHistoryEntry[]>('records.history', { pipelineId: pipeline.id, collection: 'outcomes', id: run.id, field: 'replied' });
    expect(history.map((entry) => entry.changes)).toEqual([[{ field: 'replied', from: null, to: true }], [{ field: 'replied', from: true, to: null }]]);
    await service.closeAll();
  }, 60_000);

  it('refuses unknown fields, wrong types and direct writes, and a pipeline with no outcomes', async () => {
    const { service, call, dash, pipeline, ended } = await open();
    const run = await ended((await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} })).id);
    await expect(call('runs.outcome', { runId: run.id, values: { colour: 'red' } })).rejects.toThrow('Unknown field "colour".');
    await expect(call('runs.outcome', { runId: run.id, values: { _record: 'leads/x' } })).rejects.toThrow('Unknown field "_record".');
    await expect(call('runs.outcome', { runId: run.id, values: { signed: 'maybe' } })).rejects.toThrow('Contract signed must be one of: yes, no, pending.');
    await expect(dash('outcomes.set', { runId: run.id, values: { colour: 'red' } })).rejects.toThrow('Unknown field "colour".');
    // Nothing was written: no row, and nothing on the run.
    expect((await call<{ total: number }>('records.list', { pipelineId: pipeline.id, collection: 'outcomes' })).total).toBe(0);
    expect((await call<RunInfo>('runs.get', { runId: run.id })).outcome ?? null).toBeNull();
    // Only a run's outcome writes the collection, so its rows always match the runs.
    await expect(call('records.upsert', { pipelineId: pipeline.id, collection: 'outcomes', id: run.id, fields: { replied: true } })).rejects.toThrow(OUTCOMES_READ_ONLY);
    await expect(dash('records.upsert', { collection: 'outcomes', id: run.id, fields: { replied: true } })).rejects.toThrow('use recordOutcome');

    const plain = await open('name: Plain\nsteps:\n  - agent: writer\n');
    const other = await plain.ended((await plain.call<RunInfo>('runs.start', { pipelineId: plain.pipeline.id, inputs: {} })).id);
    await expect(plain.call('runs.outcome', { runId: other.id, values: { replied: true } })).rejects.toThrow(NO_OUTCOMES);
    expect(await plain.call<CollectionInfo[]>('records.collections', { pipelineId: plain.pipeline.id })).toEqual([]);
    await Promise.all([service.closeAll(), plain.service.closeAll()]);
  }, 60_000);
});
