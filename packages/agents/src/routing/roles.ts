import type { Role } from '@dashagent/types';
import type { Strength } from './strength';

/** The strength each kind of work aims for (M6b): writing gets the strongest model, extraction and summaries the fastest. */
export const ROLE_TARGET: Readonly<Record<Role, Strength>> = { code: 2, writing: 3, extraction: 1, summary: 1, general: 2 };

/** A role in the words run details use ("your pick for UI code"). */
export const ROLE_WORDS: Readonly<Record<Role, string>> = {
  code: 'UI code',
  writing: 'writing',
  extraction: 'extraction',
  summary: 'summaries',
  general: 'general work',
};

/** Keyword stems per role, matched at word starts. Listed in the order that breaks ties. */
const KEYWORDS: Array<[Exclude<Role, 'general'>, RegExp]> = [
  ['code', /\b(ui|uis|react|frontend|front end|dashboards?|components?|tsx)\b/g],
  [
    'writing',
    /\b(writ(e|es|er|ers|ing|ten)|drafts?|draft(ing|ed|er)|edit(s|or|ors|ing|ed)?|review(s|er|ers|ing|ed)?|analy[sz](e|es|ed|ing|is|t)|assess(es|ed|ing|ment|ments)?|brief(s|ing)?|judg(e|es|ed|ing|ment)|redlin(e|es|ed|ing)|pitch(es|ing)?)\b/g,
  ],
  [
    'extraction',
    /\b(extract(s|ed|ing|ion|or)?|classif(y|ies|ied|ying|ier|ication)|tag(s|ged|ging|ger)?|pars(e|es|ed|ing|er)|scor(e|es|ed|ing|er)|categori[sz](e|es|ed|ing|ation)|find\b[^.]*\bin (a|the) list)\b/g,
  ],
  ['summary', /\b(summar(y|ies|ise|ises|ised|ising|ize|izes|ized|izing|izer)|digests?|recaps?|tl ?dr)\b/g],
];

/** Lowercase words: `seoWriter` and `seo-writer` both read "seo writer"; "tl;dr" reads "tl dr". */
function words(text: string): string {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[-_/;]+/g, ' ');
}

function matchRole(text: string): Role | null {
  let best: Role | null = null;
  let most = 0;
  for (const [role, pattern] of KEYWORDS) {
    const hits = text.match(pattern)?.length ?? 0;
    if (hits > most) [best, most] = [role, hits];
  }
  return best;
}

/**
 * The role of work that declares none, from keywords: the name first, then the description, then the instruction.
 * Within one text the role with the most hits wins; ties go to code, then writing, extraction and summary. No hit is
 * `general`. A declared `role:` always wins; the caller passes those through and asks this only for the rest.
 */
export function inferRole(work: { name?: string | null; description?: string | null; instruction?: string | null }): Role {
  for (const text of [work.name, work.description, work.instruction]) {
    const role = text ? matchRole(words(text)) : null;
    if (role) return role;
  }
  return 'general';
}
