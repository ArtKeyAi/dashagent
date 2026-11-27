import { SuggestionSignal } from '@dashagent/types';
import { z } from 'zod';
import { RuleMerge } from './feedback';
import { overlap, type Detected } from './signal';
import { SIMILAR_WORDS } from './manual';

/**
 * Dedupe (M6b): `<data>/pipelines/<id>/suggestions.json` keeps every key that was suggested, accepted, discarded or
 * judged "no suggestion", with its fingerprint. A key fires again only when its fingerprint changes. An outdated
 * suggestion's keys fire once more, so a fresh draft can replace it; a second outdating stays quiet.
 */

/** `failed`: its draft threw in the dashboard's frame; it stays quiet like a discarded one. */
export const KeyStatus = z.enum(['suggested', 'accepted', 'discarded', 'none', 'outdated', 'failed']);
export type KeyStatus = z.infer<typeof KeyStatus>;

export const KeyEntry = z.object({
  fingerprint: z.string(),
  status: KeyStatus,
  at: z.number(),
  /** Set once an outdated key fired again: it doesn't fire a third time for the same fingerprint. */
  requeued: z.boolean().optional(),
  /** Recurring work: the words a later group must share to count as this key. */
  words: z.array(z.string()).optional(),
});
export type KeyEntry = z.infer<typeof KeyEntry>;

/** A signal as found, stored: an outdated suggestion's signals wait here for their one retry. */
export const StoredSignal = z.object({ signal: SuggestionSignal, fingerprint: z.string(), words: z.array(z.string()).optional() });

export const SuggestState = z.object({
  version: z.literal(1),
  keys: z.record(z.string(), KeyEntry),
  /** The learning loop's merges, for the repeated-feedback signal (latest kept). */
  merges: z.array(RuleMerge),
  /**
   * Signals of outdated suggestions, queued once for a fresh draft. Code may not find them again (accepting another
   * suggestion takes a new shape snapshot, for one), so they're kept until the next job records them.
   */
  retry: z.array(StoredSignal).default([]),
});
export type SuggestState = z.infer<typeof SuggestState>;

export const emptySuggestState = (): SuggestState => ({ version: 1, keys: {}, merges: [], retry: [] });

/** The signals still waiting for their retry: outdated keys that haven't been retried. */
export const retryable = (state: SuggestState): Detected[] =>
  state.retry.filter((item) => state.keys[item.signal.key]?.status === 'outdated' && !state.keys[item.signal.key]?.requeued);

/** An outdated suggestion's signals: their keys turn outdated, and those not retried before queue once. */
export function outdateSignals(state: SuggestState, signals: readonly SuggestionSignal[], at: number): SuggestState {
  const again: Detected[] = signals.flatMap((signal) => {
    const entry = state.keys[signal.key];
    return entry && !entry.requeued ? [{ signal, fingerprint: entry.fingerprint, ...(entry.words ? { words: entry.words } : {}) }] : [];
  });
  const keys = setStatus(state.keys, signals.map((signal) => signal.key), 'outdated', at);
  return { ...state, keys, retry: [...state.retry.filter((item) => !again.some((other) => other.signal.key === item.signal.key)), ...again] };
}

/** Merges kept in the state. */
export const MERGES_KEPT = 200;

/** The prefix of a key whose identity is its words (`manual:task:`, `manual:chat:`). */
const prefixOf = (key: string) => key.slice(0, key.lastIndexOf(':') + 1);

/**
 * The key a found signal goes by: a recurring task or chat request that shares enough words with a known one keeps
 * the known key, so a fourth time, or a group that starts later, is the same signal.
 */
export function canonical(found: Detected, keys: Readonly<Record<string, KeyEntry>>): Detected {
  if (!found.words || keys[found.signal.key]) return found;
  const prefix = prefixOf(found.signal.key);
  const known = Object.entries(keys).find(([key, entry]) => key.startsWith(prefix) && entry.words && overlap(entry.words, found.words!) >= SIMILAR_WORDS);
  return known ? { ...found, signal: { ...found.signal, key: known[0] } } : found;
}

/** Whether a found signal may fire: a new key, a changed fingerprint, or an outdated suggestion's first retry. */
export function fires(found: Detected, keys: Readonly<Record<string, KeyEntry>>): boolean {
  const entry = keys[found.signal.key];
  return !entry || entry.fingerprint !== found.fingerprint || (entry.status === 'outdated' && !entry.requeued);
}

/** The signals that may fire, under their canonical keys, once each. */
export function fireable(found: readonly Detected[], keys: Readonly<Record<string, KeyEntry>>): Detected[] {
  const seen = new Set<string>();
  return found
    .map((item) => canonical(item, keys))
    .filter((item) => {
      if (seen.has(item.signal.key) || !fires(item, keys)) return false;
      seen.add(item.signal.key);
      return true;
    });
}

/** Records what became of signals (suggested, decided, judged none). Returns the new keys. */
export function recordKeys(keys: Readonly<Record<string, KeyEntry>>, found: readonly Detected[], status: KeyStatus, at: number): Record<string, KeyEntry> {
  const next = { ...keys };
  for (const item of found) {
    const previous = keys[item.signal.key];
    const sameThing = previous?.fingerprint === item.fingerprint;
    // A retry of an outdated suggestion is its one retry.
    const requeued = sameThing && (previous.status === 'outdated' || previous.requeued === true);
    next[item.signal.key] = { fingerprint: item.fingerprint, status, at, ...(requeued ? { requeued } : {}), ...(item.words ? { words: item.words } : {}) };
  }
  return next;
}

/** Sets keys' status (a decision on a suggestion: accepted, discarded, outdated), keeping their fingerprints. */
export function setStatus(keys: Readonly<Record<string, KeyEntry>>, signalKeys: readonly string[], status: KeyStatus, at: number): Record<string, KeyEntry> {
  const next = { ...keys };
  for (const key of signalKeys) {
    const entry = keys[key];
    if (entry) next[key] = { ...entry, status, at };
  }
  return next;
}
