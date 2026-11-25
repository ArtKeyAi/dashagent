import { defineConfig } from 'vite';

// One self-contained ESM file, so the installed app needs no node_modules for it.
export default defineConfig({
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
