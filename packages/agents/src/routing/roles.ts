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

/**
 * Keyword stems per role, matched at word starts. Listed in the order that breaks ties. Each carries the words a reason
 * uses. Setup and bookkeeping (making folders and slugs, writing data files, updating a row) is quick extraction work:
 * no judgment, so the fastest model (M6b, after a `setup` step that "writes request.json" was read as writing).
 */
const KEYWORDS: Array<{ role: Exclude<Role, 'general'>; label: string; pattern: RegExp }> = [
  { role: 'code', label: 'UI code', pattern: /\b(ui|uis|react|frontend|front end|dashboards?|components?|tsx)\b/g },
  {
    role: 'writing',
    label: 'writing',
    pattern:
      /\b(writ(e|es|er|ers|ing|ten)|drafts?|draft(ing|ed|er)|edit(s|or|ors|ing|ed)?|review(s|er|ers|ing|ed)?|analy[sz](e|es|ed|ing|is|t)|assess(es|ed|ing|ment|ments)?|brief(s|ing)?|judg(e|es|ed|ing|ment)|redlin(e|es|ed|ing)|pitch(es|ing)?)\b/g,
  },
  {
    role: 'extraction',
    label: 'setup and bookkeeping',
    pattern:
      /\b(set ?up|setups|init|initiali[sz](e|es|ed|ing)|scaffold(s|ed|ing)?|bootstrap(s|ped|ping)?|slugs?|folders?|director(y|ies)|mkdir|renam(e|es|ed|ing)|bookkeeping|housekeeping|data file|status (to|field)|(adds?|updates?|upserts?|marks?) (or update )?(the |a |one )?(row|record)s?)\b/g,
  },
  {
    role: 'extraction',
    label: 'extraction',
    pattern:
      /\b(extract(s|ed|ing|ion|or)?|classif(y|ies|ied|ying|ier|ication)|tag(s|ged|ging|ger)?|pars(e|es|ed|ing|er)|scor(e|es|ed|ing|er)|categori[sz](e|es|ed|ing|ation)|find\b[^.]*\bin (a|the) list)\b/g,
  },
  { role: 'summary', label: 'summaries', pattern: /\b(summar(y|ies|ise|ises|ised|ising|ize|izes|ized|izing|izer)|digests?|recaps?|tl ?dr)\b/g },
];

/**
 * Lowercase words: `seoWriter` and `seo-writer` both read "seo writer"; "tl;dr" reads "tl dr". Writing a data file
 * ("writes request.json") reads "data file", so it counts as bookkeeping, not as writing.
 */
function words(text: string): string {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/\bwrit(e|es|ing|ten)\s+(the\s+|a\s+)?[\w<>{}.\/-]*\.(json|jsonl|ya?ml|csv|toml|xml|ini|env)\b/g, 'data file')
    .replace(/[-_/;]+/g, ' ');
}

/** Why a role was inferred: which text it came from and the word that decided it. */
export interface RoleGuess {
  role: Role;
  /** Words for the reason: "setup and bookkeeping", "writing"… Null when nothing matched. */
  label: string | null;
  from: 'name' | 'description' | 'instruction' | null;
  /** The first matching word, as written in the text ("setup", "drafts"). */
  word: string | null;
}

function matchRole(text: string): Omit<RoleGuess, 'from'> | null {
  let best: Omit<RoleGuess, 'from'> | null = null;
  let most = 0;
  for (const { role, label, pattern } of KEYWORDS) {
    const hits = text.match(pattern) ?? [];
    if (hits.length > most) [best, most] = [{ role, label, word: hits[0]! }, hits.length];
  }
  return best;
}

/**
 * The role of work that declares none, from keywords, and why: the name first, then the description, then the
 * instruction. Within one text the role with the most hits wins; ties go to code, then writing, setup and bookkeeping,
 * extraction and summary. No hit is `general`. A declared `role:` always wins; the caller passes those through and asks
 * this only for the rest.
 */
export function guessRole(work: { name?: string | null; description?: string | null; instruction?: string | null }): RoleGuess {
  for (const from of ['name', 'description', 'instruction'] as const) {
    const text = work[from];
    const match = text ? matchRole(words(text)) : null;
    if (match) return { ...match, from };
  }
  return { role: 'general', label: null, from: null, word: null };
}

/** The role alone (see `guessRole`). */
export function inferRole(work: { name?: string | null; description?: string | null; instruction?: string | null }): Role {
  return guessRole(work).role;
}

/** A guess in the words run details use: "setup and bookkeeping, from its name \"setup\"". */
export function guessReason(guess: RoleGuess): string {
  if (!guess.label || !guess.from || !guess.word) return 'general work: nothing in its name or description says otherwise';
  return guess.from === 'name' ? `${guess.label}, from its name "${guess.word}"` : `${guess.label}, from "${guess.word}" in its ${guess.from}`;
}
