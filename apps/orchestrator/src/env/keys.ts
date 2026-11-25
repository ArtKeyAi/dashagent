import type { HandlerGroup } from '../handlers';
import type { Keychain } from '../keychain';
import type { SettingsStore } from '../settings';

/**
 * Stored keys. The settings file keeps only names and labels; values go straight to the
 * keychain and never come back out through the API.
 */
export function createKeys(
  settings: SettingsStore,
  keychain: Keychain,
  now: () => number = Date.now,
): HandlerGroup<'keys.list' | 'keys.set' | 'keys.delete'> {
  return {
    'keys.list': () => settings.get().keys,
    'keys.set': async ({ name, value, label }) => {
      await keychain.set(name, value);
      const info = { name, label, updatedAt: now() };
      await settings.update((current) => ({
        ...current,
        keys: [...current.keys.filter((key) => key.name !== name), info].sort((a, b) => a.name.localeCompare(b.name)),
      }));
      return info;
    },
    'keys.delete': async ({ name }) => {
      await keychain.delete(name);
      await settings.update((current) => ({ ...current, keys: current.keys.filter((key) => key.name !== name) }));
      return {};
    },
  };
}
