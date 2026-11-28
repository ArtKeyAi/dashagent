import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { templateFiles } from '@dashagent/dashboard/assets';
import { CODE_FILE } from '../build-check';

/**
 * Create tailors (M5b, from M5's tier test): on the default tier, Create mostly kept the template. Its first submit is
 * answered once with a nudge when the dashboard has no page of its own or no parameters were proposed; the next submit
 * is accepted as it is, so the template still works.
 * M6b: the template lays its pages out at run time (a page per collection, Documents, Settings; or the pipeline's own
 * work), so its `App.tsx` lists only those fixed ids. A Create's own page has an id or a file the template doesn't.
 * M6c: the template's Home (`home`, `pages/Home.tsx`) is one of them, so keeping it isn't tailoring; the field's own
 * home (AUTHORING.md, "The home") comes with the field's pages.
 */

const TEMPLATE_APP = templateFiles['App.tsx'] ?? '';
const PAGE_ID = /\bid:\s*['"`]([^'"`]+)['"`]/g;
const pageIds = (text: string) => [...text.matchAll(PAGE_ID)].map((match) => match[1]!);

function codeFiles(dir: string, prefix = ''): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory()) return codeFiles(join(dir, entry.name), `${path}/`);
    return entry.isFile() && CODE_FILE.test(entry.name) ? [path] : [];
  });
}

/**
 * True when the staged dashboard has a page beyond the template's: `App.tsx` changed, and it lists a page id the
 * template doesn't or there is a code file the template doesn't have. A new file that `App.tsx` doesn't use never
 * renders, so it doesn't count alone.
 */
export function isTailored(stage: string): boolean {
  let app: string;
  try {
    app = readFileSync(join(stage, 'dashboard', 'App.tsx'), 'utf8');
  } catch {
    return false;
  }
  if (app === TEMPLATE_APP) return false;
  const templateIds = new Set(pageIds(TEMPLATE_APP));
  if (pageIds(app).some((id) => !templateIds.has(id))) return true;
  return codeFiles(join(stage, 'dashboard')).some((path) => !Object.hasOwn(templateFiles, path));
}

const PAGE_NUDGE = "Add at least one page for this pipeline's own workflows, collections or outputs (see AUTHORING.md, Tailoring)";

/** The one nudge for Create's first submit, or null when it already tailors and proposes parameters. */
export function tailoringNudge(stage: string, parameters: Record<string, unknown> | undefined, canHaveParameters: boolean): string | null {
  const page = !isTailored(stage);
  const params = canHaveParameters && Object.keys(parameters ?? {}).length === 0;
  if (page && params) return `${PAGE_NUDGE}, and propose its parameters; then submit again.`;
  if (page) return `${PAGE_NUDGE}; then submit again.`;
  if (params) return "Propose this pipeline's parameters (see AUTHORING.md); then submit again.";
  return null;
}
