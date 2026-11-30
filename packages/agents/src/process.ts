import { spawn, spawnSync, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { delimiter, extname, join } from 'node:path';
import type { Readable } from 'node:stream';

/** Process helpers shared by every adapter: a clean environment, no shell, tree kills, and one way to end them all. */

/**
 * The variables an agent may inherit. Everything else (our own session's `CLAUDE_*`,
 * `ANTHROPIC_BASE_URL`, stray keys) is dropped. Matched without case, as Windows does.
 */
const BASE_ALLOW = [
  // System and user folders.
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'SYSTEMDRIVE', 'TEMP', 'TMP', 'TMPDIR',
  'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA',
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)',
  'COMMONPROGRAMW6432', 'PUBLIC', 'ALLUSERSPROFILE', 'PSMODULEPATH',
  // Identity and locale.
  'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'USER', 'LOGNAME', 'OS', 'PROCESSOR_ARCHITECTURE',
  'NUMBER_OF_PROCESSORS', 'LANG', 'LANGUAGE', 'TZ', 'SHELL', 'TERM',
  // Desktop session (the agents' own keychain sign-ins need these on Linux).
  'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'DISPLAY', 'WAYLAND_DISPLAY', 'SSH_AUTH_SOCK',
  // Network setup the user chose.
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
];
const BASE_PREFIXES = ['LC_'];

export interface ChildEnvOptions {
  /** Extra inherited names this agent needs, such as `CODEX_HOME`. */
  allow?: string[];
  /** Values to set, such as declared keys. These win over inherited values. */
  set?: Record<string, string>;
  base?: NodeJS.ProcessEnv;
}

export function childEnv({ allow = [], set = {}, base = process.env }: ChildEnvOptions = {}): Record<string, string> {
  const allowed = new Set([...BASE_ALLOW, ...allow].map((name) => name.toUpperCase()));
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined) continue;
    const upper = name.toUpperCase();
    if (allowed.has(upper) || BASE_PREFIXES.some((prefix) => upper.startsWith(prefix))) env[name] = value;
  }
  for (const [name, value] of Object.entries(set)) {
    // Replace any inherited spelling of the same name, so Windows never sees two.
    for (const existing of Object.keys(env)) if (existing.toUpperCase() === name.toUpperCase()) delete env[existing];
    env[name] = value;
  }
  return env;
}

/** Finds an executable on PATH, the way the shell would. Returns every match in PATH order. */
export function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const pathValue = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? '';
  const exts =
    process.platform === 'win32'
      ? extname(name)
        ? ['']
        : (env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD').split(';').map((ext) => ext.toLowerCase())
      : [''];
  const found: string[] = [];
  for (const dir of pathValue.split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir.replace(/^"|"$/g, ''), name + ext);
      try {
        if (existsSync(candidate) && statSync(candidate).isFile() && !found.includes(candidate)) found.push(candidate);
      } catch {
        // Unreadable PATH entries are skipped, as the shell does.
      }
    }
  }
  return found;
}

/** True for files Node can only run through a shell. Adapters must resolve these to the real binary. */
export function needsShell(file: string): boolean {
  return /\.(cmd|bat)$/i.test(file);
}

export interface SpawnOptions {
  cwd: string;
  env: Record<string, string>;
}

/**
 * Every process `spawnAgent` and `runCommand` started that hasn't exited yet: sessions, checks, model listings and
 * version reads alike, whoever started them. `killAll` ends them when the app quits.
 */
const running = new Set<ChildProcess>();

function track<T extends ChildProcess>(child: T): T {
  // A spawn that failed has no PID and never exits; it reports an `error` instead.
  if (child.pid === undefined) return child;
  running.add(child);
  child.once('exit', () => running.delete(child));
  return child;
}

/** Starts an agent with no shell and piped stdio. On POSIX it gets its own process group, for tree kills. */
export function spawnAgent(file: string, args: string[], { cwd, env }: SpawnOptions): ChildProcessWithoutNullStreams {
  if (needsShell(file)) throw new Error(`Refusing to run a shell script as an agent: ${file}`);
  return track(
    spawn(file, args, {
      cwd,
      env,
      stdio: 'pipe',
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
    }),
  );
}

/** POSIX: the process's group (`spawnAgent` makes one per agent), else the process alone. */
function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
}

/** Ends a process and everything it started. Only ever called with PIDs this app spawned. */
export function killTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('exit', () => resolve());
      killer.once('error', () => resolve());
      return;
    }
    killGroup(pid);
    resolve();
  });
}

/**
 * Ends every agent process still running (`running`), each with everything it started. Synchronous, so it works on
 * the way out (`process.on('exit')`), however the orchestrator ends: a shutdown, the app's kill, or a crash. Agents
 * don't end with the orchestrator by themselves: on POSIX each has its own process group.
 */
export function killAll(): void {
  const pids = [...running].flatMap((child) => (child.pid === undefined ? [] : [child.pid]));
  running.clear();
  if (pids.length === 0) return;
  if (process.platform === 'win32') {
    // One taskkill for them all; a PID that's already gone doesn't stop the rest.
    spawnSync('taskkill', ['/T', '/F', ...pids.flatMap((pid) => ['/PID', String(pid)])], { windowsHide: true, stdio: 'ignore', timeout: 10_000 });
    return;
  }
  for (const pid of pids) killGroup(pid);
}

/** Plain words for an agent that didn't come up in time, with what to try. `command` is what starts it in a terminal. */
export function startTimeout(name: string, ms: number, command: string | null): Error {
  const advice = command ? `Try again, or run ${command} in a terminal to see why.` : 'Try again in a moment.';
  return new Error(`${name} didn't start within ${Math.round(ms / 1000)} seconds. ${advice}`);
}

/**
 * Stops a child gently, then firmly: close stdin (every supported agent exits on EOF),
 * wait up to `graceMs`, then kill its tree.
 */
export async function stopChild(child: ChildProcessWithoutNullStreams, graceMs = 2_000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.stdin.end();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), graceMs);
    }),
  ]);
  clearTimeout(timer);
  if (timedOut && child.pid !== undefined) {
    await killTree(child.pid);
    await exited;
  }
}

/** Calls `onLine` for each complete line on a stream, without the line ending. */
export function readLines(stream: Readable, onLine: (line: string) => void): void {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buffer += chunk;
    let index: number;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      if (line) onLine(line);
    }
  });
  stream.on('end', () => {
    const line = buffer.replace(/\r$/, '');
    buffer = '';
    if (line) onLine(line);
  });
}

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Runs a short command (such as `--version` or a status check) with no shell and a hard timeout. */
export function runCommand(
  file: string,
  args: string[],
  { cwd, env, timeoutMs = 15_000, input }: { cwd?: string; env?: Record<string, string>; timeoutMs?: number; input?: string } = {},
): Promise<CommandResult> {
  if (needsShell(file)) return Promise.reject(new Error(`Refusing to run a shell script: ${file}`));
  return new Promise((resolve, reject) => {
    const child = track(
      spawn(file, args, {
        cwd,
        env: env ?? childEnv(),
        stdio: 'pipe',
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
      }),
    );
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid !== undefined) void killTree(child.pid);
    }, timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
    child.stdin.end(input);
  });
}
