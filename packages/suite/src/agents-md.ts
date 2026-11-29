import type { Suite } from './load';

/** The markers of AGENTS.md's generated section: the app rewrites only what lies between them (M6d). */
export const GENERATED_START = '<!-- dashagent:generated -->';
export const GENERATED_END = '<!-- /dashagent:generated -->';

/**
 * AGENTS.md with its generated section (where files go, the collections, the actions and the workflows) written
 * between the markers, so the prose around it never changes. Filled by task 1.
 */
export function writeGenerated(agentsMd: string, suite: Suite): string {
  void agentsMd;
  void suite;
  throw new Error('not implemented (M6d task 1)');
}
