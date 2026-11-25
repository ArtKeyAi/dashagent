import type { PermissionMode } from '@dashagent/types';
import type { InitModel } from './account';

/** Our three modes as Claude Code's `--permission-mode` / `set_permission_mode` values. */
const CLI_MODES: Record<PermissionMode, string> = {
  manual: 'default',
  acceptEdits: 'acceptEdits',
  auto: 'auto',
};

export function cliMode(mode: PermissionMode): string {
  return CLI_MODES[mode];
}

/**
 * Why `mode` can't run on `model`, or null if it can. Only Auto depends on the model: the `initialize`
 * reply marks the models that support it. A model the list doesn't know is given the benefit of the doubt.
 */
export function modeProblem(mode: PermissionMode, model: string | null, models: InitModel[]): string | null {
  if (mode !== 'auto') return null;
  const wanted = model ?? 'default';
  const entry = models.find((item) => item.value === wanted || item.resolvedModel === wanted);
  if (!entry || entry.supportsAutoMode) return null;
  return `Auto mode isn't available for ${entry.displayName ?? entry.value} in Claude Code. Pick Manual or Accept edits, or another model.`;
}
