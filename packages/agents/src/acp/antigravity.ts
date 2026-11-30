import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PermissionMode, Tiers, ModelInfo } from '@dashagent/types';
import { childEnv, findOnPath, needsShell } from '../process';
import { familyFromId, splitEffort } from '../routing/families';
import { familyPrice } from '../routing/prices';
import { tierStrengths } from '../routing/strength';
import type { AcpAgent } from './session';

/**
 * Antigravity CLI (`agy`) as an ACP agent. Every launch is isolated in an app-owned `--gemini-dir`,
 * with two settings profiles over one conversation store:
 * - Manual and Accept edits: `toolPermission: "strict"`, so every read, edit and command asks, and the adapter decides.
 * - Auto: no settings file (agy's defaults), in the `auto` cli dir, with agy's own `auto` mode.
 */

export interface AgyDirs {
  /** The `--gemini-dir`: settings, conversations and logs. */
  gemini: string;
  /** HOME for print-mode commands, which take no `--gemini-dir`. */
  home: string;
  /** The folder for the model and plan check. */
  probe: string;
}

export const agyDirs = (dataDir: string): AgyDirs => ({
  gemini: join(dataDir, 'antigravity', 'gemini'),
  home: join(dataDir, 'antigravity', 'home'),
  probe: join(dataDir, 'antigravity', 'probe'),
});

/** The value `1` is ignored by agy 1.5.x; only `true` stops the background updater. */
export const agyEnv = (set: Record<string, string> = {}) => childEnv({ set: { ...set, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' } });

/** Print-mode commands (`/usage`, `--version`) run with an app-owned HOME, so nothing lands in `~/.gemini`. */
export const agyPrintEnv = (dirs: AgyDirs) => agyEnv({ HOME: dirs.home, USERPROFILE: dirs.home });

/** The real `agy` binary: the first non-shim on PATH, or the installer's location. */
export function findAgy(): string | null {
  const installed =
    process.platform === 'win32'
      ? join(process.env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe')
      : join(homedir(), '.local', 'bin', 'agy');
  return [...findOnPath('agy'), installed].find((file) => !needsShell(file) && existsSync(file)) ?? null;
}

const STRICT_SETTINGS = `${JSON.stringify({ toolPermission: 'strict' }, null, 2)}\n`;
const AUTO_CLI_DIR = 'auto';

async function writeIfChanged(file: string, content: string): Promise<void> {
  const before = await readFile(file, 'utf8').catch(() => null);
  if (before !== content) await writeFile(file, content);
}

export function antigravityAgent(dirs: AgyDirs): AcpAgent {
  return {
    id: 'antigravity',
    name: 'Antigravity',
    command: 'agy',

    async launch(mode: PermissionMode, env: Record<string, string>) {
      const settingsDir = join(dirs.gemini, 'antigravity-cli');
      await mkdir(settingsDir, { recursive: true });
      await writeIfChanged(join(settingsDir, 'settings.json'), STRICT_SETTINGS);
      const args = ['acp', '--gemini-dir', dirs.gemini];
      if (mode === 'auto') args.push('--cli_dir_name', AUTO_CLI_DIR);
      return { args, env: agyEnv(env) };
    },

    sameProcess: (a, b) => (a === 'auto') === (b === 'auto'),
    sessionMode: (mode) => (mode === 'auto' ? 'auto' : 'default'),

    explainStartError(message) {
      if (/authentication required|not logged in|not signed in/i.test(message)) {
        return 'Antigravity isn\'t signed in. Sign in from the Agents page, then try again.';
      }
      return `Antigravity couldn't open a session: ${message}`;
    },
  };
}

const TIERS: Tiers = { strong: 'gemini-4-neon-high', standard: 'gemini-4-argon-medium', fast: 'gemini-3.8-flash-low' };

/** Neon High is agy's own default, Argon is its `pro` subagent model, and Flash Low is the cheapest. */
export function defaultTiers(models: Array<Pick<ModelInfo, 'id'>>): Tiers | null {
  const ids = new Set(models.map((model) => model.id));
  return Object.values(TIERS).every((id) => ids.has(id)) ? { ...TIERS } : null;
}

/**
 * agy's models with what routing needs: the family (`gemini`, `gemini-flash`, `claude-sonnet`) from the id without its
 * thinking level; strength from the tier mapping (Neon High 3, Argon Medium 2, Flash Low 1; lower thinking levels step
 * down; other families by their estimated price); the family table's price (a Google AI plan spends quota, not money).
 */
export function antigravityModels(models: ModelInfo[]): ModelInfo[] {
  const entries = models.map((model) => {
    const { base, effort } = splitEffort(model.id);
    const family = familyFromId(base);
    return { id: model.id, family, effort, price: familyPrice(family) };
  });
  const strengths = tierStrengths(entries, defaultTiers(models));
  return models.map((model, index) => ({
    ...model,
    family: entries[index]!.family,
    strength: strengths[index],
    price: entries[index]!.price,
    free: false,
    billing: 'plan',
  }));
}

/** The plan name from a `session/new` reply (`_meta.antigravity.tier.name`). */
export function planOf(reply: unknown): string | null {
  const name = (reply as { _meta?: { antigravity?: { tier?: { name?: unknown } } } } | null)?._meta?.antigravity?.tier?.name;
  return typeof name === 'string' ? name : null;
}
