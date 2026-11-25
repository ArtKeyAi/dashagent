import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentId, CompanyBasics, KeyInfo, KeyName, McpServer, Tiers } from '@dashagent/types';
import { z } from 'zod';

/** Everything the app remembers between runs, except key values (those live only in the keychain). */
export const Settings = z.object({
  version: z.literal(1),
  defaultAgent: AgentId.nullable(),
  /** The model that fills each tier, per agent, once the user (or the first scan) has picked them. */
  tiers: z.partialRecord(AgentId, Tiers),
  /** Model providers linked to a stored key by name: the private OpenCode's, or Codex on an API key. */
  providers: z.array(z.object({ agentId: AgentId, provider: z.string(), keyName: KeyName })),
  keys: z.array(KeyInfo),
  company: CompanyBasics,
  mcpServers: z.array(McpServer),
});
export type Settings = z.infer<typeof Settings>;

export const defaultSettings = (): Settings => ({
  version: 1,
  defaultAgent: null,
  tiers: {},
  providers: [],
  keys: [],
  company: { name: '', website: '', description: '', country: '', currency: '', language: '' },
  mcpServers: [],
});

export interface SettingsStore {
  get(): Settings;
  /** Applies a change and saves it. Changes are saved one at a time, in order. */
  update(change: (current: Settings) => Settings): Promise<Settings>;
}

/** Loads `settings.json` from the data folder. A missing file starts fresh; an invalid one is kept aside, not lost. */
export async function openSettings(dataDir: string): Promise<SettingsStore> {
  const file = join(dataDir, 'settings.json');
  await mkdir(dataDir, { recursive: true });

  let current = defaultSettings();
  if (existsSync(file)) {
    const raw = await readFile(file, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = undefined;
    }
    const result = Settings.safeParse(parsed);
    if (result.success) {
      current = result.data;
    } else {
      const aside = join(dataDir, `settings.invalid-${Date.now()}.json`);
      await rename(file, aside);
      console.error(`[orchestrator] settings.json was invalid; kept it as ${aside} and started fresh.`);
    }
  }

  let queue: Promise<unknown> = Promise.resolve();

  return {
    get: () => current,
    update(change) {
      const run = queue.then(async () => {
        const next = Settings.parse(change(current));
        const temp = join(dataDir, `settings.${randomUUID()}.tmp`);
        await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
        await rename(temp, file);
        current = next;
        return next;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}
