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
    build: { minify: true },
    plugins: [
      react(),
      tailwindcss(),
      // Development only: the demo dashboard (src/dashboards/demo-frame.htm) is served by Vite, so the dev page may
      // frame its own origin. The built app keeps `frame-src dashboard:` alone.
      {
        name: 'dev-demo-frame',
        apply: 'serve',
        transformIndexHtml: (html: string) => html.replace('frame-src dashboard:', "frame-src dashboard: 'self'"),
      },
    ],
    resolve: { alias: { '@': resolve('src/renderer/src') } },
  },
});
