import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Keychain } from './keychain';
import { copyDashagentKeys } from './legacy-keys';

let dir: string;
let stored: Map<string, string>;
const keychain: Keychain = {
  get: async (name) => stored.get(name) ?? null,
  set: async (name, value) => void stored.set(name, value),
  delete: async (name) => void stored.delete(name),
};
const old = async (service: string) =>
  service === 'Dashagent'
    ? [
        { account: 'OPENAI_API_KEY', password: 'sk-old' },
        { account: 'mcp-oauth:notion', password: '{"token":"t"}' },
        { account: 'SET_SINCE', password: 'from-dashagent' },
      ]
    : [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'halfdesk-keys-'));
  stored = new Map([['SET_SINCE', 'from-halfdesk']]);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("copies Dashagent's keys once, never over one Halfdesk has, and a key deleted afterwards stays deleted", async () => {
  writeFileSync(join(dir, 'migrated-from-dashagent.json'), JSON.stringify({ version: 1, keychain: { from: 'Dashagent', done: false } }));
  expect(await copyDashagentKeys(dir, keychain, old)).toBe(2);
  expect(Object.fromEntries(stored)).toEqual({ OPENAI_API_KEY: 'sk-old', 'mcp-oauth:notion': '{"token":"t"}', SET_SINCE: 'from-halfdesk' });
  expect(JSON.parse(readFileSync(join(dir, 'migrated-from-dashagent.json'), 'utf8'))).toMatchObject({ version: 1, keychain: { from: 'Dashagent', done: true, copied: 2 } });

  stored.delete('OPENAI_API_KEY');
  expect(await copyDashagentKeys(dir, keychain, old)).toBeNull();
  expect(stored.has('OPENAI_API_KEY')).toBe(false);
});

it('does nothing without the marker the move from Dashagent writes', async () => {
  expect(await copyDashagentKeys(dir, keychain, old)).toBeNull();
  expect(stored.size).toBe(1);
});
