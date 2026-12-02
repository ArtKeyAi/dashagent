// The dashboard type check's files (M5b task 7, `docs/milestones/m5b/check.md`), written to `dist/check-types/`:
// - `node_modules/`: the declarations of `@halfdesk/dashboard`, `@halfdesk/ui` and `@halfdesk/types` (emitted from
//   their sources), plus the `.d.ts` closure of every third-party package they reach, with licence files.
//   `lucide-react` (2.5 MB of declarations) becomes a `LucideIcon` stub when only that type is used;
// - `tsconfig.check.json`: the check's options, with `paths` that let a dashboard import only `react`,
//   `react/jsx-runtime` and `@halfdesk/dashboard`. The orchestrator's check extends it;
// - `tsc/`: this platform's native TypeScript compiler (`tsc` or `tsc.exe`) and the `lib.*.d.ts` files it needs.
// Run after `build.mjs`, which empties `dist/`. Ends by type-checking the template with `skipLibCheck: false`, so an
// incomplete declaration set fails the build instead of turning types into `any`.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const packages = dirname(root);
const out = join(root, 'dist', 'check-types');
const modules = join(out, 'node_modules');
const work = join(root, 'dist', '.check-types-work');
const SDK = ['dashboard', 'ui', 'types'];
const slash = (path) => path.replaceAll('\\', '/');

rmSync(out, { recursive: true, force: true });
rmSync(work, { recursive: true, force: true });
mkdirSync(modules, { recursive: true });

// The compiler: the repo's TypeScript 7 launcher, then its platform package (as `typescript/lib/getExePath.js` does).
const fromRoot = createRequire(join(packages, '..', 'package.json'));
const typescript = fromRoot.resolve('typescript/package.json');
const platformPackage = `@typescript/typescript-${process.platform}-${process.arch}`;
const compiler = dirname(realpathSync(createRequire(typescript).resolve(`${platformPackage}/package.json`)));
const tscName = process.platform === 'win32' ? 'tsc.exe' : 'tsc';

function tsc(project) {
  const result = spawnSync(join(compiler, 'lib', tscName), ['-p', project, '--pretty', 'false'], { encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  return { code: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
}

// 1. The SDK's own declarations, each package with its own compiler options.
for (const name of SDK) {
  const config = join(work, `tsconfig.${name}.json`);
  mkdirSync(work, { recursive: true });
  writeFileSync(
    config,
    JSON.stringify({
      extends: slash(join(packages, name, 'tsconfig.json')),
      compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, outDir: slash(join(work, 'emit')), rootDir: slash(packages) },
      files: [slash(join(packages, name, 'src', 'index.ts'))],
      include: [],
    }),
  );
  const { code, output } = tsc(config);
  // 2 means errors with the files written; the repo's own type check reports those errors.
  if (code !== 0 && code !== 2) throw new Error(`Emitting @halfdesk/${name}'s declarations failed:\n${output}`);
}

let files = 0;
let bytes = 0;
const sizes = {};
function counted(file, name) {
  const size = statSync(file).size;
  files += 1;
  bytes += size;
  sizes[name] = (sizes[name] ?? 0) + size;
}

function walk(dir, visit) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, visit);
    else visit(path);
  }
}

const bareImports = new Map();
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"./][^'"]*)['"]/g;
const LUCIDE_NAMES = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]lucide-react['"]/g;
const lucideNames = new Set();
let lucideOther = false;

for (const name of SDK) {
  const from = join(work, 'emit', name);
  const to = join(modules, '@halfdesk', name);
  cpSync(from, to, { recursive: true });
  writeFileSync(join(to, 'package.json'), JSON.stringify({ name: `@halfdesk/${name}`, types: './src/index.d.ts' }));
  walk(to, (file) => {
    counted(file, `@halfdesk/${name}`);
    if (!file.endsWith('.d.ts')) return;
    const text = readFileSync(file, 'utf8');
    let lucideImports = 0;
    for (const match of text.matchAll(IMPORT)) {
      const specifier = match[1];
      const pkg = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
      if (!pkg.startsWith('@halfdesk/') && !bareImports.has(pkg)) bareImports.set(pkg, join(packages, name));
      if (specifier === 'lucide-react') lucideImports += 1;
      else if (pkg === 'lucide-react') lucideOther = true;
    }
    let named = 0;
    for (const match of text.matchAll(LUCIDE_NAMES)) {
      named += 1;
      for (const item of match[1].split(',')) if (item.trim()) lucideNames.add(item.trim().replace(/^type\s+/, ''));
    }
    // `import('lucide-react').X` or `export * from 'lucide-react'`: the stub can't stand in.
    if (lucideImports > named) lucideOther = true;
  });
}

// 2. Third-party declarations: every package the SDK's declarations import, and their dependencies and peers.
const isTypes = (file) => /\.d\.[mc]?ts$/.test(file) || file === 'package.json' || /^(licen[cs]e|notice)/i.test(file);
const seen = new Set();

function findPackage(name, fromDir) {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) return realpathSync(dirname(candidate));
    if (dirname(dir) === dir) return null;
  }
}

function copyTypes(from, to, name) {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) copyTypes(source, target, name);
    else if (isTypes(entry.name)) {
      mkdirSync(dirname(target), { recursive: true });
      cpSync(source, target);
      counted(source, name);
    }
  }
}

