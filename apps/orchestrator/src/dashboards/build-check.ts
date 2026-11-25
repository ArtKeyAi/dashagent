import { posix } from 'node:path';
import type { BuildProblem } from '@dashagent/types';

/**
 * Checks a dashboard's source before it compiles (M5 "Building and serving"), pure. Dashboards import only `react`,
 * `@dashagent/dashboard` and their own files under `dashboard/`; anything else fails the build with its file and line.
 * The compiler's resolver enforces the same list; this check gives the agent every problem at once, with lines.
 */

export interface SourceFile {
  /** Relative to the pipeline folder, with forward slashes (`dashboard/App.tsx`). */
  path: string;
  text: string;
}

export const DASHBOARD_ENTRY = 'dashboard/App.tsx';
export const ALLOWED_IMPORTS = new Set(['react', 'react/jsx-runtime', '@dashagent/dashboard']);
export const CODE_FILE = /\.(tsx?|jsx?|mjs)$/i;

/** Comments blanked out, line breaks kept, so a commented-out import isn't read and lines still count right. */
function withoutComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    .replace(/^([ \t]*)\/\/.*$/gm, '$1');
}

const IMPORT = /\b(?:import|export)\s+(?:type\s+)?(?:[\w$*{}\s,]+?\s+from\s+)?(['"])([^'"\n]+)\1|\bimport\s*\(\s*(['"])([^'"\n]+)\3\s*\)|\brequire\s*\(\s*(['"])([^'"\n]+)\5\s*\)/g;

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

/** Every import a dashboard may not make. */
export function importProblems(files: SourceFile[]): BuildProblem[] {
  const problems: BuildProblem[] = [];
  for (const file of files.filter((candidate) => CODE_FILE.test(candidate.path))) {
    const text = withoutComments(file.text);
    for (const match of text.matchAll(IMPORT)) {
      const specifier = match[2] ?? match[4] ?? match[6] ?? '';
      if (ALLOWED_IMPORTS.has(specifier)) continue;
      if (specifier.startsWith('./') || specifier.startsWith('../')) {
        const target = posix.normalize(posix.join(posix.dirname(file.path), specifier));
        if (target.startsWith('dashboard/')) continue;
        problems.push({ file: file.path, line: lineAt(text, match.index), message: `"${specifier}" leads outside dashboard/; import only files under dashboard/.` });
        continue;
      }
      problems.push({
        file: file.path,
        line: lineAt(text, match.index),
        message: `"${specifier}" can't be imported. Dashboards import only react, @dashagent/dashboard and their own files under dashboard/.`,
      });
    }
  }
  return problems;
}

const CLASS_NAME = /\bclassName\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(?:"([^"]*)"|'([^']*)'|`([^`$]*)`)\s*\})/g;

/**
 * Style classes written as plain strings that aren't in the kit's utility set (`allowed`). They still build, but they
 * have no style, so the agent is told. Classes built at run time aren't checked.
 */
export function classWarnings(files: SourceFile[], allowed: ReadonlySet<string>): BuildProblem[] {
  const warnings: BuildProblem[] = [];
  for (const file of files.filter((candidate) => CODE_FILE.test(candidate.path))) {
    for (const match of file.text.matchAll(CLASS_NAME)) {
      const value = match.slice(1).find((group) => group !== undefined) ?? '';
      const unknown = value.split(/\s+/).filter((name) => name && !allowed.has(name));
      if (unknown.length > 0) {
        warnings.push({
          file: file.path,
          line: lineAt(file.text, match.index),
          message: `Unknown style ${unknown.length === 1 ? 'class' : 'classes'} ${unknown.join(', ')}: use the kit's utility classes (AUTHORING.md) or inline styles with the token variables.`,
        });
      }
    }
  }
  return warnings;
}
