import { createHash } from 'node:crypto';
import type { SuggestionSignal } from '@dashagent/types';

/**
 * Suggested dashboard updates (M6b): the signals code notices before any prompt is spent. Each detector is a pure
 * function over the pipeline's facts and the dashboard's source, and returns what it found with a fingerprint for
 * dedupe. Shared helpers live here.
 */

/** A signal as a detector finds it. */
export interface Detected {
  signal: SuggestionSignal;
  /** Changes when the thing noticed changes (a collection's fields): a decided key fires again only then. */
  fingerprint: string;
  /** Recurring work: the words that make two occurrences the same, so a later group keeps the earlier key. */
  words?: string[];
}

/** Keys are at most this long (`SuggestionSignal.key`). */
const MAX_KEY = 300;
/** Evidence lines are cut here, and at most this many go with a signal. */
const MAX_LINE = 200;
const MAX_EVIDENCE = 10;

export const shortHash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

export const clip = (text: string, max = MAX_LINE) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export function detected(kind: SuggestionSignal['kind'], key: string, summary: string, evidence: string[], fingerprint: string, words?: string[]): Detected {
  return {
    signal: { key: key.slice(0, MAX_KEY), kind, summary: clip(summary, 300), evidence: evidence.slice(0, MAX_EVIDENCE).map((line) => clip(line)) },
    fingerprint,
    ...(words ? { words } : {}),
  };
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether the dashboard's source names something (a collection, a workflow id, a field): the word stands alone, not
 * inside a longer name (`posts` isn't named by `post-views`), in any case (`keywords` is named by `<Keywords />`).
 */
export function names(source: string, name: string): boolean {
  if (!name) return false;
  return new RegExp(`(?<![A-Za-z0-9_-])${escape(name)}(?![A-Za-z0-9_-])`, 'i').test(source);
}

/** Words too common to tell two requests apart. */
const STOP = new Set(
  'the and for with about this that from into onto over under then than there their they them these those please can could would should you your our ours its it\'s are was were will just also some any all each one two new now again here what when which who how why make made get got let run use'.split(
    ' ',
  ),
);

/** A text's words for similarity: lower case, three letters or more, without the most common ones. */
export function wordsOf(text: string): string[] {
  const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return [...new Set(words.filter((word) => word.length >= 3 && !STOP.has(word)))].sort();
}

/** The share of words two texts have in common (Jaccard): 1 for the same words, 0 for none in common. */
export function overlap(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const set = new Set(a);
  const shared = b.filter((word) => set.has(word)).length;
  return shared / (a.length + b.length - shared);
}
