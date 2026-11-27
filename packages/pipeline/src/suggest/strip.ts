/**
 * Accept's strip (M6b): the drafting agent wraps each new or changed block in `<Suggested …>` and `</Suggested>`, each
 * on a line of its own. Accept removes those lines, and the `Suggested` import once nothing else uses it. A wrapper
 * that isn't on a line of its own stays: it renders its children plainly outside a draft.
 */

const OPEN = /^[ \t]*<Suggested(?:\s[^<>]*)?>[ \t]*\r?$/;
const CLOSE = /^[ \t]*<\/Suggested>[ \t]*\r?$/;
const IMPORT = /import\s*\{([^}]*)\}\s*from\s*(['"])@dashagent\/dashboard\2\s*;?[ \t]*(\r?\n)?/g;

/** True for a file the strip reads: dashboard code. */
export const strippable = (path: string) => /\.(tsx|jsx|ts|js)$/i.test(path);

/** The text without its `Suggested` wrapper lines, and how many it removed. */
export function stripSuggested(text: string): { text: string; removed: number } {
  const lines = text.split('\n');
  const kept = lines.filter((line) => !OPEN.test(line) && !CLOSE.test(line));
  const removed = lines.length - kept.length;
  if (removed === 0) return { text, removed };
  let stripped = kept.join('\n');
  // The import goes once nothing else names Suggested (the import itself names it once).
  const uses = stripped.match(/\bSuggested\b/g)?.length ?? 0;
  const imported = [...stripped.matchAll(IMPORT)].filter((match) => /\bSuggested\b/.test(match[1]!)).length;
  if (uses <= imported) {
    stripped = stripped.replace(IMPORT, (whole, names: string) => {
      if (!/\bSuggested\b/.test(names)) return whole;
      const rest = names
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name && name !== 'Suggested');
      if (rest.length === 0) return '';
      return whole.replace(`{${names}}`, names.includes('\n') ? `{\n  ${rest.join(',\n  ')},\n}` : `{ ${rest.join(', ')} }`);
    });
  }
  return { text: stripped, removed };
}
