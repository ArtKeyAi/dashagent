import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { actionPathProblem, type Manifest } from '@dashagent/suite';
import type { Problem } from '../problems';
import { problem } from './problem';

/**
 * The action checks `loadSuite` doesn't make: a script's extension is one the app runs, JavaScript parses
 * (`node --check`), `{{record.<field>}}` names a field of a collection, and `requirements.files` exist. Machine
 * independent: nothing here looks for an interpreter, so the result is the same on every computer.
 */

type LineOf = (path: Array<string | number>) => number | null;

/** What the app's script executor (`@dashagent/host`'s `scriptCommand`) runs by extension. */
const RUNS = new Set(['.py', '.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.ps1', '.sh', '.cmd', '.bat']);
const WINDOWS_ONLY = new Set(['.cmd', '.bat']);
const JAVASCRIPT = new Set(['.js', '.mjs', '.cjs']);
/** The same templates as `@dashagent/suite`'s `renderArgs`. */
const RECORD_TEMPLATE = /\{\{\s*record\.([A-Za-z_][A-Za-z0-9_-]*)\s*\}\}/g;

export async function actionProblems(folder: string, manifest: Manifest, lineOf: LineOf): Promise<Problem[]> {
  const problems: Problem[] = [];
  const fields = new Set(['id', ...Object.values(manifest.collections ?? {}).flatMap((collection) => Object.keys(collection.fields))]);

  for (const [name, action] of Object.entries(manifest.actions ?? {})) {
    const at = ['actions', name];
    for (const text of strings([action.args ?? [], action.mcp?.args ?? {}])) {
      for (const match of text.matchAll(RECORD_TEMPLATE)) {
        if (fields.has(match[1]!)) continue;
        problems.push(
          problem(
            'error',
            'actions',
            'suite.yaml',
            lineOf([...at, action.args ? 'args' : 'mcp']),
            `{{record.${match[1]}}} names no field of a collection, so it is always empty.`,
            fields.size > 1
              ? `Use a field declared under collections: (${[...fields].filter((field) => field !== 'id').join(', ')}), or pass the value as an input ({{inputs.<id>}}).`
              : 'Declare the field in a collection under collections:, or pass the value as an input ({{inputs.<id>}}).',
          ),
        );
      }
    }

    const path = action.run?.replaceAll('\\', '/');
    // A missing or misplaced file is loadSuite's problem, reported once.
    if (!path || actionPathProblem(folder, path)) continue;
    const line = lineOf([...at, 'run']);
    const ext = extname(path).toLowerCase();
    if (WINDOWS_ONLY.has(ext)) {
      problems.push(problem('warning', 'actions', 'suite.yaml', line, `${path} runs on Windows only.`, 'Write the action as a .mjs (Node) or .py script so it runs on macOS and Linux too.'));
    } else if (!RUNS.has(ext)) {
      problems.push(
        problem(
          'warning',
          'actions',
          'suite.yaml',
          line,
          `The app runs ${path} as a program itself: it knows only .mjs, .js, .ts, .py, .ps1, .sh, .cmd and .bat by their extension.`,
          'Use one of those extensions (.mjs runs on every system with no install), or make sure the file is a program every system can run.',
        ),
      );
    }
    if (JAVASCRIPT.has(ext)) {
      const syntax = await nodeCheck(join(folder, ...path.split('/')));
      if (syntax) {
        problems.push(
          problem('error', 'actions', path, syntax.line, `The script doesn't parse: ${syntax.message}`, `Fix the syntax there; "node --check ${path}" shows the same error.`),
        );
      }
    }
  }

  (manifest.requirements?.files ?? []).forEach((file, index) => {
    const path = file.replaceAll('\\', '/');
    if (existsSync(join(folder, ...path.split('/')))) return;
    problems.push(
      problem(
        'warning',
        'files',
        'suite.yaml',
        lineOf(['requirements', 'files', index]),
        `requirements.files names ${path}, which isn't in the suite folder: the app shows it as unmet in setup, and runs need it.`,
        `Add ${path} to the suite folder, or remove it from requirements.files.`,
      ),
    );
  });
  return problems;
}

/** Every string in an action's args, at any depth (an MCP action's args may nest). */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

/** `node --check`: null when the file parses, else the first error and its line. */
function nodeCheck(file: string): Promise<{ line: number | null; message: string } | null> {
  return new Promise((done) => {
    execFile(process.execPath, ['--check', file], { windowsHide: true, timeout: 30_000 }, (error, _stdout, stderr) => {
      if (!error) return done(null);
      const text = String(stderr);
      // Node prints `<file>:<line>`, the line, a caret, a blank line, then `SyntaxError: …`.
      const line = /:(\d+)\r?\n/.exec(text)?.[1];
      const message = /^\w*Error: .+$/m.exec(text)?.[0] ?? (text.trim().split(/\r?\n/).pop() || error.message);
      done({ line: line ? Number(line) : null, message });
    });
  });
}
