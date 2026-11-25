import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, sep } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { childEnv, findOnPath, killTree } from '@dashagent/agents';
import { pathProblem } from '@dashagent/dashboard/check';
import { BIN_DIR, parseResultLine } from '@dashagent/pipeline';
import { binPath } from '../pipelines/launch';

/**
 * The script executor (M5 `runs.script`; M5b's script steps reuse it): runs one file from the pipeline folder with no
 * agent and no shell. The interpreter comes from the extension, the cwd is the folder, the environment carries the
 * pipeline's keys and `bin/` on PATH, output goes to a capped log, and the last stdout line is the summary.
 */

/** Folders whose files a dashboard or the chat may run. */
export const SCRIPT_DIRS = ['scripts', BIN_DIR] as const;
/** The most of a script's output the log keeps. */
export const SCRIPT_LOG_LIMIT = 2_000_000;
const MAX_SCRIPTS = 500;
const SUMMARY_LIMIT = 500;
const RESULT_LINE = /^\s*\**RESULT\**\s*:/i;

const samePrefix = (path: string, root: string) =>
  process.platform === 'win32' ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root);

/** True when `path` (real) is `folder` (real) or inside it. */
export function isInside(folder: string, path: string): boolean {
  const root = folder.endsWith(sep) ? folder : `${folder}${sep}`;
  return samePrefix(`${path}${sep}`, root);
}

/** The runnable files under `scripts/` and `bin/`, relative with forward slashes. Links are skipped. */
export function listScripts(folder: string): string[] {
  const found: string[] = [];
  const walk = (relative: string) => {
    if (found.length >= MAX_SCRIPTS) return;
    for (const entry of readdirSync(join(folder, relative), { withFileTypes: true })) {
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && found.length < MAX_SCRIPTS) found.push(path);
    }
  };
  for (const dir of SCRIPT_DIRS) {
    try {
      if (statSync(join(folder, dir)).isDirectory()) walk(dir);
    } catch {
      // No such folder.
    }
  }
  return found.sort();
}

/** The script's real path, after checking that it's a file under `scripts/` or `bin/` that stays inside the folder. */
export function scriptFile(folder: string, path: string): string {
  const problem = pathProblem(path, 'read');
  if (problem) throw new Error(problem);
  if (!SCRIPT_DIRS.some((dir) => path.toLowerCase().startsWith(`${dir}/`))) throw new Error(`${path} isn't under scripts/ or bin/.`);
  const root = realpathSync.native(folder);
  const full = join(root, ...path.split('/'));
  if (!existsSync(full) || !statSync(full).isFile()) throw new Error(`There is no script ${path}.`);
  const real = realpathSync.native(full);
  if (!isInside(root, real)) throw new Error(`${path} leads outside the pipeline folder.`);
  return real;
}

/** What runs a file: its interpreter by extension, else the file itself. */
export interface ScriptCommand {
  file: string;
  args: string[];
  /** Variables this interpreter needs on top of the script's environment. */
  env: Record<string, string>;
  /** `cmd /c` gets its command line exactly as written (see `cmdLine`). */
  verbatim: boolean;
}

/** Python: a real install before the Microsoft Store's stand-in, then the `py` launcher. */
function python(env: Record<string, string>): string {
  if (process.platform !== 'win32') {
    const found = [...findOnPath('python3', env), ...findOnPath('python', env)][0];
    if (!found) throw new Error("Python isn't installed (python3 isn't on PATH).");
    return found;
  }
  const candidates = findOnPath('python', env);
  const real = candidates.find((path) => !/[\\/]WindowsApps[\\/]/i.test(path));
  const found = real ?? findOnPath('py', env)[0] ?? candidates[0];
  if (!found) throw new Error("Python isn't installed (neither python nor py is on PATH).");
  return found;
}

function onPath(name: string, env: Record<string, string>, fallback?: string): string {
  const found = findOnPath(name, env)[0] ?? (fallback && existsSync(fallback) ? fallback : undefined);
  if (!found) throw new Error(`${name} isn't installed (it isn't on PATH).`);
  return found;
}

