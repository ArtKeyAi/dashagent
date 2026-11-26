// Dev-only harness for the dashboard SDK, kit and template: a fake host page with the real frame handshake.
// Run from the repo root:
//   apps\desktop\node_modules\.bin\vite --config packages/dashboard/harness/vite.config.mjs
// The build tools live in apps/desktop (this package has no build dependencies), so they're loaded from there.
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const desktop = createRequire(resolve(root, 'apps/desktop/package.json'));
const load = async (name) => (await import(pathToFileURL(desktop.resolve(name)).href)).default;

const react = await load('@vitejs/plugin-react');
const tailwind = await load('@tailwindcss/vite');

export default {
  root: here,
  plugins: [react(), tailwind()],
  resolve: {
    // The SEO example's dashboard (`?app=seo`) lives outside this package: its react is this package's.
    dedupe: ['react', 'react-dom'],
    alias: {
      '@dashagent/dashboard': resolve(here, '../src/index.ts'),
      tailwindcss: dirname(desktop.resolve('tailwindcss/package.json')),
    },
  },
  // The frame is sandboxed (an opaque origin, like the app's), so its module scripts load cross-origin.
  server: { port: 5199, strictPort: true, cors: true, fs: { allow: [root] } },
  build: {
    rollupOptions: { input: { host: resolve(here, 'index.html'), frame: resolve(here, 'frame.html') } },
  },
};
