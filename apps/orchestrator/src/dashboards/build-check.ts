import type { BuildProblem } from '@dashagent/types';

/** A dashboard's sources, and the style-class check after it compiles (M5 "Building and serving"). Pure. */

export interface SourceFile {
  /** Relative to the pipeline folder, with forward slashes (`dashboard/App.tsx`). */
  path: string;
  text: string;
}

export const DASHBOARD_ENTRY = 'dashboard/App.tsx';
export const CODE_FILE = /\.(tsx?|jsx?|mjs)$/i;

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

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
