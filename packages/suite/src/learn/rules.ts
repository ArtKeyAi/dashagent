/**
 * `rules.md` (M6 "Learning loop"): `# Rules`, one intro line, then one `- ` bullet per rule. The learning loop writes
 * it; every step, coordinator, task and chat reads it. Lines that aren't bullets (written by hand) are notes: kept as
 * they are and passed to agents after the rules.
 */

export const RULES_HEADING = '# Rules';
/** The line Create writes under the heading. It never reaches a prompt. */
export const RULES_INTRO = 'Rules learned from your feedback land here, one per line. Every step follows them.';
/** A rule is one line of at most this many characters. */
export const MAX_RULE_CHARS = 300;

export interface RulesText {
  /** One line each, without the bullet, in the file's order. */
  rules: string[];
  /** Other non-empty lines, in order. */
  notes: string[];
}

const BULLET = /^[-*](?:[ \t]+|$)/;
const HEADING = /^#[ \t]+rules[ \t]*$/i;

export function parseRules(text: string): RulesText {
  const rules: string[] = [];
  const notes: string[] = [];
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || HEADING.test(line) || line === RULES_INTRO) continue;
    if (BULLET.test(line)) {
      const rule = line.replace(BULLET, '').trim();
      if (rule) rules.push(rule);
    } else {
      notes.push(raw.trimEnd());
    }
  }
  return { rules, notes };
}

/** The heading, the intro, then the rules and the notes. With neither, exactly what Create writes. */
export function printRules({ rules, notes }: RulesText): string {
  const parts = [RULES_HEADING, RULES_INTRO];
  if (rules.length > 0) parts.push(rules.map((rule) => `- ${rule}`).join('\n'));
  if (notes.length > 0) parts.push(notes.join('\n'));
  return `${parts.join('\n\n')}\n`;
}

/** What agents get: the rules as bullets, then the notes. Empty when there are neither. */
export function rulesForPrompt({ rules, notes }: RulesText): string {
  return [rules.map((rule) => `- ${rule}`).join('\n'), notes.join('\n')].filter(Boolean).join('\n\n');
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** The size the learning loop watches: the rules' words (notes are the user's own and never tidied). */
export const rulesWords = (rules: readonly string[]) => wordCount(rules.join('\n'));

/** A rule as compared for duplicates: trimmed, spaces collapsed, any case. */
export const ruleKey = (rule: string) => rule.trim().replace(/\s+/g, ' ').toLowerCase();

/** Rules as an agent handed them in: trimmed, a bullet it added removed, empty ones and exact repeats dropped. */
export function cleanRules(rules: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const given of rules) {
    const rule = given.trim().replace(BULLET, '').trim();
    if (!rule || seen.has(ruleKey(rule))) continue;
    seen.add(ruleKey(rule));
    kept.push(rule);
  }
  return kept;
}

/** Each rule is one line of at most `MAX_RULE_CHARS`. Returns the problems, for the agent to fix. */
export function ruleProblems(rules: readonly string[]): string[] {
  return rules.flatMap((rule, index) => {
    const name = `Rule ${index + 1} ("${rule.length > 60 ? `${rule.slice(0, 59)}…` : rule}")`;
    if (/[\r\n]/.test(rule)) return [`${name} spans several lines. Write each rule on one line.`];
    if (rule.length > MAX_RULE_CHARS) return [`${name} has ${rule.length} characters. Keep each rule to ${MAX_RULE_CHARS}.`];
    return [];
  });
}
