import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CODE_FILE } from '@dashagent/host';
import type { Suite } from '@dashagent/suite';
import type { SafetyChange } from '@dashagent/types';
import { templateFiles } from '@dashagent/dashboard/assets';

/**
 * Create tailors (M5b, from M5's tier test): on the default tier, Create mostly kept the template. Its first submit is
 * answered once with a nudge when something the guide asks for is missing; the next submit is accepted as it is, so
 * the template still works.
 * M6c: the template's Home (`home`, `pages/Home.tsx`) is one of the template's pages, so keeping it isn't tailoring.
 * M6d: the nudge also names the skills with no home on the dashboard, a missing `RunPanel`, and safety changes.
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

/** Every code file of the staged dashboard, as one text. */
function dashboardText(stage: string): string {
  const root = join(stage, 'dashboard');
  return codeFiles(root)
    .map((path) => {
      try {
        return readFileSync(join(root, path), 'utf8');
      } catch {
        return '';
      }
    })
    .join('\n');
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

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A name as a whole word: `deal-review` matches in "Use the deal-review skill", not in "deal-reviewer". */
const names = (text: string, name: string) => new RegExp(`(?<![\\w-])${escape(name)}(?![\\w-])`).test(text);

/** The skills a text names, such as a workflow's instructions ("Use the account-research skill for …"). */
export const skillsNamed = (text: string, skills: readonly string[]) => skills.filter((skill) => names(text, skill));

/**
 * The skills the dashboard gives no home: it names none of them, and starts no workflow whose instructions or
 * description name them (the default workflow, the whole SOP, doesn't count). Pure.
 */
export function homelessSkills(suite: Pick<Suite, 'declares' | 'workflows'>, code: string): string[] {
  const started = (id: string) => [`'${id}'`, `"${id}"`, `\`${id}\``].some((quoted) => code.includes(quoted));
  return suite.declares.skills
    .map((skill) => skill.name)
    .filter(
      (skill) =>
        !names(code, skill) &&
        !suite.workflows.some((workflow) => workflow.id !== 'default' && started(workflow.id) && names(`${workflow.instructions ?? ''}\n${workflow.description ?? ''}`, skill)),
    );
}

export interface NudgeFacts {
  /** The proposed parameters (Create's `edit_submit`). */
  parameters: Record<string, unknown> | undefined;
  canHaveParameters: boolean;
  /** The staged suite, when it loads. */
  suite: Pick<Suite, 'declares' | 'workflows'> | null;
  /** What the edit changes in the safety settings so far. */
  safety: SafetyChange[];
}

const PAGE = 'add at least one page for this suite\'s own work: its collections, documents, workflows or skills (AUTHORING.md, "Tailoring")';

/** The one nudge for Create's first submit, or null when nothing the guide asks for is missing. */
export function tailoringNudge(stage: string, { parameters, canHaveParameters, suite, safety }: NudgeFacts): string | null {
  const code = dashboardText(stage);
  const homeless = suite ? homelessSkills(suite, code) : [];
  const asks = [
    isTailored(stage) ? null : PAGE,
    canHaveParameters && Object.keys(parameters ?? {}).length === 0 ? "propose this suite's parameters (AUTHORING.md)" : null,
    homeless.length > 0
      ? `give these skills a home, a page section or a workflow or action button where their work is (AUTHORING.md, "Skills"), unless only other skills use them: ${homeless.join(', ')}`
      : null,
    /<RunPanel\b/.test(code) ? null : 'render `<RunPanel />` once in App.tsx, beside `<Pages>` (AUTHORING.md, "Runs in progress")',
    safety.length > 0
      ? `undo these safety changes unless the field can't work without them, since each waits for the user's confirmation: ${safety.map((change) => change.what).join('; ')}`
      : null,
  ].filter((ask): ask is string => ask !== null);
  if (asks.length === 0) return null;
  return `Before this is accepted: ${asks.join('; ')}. Then submit again.`;
}
