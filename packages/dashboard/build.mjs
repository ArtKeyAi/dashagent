// Builds what every dashboard frame loads, once, at our build time (M5 frame spike §5–6):
// - dist/runtime.js: React, the JSX runtime, react-dom/client and this package, as one minified IIFE that sets
//   `window.__dashagent` (src/runtime.tsx);
// - dist/kit.css: Tailwind with the app's tokens, the kit's and the template's classes and the fixed utility set;
// - dist/classes.json: every class kit.css defines, for the dashboard build's "unknown class" warning.
// A plain Node script: no shell, so it runs the same on Windows.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import postcss from 'postcss';
import { build } from 'vite';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const require = createRequire(import.meta.url);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// ---- runtime.js --------------------------------------------------------------------------------
await build({
  root,
  configFile: false,
  logLevel: 'warn',
  plugins: [react()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: dist,
    emptyOutDir: false,
    target: 'es2022',
    minify: true,
    lib: { entry: join(root, 'src/runtime.tsx'), formats: ['iife'], name: '__dashagentRuntime', fileName: () => 'runtime.js' },
  },
});

// ---- kit.css -----------------------------------------------------------------------------------
const cliPackage = require.resolve('@tailwindcss/cli/package.json');
const cliBin = JSON.parse(readFileSync(cliPackage, 'utf8')).bin;
const cli = join(dirname(cliPackage), typeof cliBin === 'string' ? cliBin : Object.values(cliBin)[0]);

await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [cli, '--input', join(root, 'src/kit.css'), '--output', join(dist, 'kit.css'), '--minify'], {
    cwd: root,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  child.on('error', reject);
  child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`The Tailwind CLI exited with ${code}`))));
});

// ---- classes.json ------------------------------------------------------------------------------
const css = readFileSync(join(dist, 'kit.css'), 'utf8');
const classes = new Set();
postcss.parse(css).walkRules((rule) => {
  for (const match of rule.selector.matchAll(/\.((?:\\.|[A-Za-z0-9_-])+)/g)) classes.add(match[1].replace(/\\(.)/g, '$1'));
});
writeFileSync(join(dist, 'classes.json'), JSON.stringify([...classes].sort()));

const size = (file) => `${Math.round(readFileSync(join(dist, file)).length / 1024)} KB`;
console.log(`dashboard runtime: runtime.js ${size('runtime.js')}, kit.css ${size('kit.css')}, classes.json ${classes.size} classes`);