/** `cmd` expands `%` and ends a quoted argument at `"`, so a batch file's arguments may contain neither. */
const CMD_UNSAFE = /["%\r\n]/;

/** The command line for `cmd /d /s /c`: /s drops the outer quotes, and every part stays quoted. */
function cmdLine(file: string, args: string[]): string {
  const bad = [file, ...args].find((part) => CMD_UNSAFE.test(part));
  if (bad !== undefined) throw new Error(`A batch file's arguments can't contain ", % or line breaks: ${JSON.stringify(bad.slice(0, 80))}.`);
  return `/d /s /c ""${[file, ...args].join('" "')}""`;
}

export function scriptCommand(file: string, args: string[], env: Record<string, string>): ScriptCommand {
  const ext = extname(file).toLowerCase();
  const plain = { env: {}, verbatim: false };
  switch (ext) {
    case '.py':
      return { ...plain, file: python(env), args: [file, ...args] };
    case '.js':
    case '.mjs':
    case '.cjs':
      // The app's own Node: in the installed app, process.execPath is Electron, which runs as Node with this variable.
      return { file: process.execPath, args: [file, ...args], env: { ELECTRON_RUN_AS_NODE: '1' }, verbatim: false };
    case '.ps1':
      return process.platform === 'win32'
        ? {
            ...plain,
            file: onPath('powershell', env, join(env['SystemRoot'] ?? env['SYSTEMROOT'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')),
            args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...args],
          }
        : { ...plain, file: onPath('pwsh', env), args: ['-NoProfile', '-NonInteractive', '-File', file, ...args] };
    case '.sh':
      return { ...plain, file: onPath('bash', env), args: [file, ...args] };
    case '.cmd':
    case '.bat':
      if (process.platform !== 'win32') throw new Error(`${ext} files run on Windows only.`);
      return { file: env['ComSpec'] ?? env['COMSPEC'] ?? 'cmd.exe', args: [cmdLine(file, args)], env: {}, verbatim: true };
    default:
      return { ...plain, file, args };
  }
}

/** A script's environment: the allowed system variables, the pipeline's keys, UTF-8 for Python, and `bin/` first on PATH. */
export function scriptEnv({ folder, keys, hasBin }: { folder: string; keys: Record<string, string>; hasBin: boolean }): Record<string, string> {
  return childEnv({
    set: { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', ...keys, ...(hasBin ? { PATH: binPath(folder) } : {}) },
  });
}

export interface ScriptRun {
  /** The pipeline folder (a real path): the script's cwd. */
  folder: string;
  /** The script's real path, from `scriptFile`. */
  file: string;
  args: string[];
  env: Record<string, string>;
  /** Where stdout and stderr go, capped at `SCRIPT_LOG_LIMIT`. */
  logFile: string;
  /** Stops the script and everything it started. */
  signal: AbortSignal;
  /** Each chunk of stdout, as text, while it runs. */
  onOutput?: (text: string) => void;
}

export interface ScriptResult {
  ok: boolean;
  /** The exit code; null when it was stopped or couldn't start. */
  code: number | null;
  stopped: boolean;
  /** The last `RESULT:` line's summary, else the last non-empty line of stdout. */
  summary: string | null;
  error: string | null;
}

export function runScript(run: ScriptRun): Promise<ScriptResult> {
  const { folder, file, args, env, logFile, signal, onOutput } = run;
  if (signal.aborted) return Promise.resolve({ ok: false, code: null, stopped: true, summary: null, error: null });
  mkdirSync(dirname(logFile), { recursive: true });
  const log = createWriteStream(logFile);
  let logged = 0;
  const write = (chunk: Buffer) => {
    if (logged >= SCRIPT_LOG_LIMIT) return;
    const room = SCRIPT_LOG_LIMIT - logged;
    log.write(chunk.length > room ? chunk.subarray(0, room) : chunk);
    logged += Math.min(chunk.length, room);
    if (logged >= SCRIPT_LOG_LIMIT) log.write('\n[The log was cut here.]\n');
  };
  const lastLine = (decoder: StringDecoder) => {
    let tail = '';
    let last: string | null = null;
    let result: string | null = null;
    return {
      add(chunk: Buffer) {
        const text = decoder.write(chunk);
        const lines = (tail + text).split('\n');
        tail = (lines.pop() ?? '').slice(-SUMMARY_LIMIT * 4);
        for (const line of lines) {
          if (!line.trim()) continue;
          last = line.trim();
          if (RESULT_LINE.test(line)) result = last;
        }
        return text;
      },
      /** The last `RESULT:` line's summary (M5b D6), else the last line. */
      last: () => {
        const final = tail.trim() || null;
        const resultLine = final && RESULT_LINE.test(final) ? final : result;
        const summary = resultLine ? parseResultLine(resultLine)?.summary : null;
        return (summary || final || last)?.slice(0, SUMMARY_LIMIT) ?? null;
      },
    };
  };
  const out = lastLine(new StringDecoder('utf8'));
  const err = lastLine(new StringDecoder('utf8'));

  return new Promise<ScriptResult>((resolve) => {
    let settled = false;
    // A failed spawn emits `error` and then `close`: the first one settles.
    const done = (result: ScriptResult) => {
      if (settled) return;
      settled = true;
      log.end(() => resolve(result));
    };
    let command: ScriptCommand;
    try {
      command = scriptCommand(file, args, env);
    } catch (error) {
      done({ ok: false, code: null, stopped: false, summary: null, error: (error as Error).message });
      return;
    }
    const child = spawn(command.file, command.args, {
      cwd: folder,
      env: { ...env, ...command.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: command.verbatim,
      // Its own process group on POSIX, so Stop ends everything it started.
      detached: process.platform !== 'win32',
    });
    const stop = () => {
      if (child.pid !== undefined) void killTree(child.pid);
    };
    signal.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      // Streamed while the log has room, so a chatty script can't flood the app's events.
      const streaming = logged < SCRIPT_LOG_LIMIT;
      write(chunk);
      const text = out.add(chunk);
      if (text && streaming) onOutput?.(text);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      write(chunk);
      err.add(chunk);
    });
    child.once('error', (error) => {
      signal.removeEventListener('abort', stop);
      done({ ok: false, code: null, stopped: false, summary: null, error: `Couldn't start ${command.file}: ${error.message}` });
    });
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) return done({ ok: false, code: null, stopped: true, summary: out.last(), error: null });
      const ok = code === 0;
      const reason = err.last();
      done({ ok, code, stopped: false, summary: out.last(), error: ok ? null : `Exited with code ${code ?? 'none'}${reason ? `: ${reason}` : '.'}` });
    });
  });
}
