/// <reference types="vite/client" />

/**
 * What edit jobs hand the agent, as text bundled at build time (`@dashagent/dashboard/assets`): the authoring guide
 * and the dashboard template. Vite raw imports, so the orchestrator's bundle and vitest both read them; nothing reads
 * the package folder at run time.
 */

import guide from '../AUTHORING.md?raw';

const files = import.meta.glob<string>('../template/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });

/** `AUTHORING.md`: the guide the agent reads before it writes or changes a dashboard. */
export const authoring: string = guide;

/** The template, by path under the pipeline's `dashboard/` folder (`App.tsx`, `pages/Overview.tsx`…). */
export const templateFiles: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, text]) => [path.replace(/^\.\.\/template\//, ''), text]),
);
