import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Keychain } from './keychain';

/** Written by the app's first start (apps/desktop's migrate.ts), in the data folder. */
const MARKER = 'migrated-from-dashagent.json';

type Entries = (service: string) => Promise<Array<{ account: string; password: string }>>;

/**
 * The keys Dashagent (Halfdesk's name until December 2026) kept under its own keychain service, copied once to
 * Halfdesk's. The app's first start leaves a marker naming the old service; this copies every entry Halfdesk doesn't
 * hold yet, then marks the copy done, so a key the user deletes later never comes back. The old entries stay, as a
 * backup. Returns how many it copied, or null when there was nothing to do.
 */
export async function copyDashagentKeys(dataDir: string, keychain: Keychain, entries: Entries): Promise<number | null> {
  const file = join(dataDir, MARKER);
  let marker: { keychain?: { from?: unknown; done?: unknown } };
  try {
    marker = JSON.parse(await readFile(file, 'utf8')) as typeof marker;
  } catch {
    return null;
  }
  const from = marker.keychain?.from;
  if (typeof from !== 'string' || !from || marker.keychain?.done === true) return null;
  let copied = 0;
  for (const { account, password } of await entries(from)) {
    if ((await keychain.get(account)) !== null) continue;
    await keychain.set(account, password);
    copied++;
  }
  const next = { ...marker, keychain: { ...marker.keychain, done: true, copied } };
  await writeFile(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
  await rename(`${file}.tmp`, file);
  return copied;
}
