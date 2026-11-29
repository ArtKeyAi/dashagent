import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NO_DECLARES } from '@dashagent/suite';
import type { KeyInfo, SuiteDeclares, SuiteDetail } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Keychain } from '../keychain';
import { createService } from '../service';
import { defaultSettings, type SettingsStore } from '../settings';
import { suiteLaunch } from './launch';
import { missingSetup, readSetup, saveSetup, setupFile, setupState } from './setup';

const SAMPLE = fileURLToPath(new URL('../../../../packages/suite/examples/sample', import.meta.url));

const declares: SuiteDeclares = {
  ...NO_DECLARES,
  setup: [
    { id: 'brand', type: 'text', title: 'Brand name', description: null, required: true, default: null, options: [] },
    { id: 'tone', type: 'choice', title: 'Tone', description: null, required: true, default: 'Friendly', options: ['Formal', 'Friendly'] },
  ],
  keys: [
    { name: 'WRITER_API_KEY', title: 'OpenAI', description: null, required: true },
    { name: 'EXTRA_KEY', title: 'EXTRA_KEY', description: null, required: false },
  ],
};

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'dash-setup-'));
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe('setup', () => {
  it('names what is missing until required fields and keys are filled in and stored', () => {
    const empty = readSetup(dataDir, 'pipe0001');
    expect(missingSetup(declares, empty, [])).toEqual(['Brand name', 'the OpenAI key (WRITER_API_KEY)']);

    saveSetup(dataDir, 'pipe0001', { version: 1, values: { brand: 'Acme' }, keys: { WRITER_API_KEY: 'MY_OPENAI' } });
    const saved = readSetup(dataDir, 'pipe0001');
    expect(missingSetup(declares, saved, [])).toEqual(["the OpenAI key (WRITER_API_KEY): MY_OPENAI isn't in the keychain"]);
    expect(missingSetup(declares, saved, ['MY_OPENAI'])).toEqual([]);
    expect(setupState(declares, saved, ['MY_OPENAI'])).toMatchObject({
      values: { brand: 'Acme' },
      keys: [
        { name: 'WRITER_API_KEY', boundTo: 'MY_OPENAI', stored: true },
        { name: 'EXTRA_KEY', boundTo: null, stored: false },
      ],
      complete: true,
    });

    writeFileSync(setupFile(dataDir, 'pipe0001'), '{ "version": 2 }');
    expect(readSetup(dataDir, 'pipe0001')).toEqual({ version: 1, values: {}, keys: {} });
  });
});

