import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SuiteDetail, SuiteSummary } from '@halfdesk/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createService } from '../service';
import { defaultSettings, type SettingsStore } from '../settings';

const SAMPLE = fileURLToPath(new URL('../../../../packages/suite/examples/sample', import.meta.url));

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dash-list-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function open() {
  let settings = defaultSettings();
  const store: SettingsStore = { get: () => settings, update: async (change) => (settings = change(settings)) };
  const service = createService({
    onShutdown: () => {},
    emit: () => {},
    dataDir: join(root, 'data'),
    suitesDir: join(root, 'suites'),
    settings: store,
    keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
    launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
    adapters: () => [],
  });
  let id = 0;
  const call = async <T>(method: string, params: unknown): Promise<T> => {
    const response = await service.dispatch({ type: 'request', id: ++id, method, params });
    if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
    return response.result as T;
  };
  return { service, call };
}

describe('suites.list', () => {
  it('shows a suite whose data fails to read as a suite with a problem, and still lists the others', async () => {
    const first = open();
    const added: SuiteDetail[] = [];
    for (const name of ['one', 'two']) {
      const source = join(root, `source-${name}`);
      cpSync(SAMPLE, source, { recursive: true });
      added.push(await first.call<SuiteDetail>('suites.add', { path: source }));
    }
    await first.service.closeAll();

    // A file where the second suite's runs folder should be: reading its runs throws on the next start.
    mkdirSync(join(root, 'data', 'runs'), { recursive: true });
    writeFileSync(join(root, 'data', 'runs', added[1]!.id), 'not a folder');

    const next = open();
    const list = await next.call<SuiteSummary[]>('suites.list', {});
    expect(list.map((suite) => suite.id)).toEqual(added.map((suite) => suite.id));
    expect(list[0]).toMatchObject({ name: added[0]!.name, problems: [] });
    expect(list[1]).toMatchObject({ folder: added[1]!.folder, problems: [{ message: expect.stringContaining("couldn't read this suite's data") }] });
    await next.service.closeAll();
  });
});
