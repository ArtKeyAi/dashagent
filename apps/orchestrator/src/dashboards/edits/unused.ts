import { extname } from 'node:path';
import * as esbuild from 'esbuild';
import { readSources } from '../build';
import { CODE_FILE, DASHBOARD_ENTRY } from '../build-check';
import { resolveImport } from '../compile';

/**
 * M6d: after a Create builds, the dashboard files the build never reached are deleted, so a Create leaves no unused
 * template pages behind. What the build reached comes from esbuild's metafile, over the same import policy as the
 * dashboard compiler (`compile.ts`); the runtime's modules are left out.
 */

const LOADERS: Record<string, esbuild.Loader> = { '.tsx': 'tsx', '.ts': 'ts', '.jsx': 'jsx', '.js': 'js', '.mjs': 'js', '.json': 'json' };

/** The part of a metafile this reads: its inputs, keyed `<namespace>:<path>` for files in a plugin's namespace. */
export interface Metafile {
  inputs: Record<string, unknown>;
}

/** Relative module specifiers in a source: `from './x'`, `import './x'`, `import('./x')`, type-only imports included. */
const SPECIFIER = /(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;

/**
 * The code files under `dashboard/` that the metafile shows the build never read. esbuild drops type-only imports, so
 * a file a used file imports by name (`import type { Row } from './types'`) counts as used too. Type declarations
 * (`.d.ts`) are kept: a build never reads them, but the type check does. Paths are relative to the suite folder.
 */
export function unusedFiles(metafile: Metafile, files: ReadonlyArray<{ path: string; text: string }>): string[] {
  const texts = new Map(files.map((file) => [file.path, file.text]));
  const used = new Set(Object.keys(metafile.inputs).map((input) => input.replace(/^[a-z-]+:/i, '')));
  const queue = [...used];
  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    for (const match of (texts.get(path) ?? '').matchAll(SPECIFIER)) {
      const resolved = resolveImport(texts, match[1]!, path);
      if ('file' in resolved && !used.has(resolved.file)) {
        used.add(resolved.file);
        queue.push(resolved.file);
      }
    }
  }
  return files
    .map((file) => file.path)
    .filter((path) => path.startsWith('dashboard/') && CODE_FILE.test(path) && !/\.d\.[cm]?ts$/i.test(path) && !used.has(path));
}

/** The dashboard's sources (code, CSS and JSON) as the build reads them, or null when there's no `dashboard/`. */
export const dashboardSources = (folder: string) => readSources(folder, 'metafile')?.files ?? null;

/** The staged dashboard's metafile, or null when it doesn't build (then nothing is deleted). */
export async function dashboardMetafile(folder: string): Promise<Metafile | null> {
  const sources = readSources(folder, 'metafile');
  if (!sources || sources.problems.length > 0) return null;
  const files = new Map(sources.files.map((file) => [file.path, file.text]));
  if (!files.has(DASHBOARD_ENTRY)) return null;
  const plugin: esbuild.Plugin = {
    name: 'dashagent-metafile',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point') return { path: DASHBOARD_ENTRY, namespace: 'dash' };
        const resolved = resolveImport(files, args.path, args.importer);
        if ('runtime' in resolved) return { path: resolved.runtime, external: true };
        if ('file' in resolved) return { path: resolved.file, namespace: 'dash' };
        return { errors: [{ text: resolved.error }] };
      });
      build.onLoad({ filter: /.*/, namespace: 'dash' }, (args) => ({ contents: files.get(args.path) ?? '', loader: LOADERS[extname(args.path).toLowerCase()] ?? 'js' }));
    },
  };
  try {
    const result = await esbuild.build({
      entryPoints: [DASHBOARD_ENTRY],
      bundle: true,
      write: false,
      metafile: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      jsx: 'automatic',
      logLevel: 'silent',
      absWorkingDir: folder,
      plugins: [plugin],
    });
    return result.metafile ?? null;
  } catch {
    return null;
  }
}