describe('global keys linked in setup', () => {
  it('links declared keys to a differently named stored key: keys.list names the suites, and a new value reaches the next launch', async () => {
    const values = new Map<string, string>();
    const keychain: Keychain = { get: async (name) => values.get(name) ?? null, set: async (name, value) => void values.set(name, value), delete: async (name) => void values.delete(name) };
    let settings = defaultSettings();
    const store: SettingsStore = { get: () => settings, update: async (change) => (settings = change(settings)) };
    const service = createService({
      onShutdown: () => {},
      emit: () => {},
      dataDir: join(dataDir, 'data'),
      suitesDir: join(dataDir, 'suites'),
      settings: store,
      keychain,
      launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
      adapters: () => [],
    });
    let id = 0;
    const call = async <T>(method: string, params: unknown): Promise<T> => {
      const response = await service.dispatch({ type: 'request', id: ++id, method, params });
      if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
      return response.result as T;
    };
    /** The sample, renamed, with its own keys (and a script that reserves SINK_TOKEN, when it declares it). */
    const add = async (name: string, keys: string[]) => {
      const source = join(dataDir, `source-${name}`);
      cpSync(SAMPLE, source, { recursive: true });
      const lines = [`name: ${name}`, 'keys:', ...keys.map((key) => `  ${key}`)];
      if (keys.some((key) => key.startsWith('SINK_TOKEN'))) {
        lines.push('scripts:', '  publish:', '    run: scripts/publish.mjs', '    gate: { kind: publish, label: Publish }', '    keys: [SINK_TOKEN]');
      }
      const yaml = readFileSync(join(source, 'suite.yaml'), 'utf8').replace(/^name: .*$/m, '');
      writeFileSync(join(source, 'suite.yaml'), `${lines.join('\n')}\n${yaml}`);
      mkdirSync(join(source, 'scripts'));
      writeFileSync(join(source, 'scripts', 'publish.mjs'), 'console.log("published");\n');
      return call<SuiteDetail>('suites.add', { path: source });
    };
    const launchEnv = async (suite: SuiteDetail) =>
      (await suiteLaunch({ folder: suite.folder, declares: suite.declares, setup: readSetup(join(dataDir, 'data'), suite.id), keychain })).launch.env;

    const writer = await add('Writer', ['WRITER_API_KEY: { title: Writer API }', 'SINK_TOKEN: { title: Sink, required: false }']);
    const captions = await add('Captions', ['CAPTIONS_KEY: { title: Captions }']);
    await call('keys.set', { name: 'SHARED_API', value: 'value-1', label: null });
    await call('keys.set', { name: 'SHARED_SINK', value: 'sink-value', label: null });
    await call('suites.setSetup', { suiteId: writer.id, values: {}, keys: { WRITER_API_KEY: 'SHARED_API', SINK_TOKEN: 'SHARED_SINK' } });
    await call('suites.setSetup', { suiteId: captions.id, values: {}, keys: { CAPTIONS_KEY: 'SHARED_API' } });
    await expect(call('suites.setSetup', { suiteId: captions.id, values: {}, keys: { CAPTIONS_KEY: 'NOT_STORED' } })).rejects.toThrow('There is no stored key named NOT_STORED.');

    const listed = await call<KeyInfo[]>('keys.list', {});
    expect(listed.map(({ name, usedBy }) => ({ name, usedBy }))).toEqual([
      {
        name: 'SHARED_API',
        usedBy: [
          { suiteId: writer.id, name: 'Writer', keyNames: ['WRITER_API_KEY'] },
          { suiteId: captions.id, name: 'Captions', keyNames: ['CAPTIONS_KEY'] },
        ],
      },
      { name: 'SHARED_SINK', usedBy: [{ suiteId: writer.id, name: 'Writer', keyNames: ['SINK_TOKEN'] }] },
    ]);
    // Never saved: the settings keep names and labels only.
    expect(settings.keys.every((key) => key.usedBy === undefined)).toBe(true);

    // A link, not a copy: a new value reaches every suite that links the key. The reserved SINK_TOKEN still reaches
    // only its script, whatever it's linked to.
    expect(await launchEnv(writer)).toEqual({ WRITER_API_KEY: 'value-1' });
    await call('keys.set', { name: 'SHARED_API', value: 'value-2', label: null });
    expect(await launchEnv(writer)).toEqual({ WRITER_API_KEY: 'value-2' });
    expect(await launchEnv(captions)).toEqual({ CAPTIONS_KEY: 'value-2' });

    // One saved key can't sit behind a reserved key and an unreserved one: the reservation would leak through the other.
    await expect(
      call('suites.setSetup', { suiteId: writer.id, values: {}, keys: { WRITER_API_KEY: 'SHARED_SINK' } }),
    ).rejects.toThrow('The saved key SHARED_SINK is linked to SINK_TOKEN, which script publish reserves, so it can\'t also be linked to WRITER_API_KEY.');
    // Links are the user's call: a dashboard, or a chat turn a dashboard started, can't change them.
    for (const origin of [{ by: 'dashboard' as const }, { by: 'chat' as const, fromDashboard: true }]) {
      await expect(
        service.call('suites.setSetup', { suiteId: captions.id, values: {}, keys: { CAPTIONS_KEY: 'SHARED_SINK' } }, origin),
      ).rejects.toThrow('Only you can link keys');
    }
    await service.closeAll();
  }, 30_000);
});
