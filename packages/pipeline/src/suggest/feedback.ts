import { z } from 'zod';
import { ruleKey } from '../learn/rules';
import { detected, type Detected } from './signal';

/**
 * Repeated feedback (M6b signal 4b): the same point made a third time. The learning loop adds a rule the first time;
 * each later time a rule job merges the words into that rule, often rewording it, so a rule is followed through its
 * merges (the rules each merge replaced). The second merge in a line is the third time.
 */

/** One rule job that ended `merged`: the rule it wrote, and the rules it merged away. */
export const RuleMerge = z.object({ rule: z.string(), merged: z.array(z.string()), at: z.number() });
export type RuleMerge = z.infer<typeof RuleMerge>;

/** Merges in one line that make a signal: the rule was added once and merged into twice. */
export const FEEDBACK_MERGES = 2;

export function feedbackSignals(merges: readonly RuleMerge[]): Detected[] {
  const lines = new Map<string, { root: string; count: number; rules: string[] }>();
  for (const merge of [...merges].sort((a, b) => a.at - b.at)) {
    const earlier = merge.merged.map((rule) => lines.get(ruleKey(rule))).filter((line) => line !== undefined);
    const longest = earlier.sort((a, b) => b.count - a.count)[0];
    const root = longest?.root ?? ruleKey(merge.merged[0] ?? merge.rule);
    const rules = [...(longest?.rules ?? merge.merged.slice(0, 1)), merge.rule];
    lines.set(ruleKey(merge.rule), { root, count: (longest?.count ?? 0) + 1, rules });
  }
  // One signal per point, keyed by the rule it started as, so a fourth time keeps the same key.
  const longest = new Map<string, { count: number; rules: string[] }>();
  for (const line of lines.values()) {
    if (line.count >= FEEDBACK_MERGES && line.count > (longest.get(line.root)?.count ?? 0)) longest.set(line.root, line);
  }
  return [...longest].map(([root, line]) =>
    detected(
      'feedback',
      `feedback:${root}`,
      `You made the same point ${line.count + 1} times: "${line.rules.at(-1)!}"`,
      line.rules.map((text, index) => `${index === 0 ? 'First' : 'Then merged'}: ${text}`),
      // The point itself: once decided, the same point stays quiet.
      root,
    ),
  );
}
