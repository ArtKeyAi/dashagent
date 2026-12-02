import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as Keyring from '@napi-rs/keyring';

/**
 * Key values in the system keychain (Credential Manager, macOS Keychain, Secret Service),
 * through @napi-rs/keyring. Values never touch our files or logs.
 */
export interface Keychain {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}

/** The native file's name for this platform, as @napi-rs/keyring publishes it. */
export function keyringBindingName(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
  if (platform === 'win32') return `keyring.win32-${arch}-msvc.node`;
  if (platform === 'darwin') return `keyring.darwin-${arch}.node`;
  if (platform === 'linux') return `keyring.linux-${arch}-gnu.node`;
  throw new Error(`The system keychain isn't supported on ${platform}.`);
}

/**
 * The bundle carries the native file next to itself (copied at build time), because the
 * installed app ships no node_modules.
 */
function loadBinding(): typeof Keyring {
  const here = dirname(fileURLToPath(import.meta.url));
  const file = join(here, keyringBindingName());
  if (!existsSync(file)) throw new Error(`The keychain module is missing (${file}).`);
  return createRequire(import.meta.url)(file) as typeof Keyring;
}

export function createKeychain(service: string): Keychain {
  let binding: typeof Keyring | undefined;
  const entry = (name: string) => {
    binding ??= loadBinding();
    // On Linux, insist on Secret Service so a missing keyring is reported, not silently swapped.
    return new binding.AsyncEntry(service, name, { linux: { store: 'secret-service' } });
  };

  return {
    get: (name) => entry(name).getPassword(),
    set: (name, value) => entry(name).setPassword(value),
    async delete(name) {
      await entry(name).deletePassword();
    },
  };
}

/** Every entry under a keychain service (account and value): only for the one-time copy of Dashagent's keys. */
export async function keychainEntries(service: string): Promise<Array<{ account: string; password: string }>> {
  return loadBinding().findCredentialsAsync(service);
}
