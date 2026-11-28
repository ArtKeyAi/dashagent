import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { McpFind } from '@dashagent/types';
import { z } from 'zod';
import { writeJsonAtomic } from '../../runs/files';

/**
 * The agent searches, one small file each under `<data>/finds/`, so a search and its proposal outlive the app's window
 * reloading (and a restart: a proposal stays acceptable, a search that was running is failed).
 */

const FindFile = z.object({ version: z.literal(1), find: McpFind });

/** How long a search's file stays after it started. */
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;
export const APP_CLOSED = 'The app closed while this search was running.';

export const findsDir = (dataDir: string) => join(dataDir, 'finds');
const fileOf = (dataDir: string, id: string) => join(findsDir(dataDir), `${id}.json`);

export function saveFind(dataDir: string, find: McpFind): void {
  writeJsonAtomic(fileOf(dataDir, find.id), { version: 1, find } satisfies z.infer<typeof FindFile>);
}

export function removeFind(dataDir: string, id: string): void {
  rmSync(fileOf(dataDir, id), { force: true });
}

/** The searches from an earlier start: a running one failed with the app; old and damaged files are removed. */
export function loadFinds(dataDir: string, now: number): McpFind[] {
  const dir = findsDir(dataDir);
  if (!existsSync(dir)) return [];
  const finds: McpFind[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const file = join(dir, name);
    let find: McpFind | null = null;
    try {
      find = FindFile.parse(JSON.parse(readFileSync(file, 'utf8'))).find;
    } catch {
      find = null;
    }
    if (!find || now - find.startedAt > KEEP_MS || find.status === 'discarded') {
      rmSync(file, { force: true });
      continue;
    }
    if (find.status === 'searching') {
      find = { ...find, status: 'failed', error: APP_CLOSED };
      saveFind(dataDir, find);
    }
    finds.push(find);
  }
  return finds;
}
