import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import type { BuildProblem } from '@halfdesk/types';
import type { BuildResult, Compiler } from './build';
import { DASHBOARD_ENTRY, type SourceFile } from './build-check';

/**
 * The dashboard compiler (M5 spike, `m5/frame.md` §4): native esbuild, with an import policy we resolve ourselves.
 * Every file comes from the sources the build already read (namespace `dash`), so esbuild never reads the disk or a
 * `node_modules`. The runtime's modules become the frame's globals; anything else is refused with file and line.
 * In the packaged app, main sets `ESBUILD_BINARY_PATH` to the binary next to the bundle; in dev and tests esbuild
 * finds its own.
 */

export const RUNTIME_MODULES = ['react', 'react/jsx-runtime', 'react-dom/client', '@halfdesk/dashboard'];
/** A dashboard written before the rename to Halfdesk imports the kit by its old name. */
const LEGACY_MODULES: Record<string, string> = { '@dashagent/dashboard': '@halfdesk/dashboard' };
const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'];
const LOADERS: Record<string, esbuild.Loader> = { '.tsx': 'tsx', '.ts': 'ts', '.jsx': 'jsx', '.js': 'js', '.mjs': 'js', '.json': 'json' };

const runtimeShim = (name: string) => `module.exports = window.__halfdesk.modules[${JSON.stringify(name)}];`;
const ENTRY = `import App from ${JSON.stringify(DASHBOARD_ENTRY)};\nwindow.__halfdesk.mount(App);\n`;

type Resolved = { runtime: string } | { file: string } | { error: string };

/** Where an import leads: a runtime module, a file under `dashboard/` (from `files`), or a refusal. */
export function resolveImport(files: ReadonlyMap<string, string>, source: string, importer: string): Resolved {
  if (RUNTIME_MODULES.includes(source)) return { runtime: source };
  if (LEGACY_MODULES[source]) return { runtime: LEGACY_MODULES[source] };
  if (!source.startsWith('./') && !source.startsWith('../')) {
    return { error: `"${source}" can't be imported. A dashboard imports only ${RUNTIME_MODULES.join(', ')} and its own files under dashboard/.` };
  }
  const base = posix.normalize(posix.join(posix.dirname(importer), source));
  if (!base.startsWith('dashboard/')) return { error: `"${source}" is outside dashboard/. Only files under dashboard/ can be imported.` };
  const candidates = [base, ...EXTENSIONS.map((ext) => base + ext), ...EXTENSIONS.map((ext) => `${base}/index${ext}`)];
  const file = candidates.find((candidate) => files.has(candidate) && LOADERS[extname(candidate).toLowerCase()]);
  if (file) return { file };
  if (files.has(base)) return { error: `"${source}" can't be imported: only .tsx, .ts, .jsx, .js and .json files can.` };
  return { error: `Can't find "${source}".` };
}

function plugin(files: ReadonlyMap<string, string>): esbuild.Plugin {
  return {
    name: 'halfdesk',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point') return { path: 'entry', namespace: 'entry' };
        if (args.namespace === 'entry') return { path: args.path, namespace: 'dash' };
        const resolved = resolveImport(files, args.path, args.importer);
        if ('runtime' in resolved) return { path: resolved.runtime, namespace: 'runtime' };
        if ('file' in resolved) return { path: resolved.file, namespace: 'dash' };
        return { errors: [{ text: resolved.error }] };
      });
      build.onLoad({ filter: /.*/, namespace: 'entry' }, () => ({ contents: ENTRY, loader: 'js' }));
      build.onLoad({ filter: /.*/, namespace: 'runtime' }, (args) => ({ contents: runtimeShim(args.path), loader: 'js' }));
      build.onLoad({ filter: /.*/, namespace: 'dash' }, (args) => ({
        contents: files.get(args.path) ?? '',
        loader: LOADERS[extname(args.path).toLowerCase()] ?? 'js',
      }));
    },
  };
}

const toProblem = (message: esbuild.Message): BuildProblem => ({
  // Locations in our namespace read `dash:dashboard/App.tsx`.
  file: message.location?.file.replace(/^[a-z]+:/, '') || DASHBOARD_ENTRY,
  line: message.location?.line ?? null,
  message: message.text,
});

export const esbuildCompiler: Compiler = {
  id: `esbuild-${esbuild.version}`,
  async compile({ folder, files }: { folder: string; files: SourceFile[] }): Promise<BuildResult> {
    const sources = new Map(files.map((file) => [file.path, file.text]));
    try {
      const result = await esbuild.build({
        entryPoints: ['entry'],
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        target: 'es2022',
        jsx: 'automatic',
        charset: 'utf8',
        legalComments: 'none',
        logLevel: 'silent',
        sourcemap: false,
        absWorkingDir: folder,
        plugins: [plugin(sources)],
      });
      return { ok: true, script: result.outputFiles[0]?.text ?? '', problems: [], warnings: result.warnings.map(toProblem) };
    } catch (error) {
      const failure = error as Partial<esbuild.BuildFailure>;
      const errors = failure.errors?.length ? failure.errors.map(toProblem) : [{ file: DASHBOARD_ENTRY, line: null, message: (error as Error).message }];
      return { ok: false, script: null, problems: errors, warnings: (failure.warnings ?? []).map(toProblem) };
    }
  },
};

/** Ends esbuild's service process, on shutdown. A later build starts a new one. */
export function stopCompiler(): void {
  void Promise.resolve(esbuild.stop()).catch(() => {});
}

/**
 * The kit's utility classes (`classes.json`, built from its CSS and copied next to the orchestrator's bundle), for the
 * class warning. Null (no warnings) where it isn't there: tests, and dev before a build.
 */
export function shippedClasses(): ReadonlySet<string> | null {
  try {
    const file = join(dirname(fileURLToPath(import.meta.url)), 'classes.json');
    if (!existsSync(file)) return null;
    const list = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return Array.isArray(list) ? new Set(list.filter((name): name is string => typeof name === 'string')) : null;
  } catch {
    return null;
  }
}
