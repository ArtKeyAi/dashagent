// Builds the CLI into dist/, self-contained apart from its two runtime dependencies (esbuild, typescript). The layout
// is described in src/assets.ts:
// - dist/cli.mjs: the CLI with our packages and their pure-JS dependencies bundled in;
// - dist/dev-page.js: the page `halfdesk dev` serves around the frame (when its source exists);
// - dist/runtime/: the app's frame runtime, kit.css and classes.json (from packages/dashboard/dist);
// - dist/sdk/: the SDK's declarations and tsconfig.check.json (packages/dashboard/dist/check-types, without its
//   compiler: the CLI uses the typescript dependency's native one);
// - dist/docs/, suite.schema.json, template/, skill/, examples/, llms.txt and llms-full.txt.
// A plain Node script: no shell, so it runs the same on Windows.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(root, 'dist');
const dashboard = join(root, '..', 'dashboard', 'dist');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

for (const file of ['runtime.js', 'kit.css', 'classes.json', 'check-types/tsconfig.check.json']) {
  if (!existsSync(join(dashboard, file))) throw new Error(`packages/dashboard/dist/${file} is missing: build @halfdesk/dashboard first (pnpm build).`);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'runtime'), { recursive: true });

await build({
  entryPoints: [join(root, 'src', 'cli.ts')],
  outfile: join(dist, 'cli.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['esbuild', 'typescript'],
  define: { __CLI_VERSION__: JSON.stringify(version) },
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);" },
  legalComments: 'linked',
  logLevel: 'warning',
});

const page = join(root, 'src', 'dev', 'page', 'index.ts');
if (existsSync(page)) {
  await build({ entryPoints: [page], outfile: join(dist, 'dev-page.js'), bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: true, logLevel: 'warning' });
}

for (const file of ['runtime.js', 'kit.css', 'classes.json']) cpSync(join(dashboard, file), join(dist, 'runtime', file));
const compiler = join(dashboard, 'check-types', 'tsc');
cpSync(join(dashboard, 'check-types'), join(dist, 'sdk'), { recursive: true, filter: (source) => source !== compiler && !source.startsWith(compiler + sep) });

// ---- What the CLI serves and copies: docs, schema, template, skill, examples ----------------------------------
const packages = join(root, '..');
// Never what a local run leaves beside a suite: `validate` and `dev` write absolute paths into the developer kit's folder.
const LOCAL_ONLY = new Set(['.halfdesk-dev', '.dashagent-dev', 'node_modules']);
const shipped = (source) => !source.split(/[\\/]/).some((part) => LOCAL_ONLY.has(part));
const copyIf = (from, to) => existsSync(from) && cpSync(from, to, { recursive: true, filter: shipped });
mkdirSync(join(dist, 'docs'), { recursive: true });
copyIf(join(root, 'docs'), join(dist, 'docs'));
copyIf(join(packages, 'suite', 'REFERENCE.md'), join(dist, 'docs', 'reference.md'));
copyIf(join(packages, 'dashboard', 'AUTHORING.md'), join(dist, 'docs', 'authoring.md'));
copyIf(join(packages, 'suite', 'suite.schema.json'), join(dist, 'suite.schema.json'));
copyIf(join(root, 'template'), join(dist, 'template'));
copyIf(join(root, 'skill'), join(dist, 'skill'));
copyIf(join(packages, 'suite', 'examples'), join(dist, 'examples'));

// The generated docs (examples.md, llms.txt, llms-full.txt): src/docs/write.ts's `writeDocs(dist)`, bundled and run.
const writer = join(root, 'src', 'docs', 'write.ts');
if (existsSync(writer)) {
  const out = join(dist, '.write-docs.mjs');
  // The same `require` as cli.mjs's banner: bundled CommonJS (yaml) requires Node's built-ins.
  const banner = { js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);" };
  await build({ entryPoints: [writer], outfile: out, bundle: true, platform: 'node', format: 'esm', target: 'node22', external: ['esbuild', 'typescript'], banner, logLevel: 'warning' });
  await (await import(pathToFileURL(out).href)).writeDocs(dist);
  rmSync(out);
}

console.log(`halfdesk ${version}: dist/cli.mjs, runtime/, sdk/, docs/${existsSync(page) ? ', dev-page.js' : ''}`);
