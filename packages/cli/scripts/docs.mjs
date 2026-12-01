// Writes the generated docs kept in git (packages/suite/suite.schema.json and REFERENCE.md, docs/cli.md and
// docs/dev-log.md here) from their sources, with src/docs/generate.ts bundled and run as build.mjs runs write.ts.
// A test fails when a committed copy differs from what this writes. A plain Node script: no shell.
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
// Inside the package, so the bundle's external imports (esbuild, typescript) resolve from its node_modules.
const out = join(root, 'node_modules', '.cache', 'dashagent-docs.mjs');
mkdirSync(dirname(out), { recursive: true });
await build({
  entryPoints: [join(root, 'src', 'docs', 'generate.ts')],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['esbuild', 'typescript'],
  banner: { js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);" },
  logLevel: 'warning',
});
try {
  const written = (await import(pathToFileURL(out).href)).writeGeneratedDocs(join(root, '..'));
  console.log(`Wrote ${written.map((path) => `packages/${path}`).join(', ')}.`);
} finally {
  rmSync(out, { force: true });
}
