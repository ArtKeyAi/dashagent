import { describe, expect, it } from 'vitest';
import type { Keychain } from '../keychain';
import type { SettingsStore } from '../settings';
import { createKeys } from './keys';

const settings = {} as SettingsStore;

describe('keys.keychain', () => {
  it('passes when the keychain answers, even with nothing stored', async () => {
    const keychain: Keychain = { get: async () => null, set: async () => {}, delete: async () => {} };
    expect(await createKeys(settings, keychain)['keys.keychain']({})).toEqual({ problem: null });
  });

  it("says why when it doesn't (no keyring on Linux)", async () => {
    const missing = new Error('The name org.freedesktop.secrets was not provided by any .service files');
    const keychain: Keychain = { get: async () => Promise.reject(missing), set: async () => {}, delete: async () => {} };
    expect(await createKeys(settings, keychain)['keys.keychain']({})).toEqual({ problem: missing.message });
  });
});
