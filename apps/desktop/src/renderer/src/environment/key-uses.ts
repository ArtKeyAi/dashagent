import type { KeyInfo, KeyUse } from '@dashagent/types';
import { formatCount } from '@dashagent/ui';

/** The pipelines that link a stored key, without the one asking (a pipeline's own Setup, an update's review). */
export function usesOf(key: KeyInfo | undefined, except: string | null = null): KeyUse[] {
  return (key?.usedBy ?? []).filter((use) => use.pipelineId !== except);
}

/** "Weekly newsletter", "Weekly newsletter and Social posts", "Weekly newsletter, Social posts and 3 more". */
export function pipelineNames(uses: KeyUse[], shown = 2): string {
  const names = uses.map((use) => use.name);
  if (names.length <= shown + 1) return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
  return `${names.slice(0, shown).join(', ')} and ${formatCount(names.length - shown)} more`;
}

/** Every name, one a line, for a title attribute. */
export const allNames = (uses: KeyUse[]) => uses.map((use) => use.name).join('\n');
