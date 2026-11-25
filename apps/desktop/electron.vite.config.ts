import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

// Everything is bundled (all packages are devDependencies), so the installed app carries no node_modules.
export default defineConfig({
  main: {},
  preload: {
    // Sandboxed preloads can't require packages, so bundle everything into one CommonJS file.
    build: { externalizeDeps: false },
  },
  renderer: {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': resolve('src/renderer/src') } },
  },
});
