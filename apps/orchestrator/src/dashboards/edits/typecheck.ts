import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BuildProblem } from '@dashagent/types';

/**
 * The dashboard type check (M5b task 7, `m5b/check.md`): the native TypeScript 7 compiler over a staged dashboard,
 * against the SDK's shipped declarations. It sees what a render can't: click handlers, error and empty branches,
 * wrong kit props and SDK arguments, with the agent's file and line. A missing or failing checker never blocks a job:
 * the check then reports itself unavailable and the build alone decides.
 */

export const TYPECHECK_TIMEOUT_MS = 30_000;
/** The most type problems one check shows; a broken page can produce hundreds. */
export const MAX_TYPE_PROBLEMS = 30;
/** The check's options, shipped with the declarations by `packages/dashboard/scripts/check-types.mjs`. */
export const CHECK_CONFIG = 'tsconfig.check.json';
const TSC = process.platform === 'win32' ? 'tsc.exe' : 'tsc';
const OUTPUT_LIMIT = 1_000_000;

export interface TypeChecker {
  /** The native compiler. */
  tsc: string;
  /** The declaration set (`node_modules/` and `tsconfig.check.json`). */
  types: string;
}

export interface TypeCheckResult {
  problems: BuildProblem[];
  /** Why the check didn't run, or null when it did. */
  unavailable: string | null;
}

/** The repo's `packages/dashboard/dist/check-types` in development: walked up to from this module (source or bundle). */
function devTypes(): string | null {
  for (let dir = dirname(fileURLToPath(import.meta.url)); ; dir = dirname(dir)) {
    const candidate = join(dir, 'packages', 'dashboard', 'dist', 'check-types');
    if (existsSync(join(dir, 'packages', 'dashboard', 'package.json'))) return candidate;
    if (dirname(dir) === dir) return null;
  }
}

/**
 * Where the checker is. The packaged app sets `DASHAGENT_CHECK_TYPES` (and may set `DASHAGENT_TSC_PATH`); in
 * development both come from `packages/dashboard/dist/check-types`, which the dashboard package's build writes.
 */
export function findTypeChecker(env: NodeJS.ProcessEnv = process.env): TypeChecker | null {
  const types = env['DASHAGENT_CHECK_TYPES'] || devTypes();
  if (!types || !existsSync(join(types, CHECK_CONFIG))) return null;
  const tsc = env['DASHAGENT_TSC_PATH'] || join(types, 'tsc', TSC);
  return existsSync(tsc) ? { tsc, types } : null;
}

const slash = (path: string) => path.replaceAll('\\', '/');
const DIAGNOSTIC = /^(.+)\((\d+),(\d+)\): error (TS\d+): (.*)$/;

/**
 * `file(line,col): error TSnnnn: message` lines (`--pretty false`) as problems, relative to the pipeline folder.
 * An indented line continues the problem before it. Only files under `dashboard/` count: anything else is the
 * checker's own trouble, not the agent's.
 */
export function parseTscOutput(output: string, folder: string): { problems: BuildProblem[]; other: string[] } {
  const problems: BuildProblem[] = [];
  const other: string[] = [];
  let last: BuildProblem | null = null;
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = DIAGNOSTIC.exec(line);
    if (match) {
      const [, file, row, column, code, message] = match as unknown as [string, string, string, string, string, string];
      const path = slash(relative(folder, resolve(folder, file)));
      if (path.startsWith('dashboard/')) {
        last = { file: path, line: Number(row), message: `${message} (${code}, column ${column})` };
        problems.push(last);
      } else {
        last = null;
        other.push(line);
      }
    } else if (/^\s/.test(line) && last) {
      if (last.message.length < 600) last.message = `${last.message} ${line.trim()}`;
    } else {
      last = null;
      other.push(line);
    }
  }
  return { problems, other };
}

function run(tsc: string, args: string[], cwd: string, timeoutMs: number): Promise<{ code: number | null; output: string } | { error: string }> {
  return new Promise((done) => {
    let output = '';
    let settled = false;
    const finish = (value: { code: number | null; output: string } | { error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(value);
    };
    const child = spawn(tsc, args, { cwd, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const take = (chunk: Buffer) => {
      if (output.length < OUTPUT_LIMIT) output += chunk.toString('utf8');
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (error) => finish({ error: error.message }));
    child.on('close', (code) => finish({ code, output }));
    const timer = setTimeout(() => {
      child.kill();
      finish({ error: `it took longer than ${Math.round(timeoutMs / 1000)} s` });
    }, timeoutMs);
  });
}

/**
 * Type-checks `<folder>/dashboard`. The tsconfig goes in `configDir`, outside the pipeline, so it's never copied back
 * into the user's folder, and it's rewritten for every check. `tsc` runs in the pipeline folder with no shell.
 */
export async function typeCheckDashboard(
  folder: string,
  configDir: string,
  { checker = findTypeChecker(), timeoutMs = TYPECHECK_TIMEOUT_MS }: { checker?: TypeChecker | null; timeoutMs?: number } = {},
): Promise<TypeCheckResult> {
  if (!checker) return { problems: [], unavailable: "the type checker isn't installed with this copy of the app" };
  mkdirSync(configDir, { recursive: true });
  const config = join(configDir, 'tsconfig.json');
  writeFileSync(
    config,
    JSON.stringify({
      extends: slash(join(checker.types, CHECK_CONFIG)),
      include: [`${slash(relative(configDir, join(folder, 'dashboard')))}/**/*`],
    }),
  );
  const result = await run(checker.tsc, ['-p', config, '--pretty', 'false'], folder, timeoutMs);
  if ('error' in result) return { problems: [], unavailable: `the type checker didn't run: ${result.error}` };
  if (result.code === 0) return { problems: [], unavailable: null };
  const { problems, other } = parseTscOutput(result.output, folder);
  if (problems.length === 0) {
    console.error(`[orchestrator] The dashboard type check failed (exit ${result.code}): ${result.output.slice(0, 2000)}`);
    return { problems: [], unavailable: `the type checker failed: ${(other[0] ?? `exit code ${result.code}`).slice(0, 300)}` };
  }
  return { problems, unavailable: null };
}

/** At most `max` problems to show, then one line for the rest. Cut only what's shown: counting needs them all. */
export function shown(problems: BuildProblem[], max = MAX_TYPE_PROBLEMS): BuildProblem[] {
  if (problems.length <= max) return problems;
  const rest = problems.length - max;
  return [...problems.slice(0, max), { file: 'dashboard/', line: null, message: `…and ${rest} more type ${rest === 1 ? 'problem' : 'problems'}.` }];
}
