import type { RunKind, StartedBy } from '@dashagent/types';
import { clip, detected, overlap, shortHash, wordsOf, type Detected } from './signal';

/**
 * Recurring manual work (M6b signal 4c): the same thing done by hand three times in 14 days, where a dashboard could
 * save the clicks. Only the user's own repeats count: runs started in the app or in a chat turn they typed. Scheduled
 * runs, runs a dashboard started (or a chat turn its message started) and dashboard messages never count.
 */

export const MANUAL_WINDOW_MS = 14 * 24 * 60 * 60_000;
/** How many times makes it recurring. */
export const MANUAL_TIMES = 3;
/** Two requests are the same when this share of their words is shared. */
export const SIMILAR_WORDS = 0.6;

/** A run as the detector reads it (from the run's record). */
export interface ManualRun {
  id: string;
  kind: RunKind;
  startedBy: StartedBy | null;
  /** A chat turn that a dashboard's message started. */
  fromDashboard: boolean;
  /** Started by a schedule. */
  scheduled: boolean;
  startedAt: number;
  /** A suite run's workflow (`default` when none). */
  workflow: string | null;
  /** A task's title and instruction. */
  task: { title: string; instruction: string } | null;
  /** M6d: a tracked action run's action. */
  action: string | null;
}

/** A message the user typed in the suite's chat. */
export interface UserMessage {
  text: string;
  at: number;
}

/** Chat messages that aren't the user's own repeated work: a dashboard's, an Adjust request, the app's own buttons. */
const NOT_WORK = [/^\[From the dashboard\]/, /^About the suggestion\b/i, /^Optimize into steps$/];

const byUser = (run: ManualRun) => (run.startedBy === 'host' || run.startedBy === 'chat') && !run.fromDashboard && !run.scheduled;

/** Greedy groups of similar texts: each joins the first group whose first text it overlaps enough. */
function similarGroups<T>(items: T[], words: (item: T) => string[]): Array<{ words: string[]; items: T[] }> {
  const groups: Array<{ words: string[]; items: T[] }> = [];
  for (const item of items) {
    const own = words(item);
    if (own.length === 0) continue;
    const group = groups.find((candidate) => overlap(candidate.words, own) >= SIMILAR_WORDS);
    if (group) group.items.push(item);
    else groups.push({ words: own, items: [item] });
  }
  return groups;
}

function sameGroups<T>(items: T[], name: (item: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = name(item);
    if (key) groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

const when = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ');
/** Every value is "recurring": once decided, the same repeat stays quiet. */
const RECURRING = 'recurring';

export function manualSignals({ runs, messages, now }: { runs: readonly ManualRun[]; messages: readonly UserMessage[]; now: number }): Detected[] {
  const since = now - MANUAL_WINDOW_MS;
  const recent = runs.filter((run) => run.startedAt >= since && byUser(run)).sort((a, b) => a.startedAt - b.startedAt);
  const found: Detected[] = [];

  const tasks = recent.filter((run) => run.kind === 'task' && run.task);
  for (const group of similarGroups(tasks, (run) => wordsOf(`${run.task!.title} ${run.task!.instruction}`))) {
    if (group.items.length < MANUAL_TIMES) continue;
    found.push(
      detected(
        'manual',
        `manual:task:${shortHash(group.words.join(' '))}`,
        `You ran a similar task ${group.items.length} times in 14 days: "${clip(group.items[0]!.task!.title, 80)}".`,
        group.items.map((run) => `${when(run.startedAt)}: ${run.task!.instruction}`),
        RECURRING,
        group.words,
      ),
    );
  }

  for (const [name, group] of sameGroups(recent.filter((run) => run.kind === 'action'), (run) => run.action)) {
    if (group.length < MANUAL_TIMES) continue;
    found.push(
      detected('manual', `manual:action:${shortHash(name)}`, `You ran the action ${name} by hand ${group.length} times in 14 days.`, group.map((run) => `${when(run.startedAt)}: from ${run.startedBy === 'chat' ? 'the chat' : 'the app'}`), RECURRING),
    );
  }

  for (const [workflow, group] of sameGroups(recent.filter((run) => run.kind === 'suite'), (run) => run.workflow ?? 'default')) {
    if (group.length < MANUAL_TIMES) continue;
    found.push(
      detected(
        'manual',
        `manual:workflow:${shortHash(workflow)}`,
        `You started the workflow ${workflow} from the app or the chat ${group.length} times in 14 days, not from the dashboard.`,
        group.map((run) => `${when(run.startedAt)}: from ${run.startedBy === 'chat' ? 'the chat' : 'the app'}`),
        RECURRING,
      ),
    );
  }

  const typed = messages.filter((message) => message.at >= since && !NOT_WORK.some((pattern) => pattern.test(message.text.trim()))).sort((a, b) => a.at - b.at);
  for (const group of similarGroups(typed, (message) => wordsOf(message.text))) {
    if (group.items.length < MANUAL_TIMES) continue;
    found.push(
      detected(
        'manual',
        `manual:chat:${shortHash(group.words.join(' '))}`,
        `You asked the chat for much the same thing ${group.items.length} times in 14 days: "${clip(group.items[0]!.text, 80)}".`,
        group.items.map((message) => `${when(message.at)}: ${message.text}`),
        RECURRING,
        group.words,
      ),
    );
  }
  return found;
}