const stubLucide = !lucideOther && [...lucideNames].every((name) => name === 'LucideIcon' || name === 'LucideProps');

function add(name, fromDir) {
  if (seen.has(name)) return;
  if (name === 'lucide-react' && stubLucide) {
    seen.add(name);
    const to = join(modules, 'lucide-react');
    mkdirSync(to, { recursive: true });
    writeFileSync(join(to, 'package.json'), JSON.stringify({ name: 'lucide-react', types: './index.d.ts' }));
    writeFileSync(
      join(to, 'index.d.ts'),
      [
        '// A stub of lucide-react (ISC) for the dashboard type check: the SDK uses only its icon type.',
        "import type { ForwardRefExoticComponent, RefAttributes, SVGProps } from 'react';",
        'export interface LucideProps extends Partial<SVGProps<SVGSVGElement>> {',
        '  size?: string | number;',
        '  absoluteStrokeWidth?: boolean;',
        '}',
        "export type LucideIcon = ForwardRefExoticComponent<Omit<LucideProps, 'ref'> & RefAttributes<SVGSVGElement>>;",
        '',
      ].join('\n'),
    );
    return;
  }
  const dir = findPackage(name, fromDir) ?? (name.startsWith('@types/') ? null : findPackage(`@types/${name}`, fromDir));
  if (!dir) throw new Error(`Can't find ${name} (needed by the SDK's declarations) from ${fromDir}.`);
  seen.add(name);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  copyTypes(dir, join(modules, pkg.name), pkg.name);
  seen.add(pkg.name);
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies })) add(dep, dir);
  if (!name.startsWith('@types/') && !pkg.types && !pkg.typings && findPackage(`@types/${name}`, dir)) add(`@types/${name}`, dir);
}

add('react', join(packages, 'dashboard'));
for (const [name, fromDir] of bareImports) add(name, fromDir);

// 3. The check's options: the template's, without `verbatimModuleSyntax` (style only: esbuild drops type imports),
// with JavaScript files allowed and unchecked (the build takes .js and .jsx). Paths are relative to this file.
const base = JSON.parse(readFileSync(join(packages, '..', 'tsconfig.base.json'), 'utf8')).compilerOptions;
const own = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8')).compilerOptions;
const { verbatimModuleSyntax: _, ...options } = { ...base, ...own };
writeFileSync(
  join(out, 'tsconfig.check.json'),
  `${JSON.stringify(
    {
      compilerOptions: {
        ...options,
        noEmit: true,
        skipLibCheck: true,
        allowJs: true,
        checkJs: false,
        types: [],
        typeRoots: [],
        // The modules the dashboard build lets a dashboard import (`RUNTIME_MODULES` in @halfdesk/host's compile.ts).
        paths: {
          react: ['./node_modules/@types/react/index.d.ts'],
          'react/jsx-runtime': ['./node_modules/@types/react/jsx-runtime.d.ts'],
          ...(existsSync(join(modules, '@types', 'react-dom', 'client.d.ts')) ? { 'react-dom/client': ['./node_modules/@types/react-dom/client.d.ts'] } : {}),
          '@halfdesk/dashboard': ['./node_modules/@halfdesk/dashboard/src/index.d.ts'],
          // Its name before the rename to Halfdesk, which older dashboards import.
          '@dashagent/dashboard': ['./node_modules/@halfdesk/dashboard/src/index.d.ts'],
        },
      },
    },
    null,
    2,
  )}\n`,
);

// 4. The compiler and its lib files, with its licence and notice.
cpSync(join(compiler, 'lib'), join(out, 'tsc'), { recursive: true });
for (const file of ['LICENSE', 'NOTICE.txt']) if (existsSync(join(compiler, file))) cpSync(join(compiler, file), join(out, 'tsc', file));

// 5. The self-check: the template, checked as the orchestrator does but with the declarations checked too.
const probe = join(work, 'probe');
cpSync(join(root, 'template'), join(probe, 'suite', 'dashboard'), {
  recursive: true,
  filter: (source) => statSync(source).isDirectory() || /\.tsx?$/.test(source),
});
writeFileSync(
  join(probe, 'tsconfig.json'),
  JSON.stringify({
    extends: slash(relative(probe, join(out, 'tsconfig.check.json'))),
    compilerOptions: { skipLibCheck: false },
    include: ['suite/dashboard/**/*'],
  }),
);
const check = tsc(join(probe, 'tsconfig.json'));
if (check.code !== 0) throw new Error(`The declaration set doesn't type-check the template:\n${check.output}`);
rmSync(work, { recursive: true, force: true });

let tscBytes = 0;
walk(join(out, 'tsc'), (file) => (tscBytes += statSync(file).size));
const mb = (value) => `${(value / 1048576).toFixed(1)} MB`;
const biggest = Object.entries(sizes)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 5)
  .map(([name, size]) => `${name} ${mb(size)}`);
console.log(
  `check-types: ${files} declaration files (${mb(bytes)}, ${seen.size} packages${stubLucide ? ', lucide-react stubbed' : ''}; ${biggest.join(', ')}), plus ${tscName} and its libs (${mb(tscBytes)}).`,
);
