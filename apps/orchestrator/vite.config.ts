import { copyFileSync, mkdirSync } from 'node:fs';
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

// One self-contained ESM file (plus the keychain's native file), so the installed app needs no node_modules.
export default defineConfig({
  plugins: [copyKeyringBinding()],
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
});
