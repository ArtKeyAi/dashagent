import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildSources, classWarnings, esbuildCompiler, readSources, typeCheckDashboard } from '@dashagent/host';
import { DASHBOARD_DIR } from '@dashagent/suite';
import type { BuildProblem } from '@dashagent/types';
import { assets, findTsc } from '../assets';
import type { Problem } from '../problems';
import { problem, SEE_AUTHORING } from './problem';

/**
 * The dashboard checks, with the app's own pieces: its type check (the native compiler over the SDK's shipped
 * declarations, with the same options), its build (its compiler and import policy), and unknown style classes as
 * warnings. A suite without `dashboard/` has nothing to check here.
 */

export const hasDashboard = (folder: string) => existsSync(join(folder, DASHBOARD_DIR)) && statSync(join(folder, DASHBOARD_DIR)).isDirectory();

export async function dashboardProblems(folder: string, checkDir: string): Promise<Problem[]> {
  const sources = hasDashboard(folder) ? readSources(folder, esbuildCompiler.id) : null;
  if (!sources) return [];
  const checker = { tsc: findTsc(), types: assets.sdk };
  const [types, build] = await Promise.all([typeCheckDashboard(folder, checkDir, { checker }), buildSources(folder, sources, esbuildCompiler, null)]);

  const problems: Problem[] = types.problems.map(typeProblem);
  if (types.unavailable) {
    problems.push(
      problem(
        'error',
        'types',
        DASHBOARD_DIR,
        null,
        `The type check didn't finish: ${types.unavailable}.`,
        'Run validate again; if it fails the same way, reinstall the CLI (npm install). --no-dashboard skips this check meanwhile.',
      ),
    );
  }
  problems.push(...build.problems.map((item) => buildProblem(item, 'error')), ...build.warnings.map((item) => buildProblem(item, 'warning')));
  const classes = readClasses();
  if (classes) {
    for (const warning of classWarnings(sources.files, classes)) {
      problems.push(problem('warning', 'styles', warning.file, warning.line, warning.message, `Use the kit's utility classes, or an inline style with the token variables. ${SEE_AUTHORING}`));
    }
  }
  return problems;
}

/** `message (TS2322, column 7)` from the type check: the column moves into its own field. */
function typeProblem({ file, line, message }: BuildProblem): Problem {
  const match = /^(.*) \((TS\d+), column (\d+)\)$/s.exec(message);
  const text = match ? `${match[1]} (${match[2]})` : message;
  const fix = /TS2307|Cannot find module/.test(message)
    ? 'Import only react, @dashagent/dashboard and relative files under dashboard/.'
    : `Fix the code at this line so its types match. ${SEE_AUTHORING}`;
  return problem('error', 'types', file, line, text, fix, match ? Number(match[3]) : null);
}

function buildProblem({ file, line, message }: BuildProblem, severity: Problem['severity']): Problem {
  const fix = /import|Could not resolve|isn't allowed|not allowed/i.test(message)
    ? 'Import only react, @dashagent/dashboard and relative files under dashboard/; no npm packages and no Node APIs.'
    : /App\.tsx is missing/.test(message)
      ? 'Add dashboard/App.tsx with a default export that renders <Pages> and <RunPanel />.'
      : `Fix the code at this line so it compiles. ${SEE_AUTHORING}`;
  return problem(severity, 'build', file, line, message, fix);
}

/** The kit's utility classes, shipped with the CLI; null (no style warnings) when the file isn't there. */
function readClasses(): ReadonlySet<string> | null {
  try {
    const list = JSON.parse(readFileSync(assets.classes, 'utf8')) as unknown;
    return Array.isArray(list) ? new Set(list.filter((name): name is string => typeof name === 'string')) : null;
  } catch {
    return null;
  }
}
