import type { ListedHook } from './protocol';

/**
 * A pipeline's hooks on Codex (M4 runtime spike): each event goes in as `-c hooks.<Event>=<inline TOML>`, and the
 * hooks are trusted for this session only by a `-c hooks.state={…}` table, so nothing is written to the user's
 * `config.toml`. Codex reports the hash each hook is trusted at; the formula isn't documented, so it's never computed here.
 */

/** The events Codex runs hooks for (its `HookEventName`, Codex 0.160.0). Claude's other events don't run on Codex. */
const EVENTS = new Set([
  'PreToolUse', 'PermissionRequest', 'PostToolUse', 'PreCompact', 'PostCompact', 'SessionStart', 'SessionEnd',
  'UserPromptSubmit', 'SubagentStart', 'SubagentStop', 'Stop', 'Interrupt',
]);
/** The handler fields Codex reads. */
const HANDLER_FIELDS = ['type', 'command', 'commandWindows', 'timeout', 'async', 'statusMessage'];
/** Where `hooks/list` says hooks given by `-c` come from. */
export const SESSION_SOURCE = 'sessionFlags';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function tomlString(text: string): string {
  // A literal string needs no escapes, which keeps Windows paths and quoted commands readable.
  if (!/['\x00-\x1f\x7f]/.test(text)) return `'${text}'`;
  const escaped = text.replace(/[\\"\x00-\x1f\x7f]/g, (char) =>
    char === '\\' || char === '"' ? `\\${char}` : `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `"${escaped}"`;
}

const tomlKey = (key: string) => (/^[A-Za-z0-9_-]+$/.test(key) ? key : tomlString(key));

/** One TOML value: a string, number, boolean, array or inline table. */
export function tomlValue(value: unknown): string {
  if (typeof value === 'string') return tomlString(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(tomlValue).join(', ')}]`;
  if (isRecord(value)) {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    return entries.length > 0 ? `{ ${entries.map(([key, item]) => `${tomlKey(key)} = ${tomlValue(item)}`).join(', ')} }` : '{}';
  }
  throw new Error(`A hook setting can't be written as TOML (${typeof value}).`);
}

/**
 * Claude-format hooks as `-c` flags, one per event Codex knows; only command handlers are kept. On Windows Codex runs a
 * command through PowerShell, which turns a native exit code 2 (block) into 1, so each one also gets a `commandWindows`
 * that exits with the command's own code. `count` is how many handlers the flags hold.
 */
export function hookFlags(hooks: Record<string, unknown>, platform: NodeJS.Platform): { args: string[]; count: number } {
  const args: string[] = [];
  let count = 0;
  for (const [event, groups] of Object.entries(hooks)) {
    if (!EVENTS.has(event) || !Array.isArray(groups)) continue;
    const kept = groups.flatMap((group) => {
      if (!isRecord(group) || !Array.isArray(group['hooks'])) return [];
      const handlers = group['hooks'].flatMap((handler) => {
        if (!isRecord(handler) || handler['type'] !== 'command' || typeof handler['command'] !== 'string') return [];
        const picked = Object.fromEntries(HANDLER_FIELDS.filter((field) => handler[field] !== undefined).map((field) => [field, handler[field]]));
        if (platform === 'win32' && picked['commandWindows'] === undefined) picked['commandWindows'] = `${handler['command']}; exit $LASTEXITCODE`;
        return [picked];
      });
      count += handlers.length;
      const matcher = typeof group['matcher'] === 'string' ? { matcher: group['matcher'] } : {};
      return handlers.length > 0 ? [{ ...matcher, hooks: handlers }] : [];
    });
    if (kept.length > 0) args.push('-c', `hooks.${event}=${tomlValue(kept)}`);
  }
  return { args, count };
}

/**
 * The `hooks.state` flag value: the session's own hooks trusted at the hash Codex reported, and every other hook it
 * listed (the user's, a project's, a plugin's) turned off, so only the pipeline's hooks run. Managed hooks are the
 * administrator's and stay as they are.
 */
export function hookState(listed: ListedHook[]): string {
  const state: Record<string, Record<string, unknown>> = {};
  for (const hook of listed) {
    if (hook.isManaged) continue;
    if (hook.source !== SESSION_SOURCE) state[hook.key] = { enabled: false };
    else if (hook.currentHash) state[hook.key] = { trusted_hash: hook.currentHash };
    else throw new Error(`Codex gave no hash for the pipeline's hook ${hook.key}, so it can't be trusted.`);
  }
  return `hooks.state=${tomlValue(state)}`;
}
