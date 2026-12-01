import { spawn } from 'node:child_process';

/** A finished process: its exit code, its output (capped), and whether the program wasn't found at all. */
export interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
  /** The program isn't installed (not on PATH). */
  missing: boolean;
}

const OUTPUT_LIMIT = 1_000_000;

/**
 * Runs a program with no shell and waits for it. `verbatim` hands the arguments to the program as written (Windows'
 * `cmd /c`, which parses its own command line).
 */
export function runProcess(file: string, args: string[], { cwd, verbatim = false, input }: { cwd?: string; verbatim?: boolean; input?: string } = {}): Promise<Ran> {
  return new Promise((done) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (ran: Ran) => {
      if (settled) return;
      settled = true;
      done(ran);
    };
    const child = spawn(file, args, { cwd, shell: false, windowsHide: true, windowsVerbatimArguments: verbatim, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < OUTPUT_LIMIT) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < OUTPUT_LIMIT) stderr += chunk.toString('utf8');
    });
    if (input !== undefined) child.stdin?.end(input);
    child.on('error', (error: NodeJS.ErrnoException) => finish({ code: null, stdout, stderr: stderr || error.message, missing: error.code === 'ENOENT' }));
    child.on('close', (code) => finish({ code, stdout, stderr, missing: false }));
  });
}

/** `npm <args>`: npm is a `.cmd` on Windows, which Node runs only through `cmd /c`. The arguments are fixed, never user text. */
export function runNpm(args: string[], cwd: string): Promise<Ran> {
  if (process.platform !== 'win32') return runProcess('npm', args, { cwd });
  return runProcess(process.env['ComSpec'] ?? 'cmd.exe', ['/d', '/s', '/c', ['npm', ...args].join(' ')], { cwd, verbatim: true });
}
