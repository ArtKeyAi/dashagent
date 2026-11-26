import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { keyringBindingName } from './src/keychain';

/**
 * The keychain is a native module, which can't be bundled. Copy this platform's prebuilt
 * file next to the bundle, where `src/keychain.ts` loads it.
 */
function copyKeyringBinding(): Plugin {
  return {
    name: 'copy-keyring-binding',
    apply: 'build',
    closeBundle() {
      const file = keyringBindingName();
      const platformPackage = `@napi-rs/keyring-${file.replace(/^keyring\.|\.node$/g, '')}`;
      const fromKeyring = createRequire(createRequire(import.meta.url).resolve('@napi-rs/keyring'));
      const source = join(dirname(fromKeyring.resolve(`${platformPackage}/package.json`)), file);
      mkdirSync('dist', { recursive: true });
      copyFileSync(source, join('dist', file));
    },
  };
}

/**
 * esbuild compiles pipeline dashboards (M5). Its JS API is bundled; its binary can't be, so this platform's binary is
 * copied next to the bundle. Main points `ESBUILD_BINARY_PATH` at it when it forks the orchestrator. The JS API and
 * the binary must come from the same esbuild version (it checks).
 */
export const ESBUILD_BINARY = process.platform === 'win32' ? 'esbuild.exe' : 'esbuild';

function copyEsbuildBinary(): Plugin {
  return {
    name: 'copy-esbuild-binary',
    apply: 'build',
    closeBundle() {
      const fromEsbuild = createRequire(createRequire(import.meta.url).resolve('esbuild'));
      const platformPackage = `@esbuild/${process.platform}-${process.arch}`;
      const root = dirname(fromEsbuild.resolve(`${platformPackage}/package.json`));
      const source = join(root, process.platform === 'win32' ? 'esbuild.exe' : join('bin', 'esbuild'));
      mkdirSync('dist', { recursive: true });
      copyFileSync(source, join('dist', ESBUILD_BINARY));
      // The kit's class list, for the build's "unknown class" warnings. Built by packages/dashboard (turbo builds it first).
      const classes = join('..', '..', 'packages', 'dashboard', 'dist', 'classes.json');
      if (existsSync(classes)) copyFileSync(classes, join('dist', 'classes.json'));
    },
  };
}

// One self-contained ESM file (plus the keychain's and esbuild's native files), so the installed app needs no node_modules.
export default defineConfig({
  plugins: [copyKeyringBinding(), copyEsbuildBinary()],
  build: {
    ssr: 'src/index.ts',
    outDir: 'dist',
    emptyOutDir: true,
    target: 'node24',
    minify: false,
    sourcemap: true,
    rolldownOptions: {
      output: { format: 'es', entryFileNames: 'index.mjs' },
    },
  },
  ssr: { noExternal: true, target: 'node' },
  // Many tests drive real git checkpoints, which take seconds on a busy Windows machine; 5 s timed out under load.
  test: { testTimeout: 30_000 },
});
