import type { Suite, SuiteAction } from '@halfdesk/suite';
import type { KeyNeed } from '@halfdesk/types';
import { boundKey, type SetupFile } from '../suites/setup';

/**
 * Which key an action run needed and didn't have, and what the app tells the user about it (the brief "Open Connect
 * must land on the key"). Before an action runs, the keys it declares under `needs` are checked; a script that checks
 * by itself is caught after it fails, when its own words name a declared key that isn't set up. Pure: the caller
 * reads the setup and which keychain keys are stored.
 */

type DeclaredKey = Suite['declares']['keys'][number];

/** Where a declared key stands: linked to a stored keychain key (`ready`), linked to one that's gone, or not linked. */
export function keyState(setup: SetupFile, storedKeys: readonly string[], name: string): KeyNeed['state'] {
  const bound = boundKey(setup, name);
  return !bound ? 'notLinked' : storedKeys.includes(bound) ? 'ready' : 'notStored';
}

/** The first key the action declares under `needs` that isn't set up, or null. */
export function missingNeed(action: Pick<SuiteAction, 'needs'>, setup: SetupFile, storedKeys: readonly string[]): string | null {
  return action.needs.find((name) => keyState(setup, storedKeys, name) !== 'ready') ?? null;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The fallback for a script that checks by itself: the first declared key that wasn't set up for it (`unset`) and
 * that its failure names, by its variable name (`AHREFS_API_KEY`) or its title (`Ahrefs API key`, any case). A key
 * it had is never blamed, so a rejected key keeps the script's own words.
 */
export function keyNamedIn(error: string, keys: readonly DeclaredKey[], unset: (name: string) => boolean): string | null {
  const found = keys.find((key) => {
    if (!unset(key.name)) return false;
    if (new RegExp(`(^|[^A-Za-z0-9_])${escape(key.name)}([^A-Za-z0-9_]|$)`).test(error)) return true;
    return key.title !== key.name && new RegExp(`\\b${escape(key.title)}\\b`, 'i').test(error);
  });
  return found?.name ?? null;
}

/**
 * Where to get a key: the first https link in its description (which says "what it's for and where to get one"). An
 * example of the value ("such as https://example.com") isn't one.
 */
export function linkIn(text: string | null): string | null {
  for (const match of text?.matchAll(/https:\/\/[^\s<>"'`)\]]+/g) ?? []) {
    const link = match[0].replace(/[.,;:!?]+$/, '');
    const before = text!.slice(0, match.index).trimEnd();
    const host = URL.canParse(link) ? new URL(link).hostname : '';
    if (/(such as|like|e\.g\.,?|for example,?)$/i.test(before) || /(^|\.)example(\.|$)/i.test(host)) continue;
    return link;
  }
  return null;
}

/**
 * The key a run needs, as the app shows it: its title, description and help link from `suite.yaml`, where it stands
 * now, and the actions that need it (those that declare it, and the one that failed for it). Null for a key the suite
 * doesn't declare any more.
 */
export function keyNeedOf(
  suite: Pick<Suite, 'declares' | 'actions'>,
  name: string,
  setup: SetupFile,
  storedKeys: readonly string[],
  failedAction: string | null,
): KeyNeed | null {
  const key = suite.declares.keys.find((item) => item.name === name);
  if (!key) return null;
  return {
    name,
    title: key.title,
    description: key.description,
    link: linkIn(key.description),
    state: keyState(setup, storedKeys, name),
    boundTo: boundKey(setup, name),
    actions: suite.actions.filter((action) => action.needs.includes(name) || action.name === failedAction).map((action) => ({ name: action.name, title: action.title })),
  };
}

/** Why an action didn't run, in plain words, for the run's error, the chat and the agents. */
export function needText(actionTitle: string, key: Pick<DeclaredKey, 'name' | 'title'>): string {
  const named = key.title === key.name ? key.name : `${key.title} (${key.name})`;
  return `${actionTitle} needs your ${named}, which isn't set up yet, so it didn't run. Add it in Connect, then run it again.`;
}
