import type { PermissionMode } from '@dashagent/types';

export interface PermissionRule {
  action: string;
  resource: string;
  effect: 'allow' | 'deny' | 'ask';
}

const allow = (action: string): PermissionRule => ({ action, resource: '*', effect: 'allow' });

const MANUAL: PermissionRule[] = [
  { action: '*', resource: '*', effect: 'ask' },
  ...['read', 'glob', 'grep', 'question', 'skill', 'subagent'].map(allow),
  { action: 'read', resource: '*.env', effect: 'ask' },
  { action: 'read', resource: '*.env.*', effect: 'ask' },
  { action: 'external_directory', resource: '*', effect: 'ask' },
];

/**
 * Session rules for each mode (M0 mapping, checked live in M2). Session rules come after the agent's
 * own, and the last match wins, so the agent's denies are appended again to keep them in force.
 * Subagent sessions inherit these rules.
 */
export function modeRules(mode: PermissionMode, agentDenies: PermissionRule[] = []): PermissionRule[] {
  const rules =
    mode === 'auto'
      ? [allow('*'), { action: 'external_directory', resource: '*', effect: 'ask' } as PermissionRule]
      : mode === 'acceptEdits'
        ? [...MANUAL, allow('edit')]
        : MANUAL;
  return [...rules, ...agentDenies];
}

/**
 * Turns off OpenCode's own subagent tool (`SessionOptions.noSubagents`, M5b spike). The action is `subagent`, not
 * `task`; it goes after the mode rules, which allow it, because the last match wins.
 */
export const NO_SUBAGENTS: PermissionRule = { action: 'subagent', resource: '*', effect: 'deny' };

export function denies(rules: PermissionRule[]): PermissionRule[] {
  return rules.filter((rule) => rule.effect === 'deny');
}
