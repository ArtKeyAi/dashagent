import { posix, win32 } from 'node:path';
import type { PermissionMode } from '@dashagent/types';
import type { ThreadReply } from './protocol';

/**
 * Our three modes on Codex (M2 spike, `docs/milestones/m2/codex.md`):
 * - Manual: `workspace-write`, the folder `untrusted` in the thread's config, and no `approvalPolicy`
 *   (Codex then asks for every command and edit; `approvalPolicy: "untrusted"` itself is retired in the docs).
 * - Accept edits: the same, and the adapter accepts file changes that stay inside the folder, and PowerShell commands
 *   that provably only read or write files inside it (`powershell.ts`).
 * - Auto: `workspace-write`, `on-request`, the folder `trusted`.
 * An explicit trust level also stops Codex from writing a trust entry into the user's `config.toml`.
 */

type TrustLevel = 'trusted' | 'untrusted';

export const TRUST: Record<PermissionMode, TrustLevel> = { manual: 'untrusted', acceptEdits: 'untrusted', auto: 'trusted' };
export const POLICY: Record<PermissionMode, string> = { manual: 'untrusted', acceptEdits: 'untrusted', auto: 'on-request' };

/** Codex stores Windows trust keys lowercased, and a lowercased entry on disk beats an exact-case override. */
export function trustKeys(cwd: string, level: TrustLevel, platform: NodeJS.Platform): Record<string, { trust_level: TrustLevel }> {
  const keys = platform === 'win32' ? [cwd, cwd.toLowerCase()] : [cwd];
  return Object.fromEntries(keys.map((key) => [key, { trust_level: level }]));
}

/** Without Codex's Windows sandbox, commands run unsandboxed, so only Manual (which asks for everything) is safe. */
export function effectiveMode(mode: PermissionMode, sandboxReady: boolean): PermissionMode {
  return sandboxReady ? mode : 'manual';
}

export const NO_SANDBOX_MESSAGE =
  'Codex\'s Windows sandbox isn\'t set up on this computer, so commands would run without it. This session runs in Manual mode: every command and edit asks first. Set up the sandbox in Codex to use Accept edits or Auto.';

export interface ThreadOptions {
  cwd: string;
  mode: PermissionMode;
  model: string;
  /** Null: Codex's own default for the model (or the user's `model_reasoning_effort`). */
  effort: string | null;
  platform: NodeJS.Platform;
  /** Extra `config` entries, such as MCP servers. */
  config?: Record<string, unknown>;
}

export function threadParams({ cwd, mode, model, effort, platform, config = {} }: ThreadOptions) {
  return {
    cwd,
    model,
    approvalsReviewer: 'user',
    sandbox: 'workspace-write',
    ...(mode === 'auto' ? { approvalPolicy: 'on-request' } : {}),
    config: { ...config, ...(effort ? { model_reasoning_effort: effort } : {}), projects: trustKeys(cwd, TRUST[mode], platform) },
  };
}

/** Per-turn overrides, for a resumed thread or a mode change: they apply to that turn and the ones after it. */
export function turnOverrides(mode: PermissionMode) {
  return {
    approvalPolicy: POLICY[mode],
    approvalsReviewer: 'user',
    sandboxPolicy: { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true },
  };
}

/**
 * Why the thread Codex started doesn't match the mode we asked for, or null if it does. A resumed thread keeps
 * its stored approval policy, so its policy isn't checked: the session sends per-turn overrides instead.
 */
export function threadProblem(reply: ThreadReply, mode: PermissionMode, sandboxReady: boolean, { checkPolicy = true } = {}): string | null {
  const sandbox = reply.sandbox?.type ?? 'unknown';
  if (checkPolicy && reply.approvalPolicy !== POLICY[mode]) {
    return `Codex started this session with approval policy "${JSON.stringify(reply.approvalPolicy)}" instead of "${POLICY[mode]}", so it was stopped before any prompt.`;
  }
  // Without the Windows sandbox, Codex reports `readOnly` in place of `workspaceWrite`.
  const sandboxOk = sandbox === 'workspaceWrite' ? reply.sandbox?.excludeTmpdirEnvVar === true : !sandboxReady && sandbox === 'readOnly';
  if (!sandboxOk) return `Codex started this session with a "${sandbox}" sandbox instead of the expected one, so it was stopped before any prompt.`;
  return null;
}

/** Accept edits: a change is accepted without asking only when every path stays inside the session folder. */
export function editsInside(paths: string[], cwd: string, platform: NodeJS.Platform): boolean {
  const path = platform === 'win32' ? win32 : posix;
  const fold = (value: string) => (platform === 'win32' ? value.toLowerCase() : value);
  const root = fold(path.resolve(cwd));
  return (
    paths.length > 0 &&
    paths.every((file) => {
      const relative = path.relative(root, fold(path.resolve(cwd, file)));
      return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
    })
  );
}
