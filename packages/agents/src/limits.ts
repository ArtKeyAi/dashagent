/**
 * M6: a turn that failed because the agent's plan limit is used up (`usage_limit`). `turnEnd` has no field for the cause
 * yet, so adapters put it at the end of the error text and callers read it back with `parseUsageLimit`.
 */

const TAG = /\s*\[usage_limit(?: resets=(\d+))?\]\s*$/;

/** The error text of a usage-limit failure. `resetsAt` is epoch milliseconds, or null when the agent gives none. */
export function usageLimitError(message: string, resetsAt: number | null): string {
  const reset = resetsAt !== null && Number.isFinite(resetsAt) && resetsAt > 0 ? ` resets=${Math.round(resetsAt)}` : '';
  return `${message.trim() || 'The usage limit is reached.'} [usage_limit${reset}]`;
}

/** The message and reset time of a usage-limit failure, or null for any other error. */
export function parseUsageLimit(error: string | null | undefined): { message: string; resetsAt: number | null } | null {
  if (!error) return null;
  const match = TAG.exec(error);
  if (!match) return null;
  return { message: error.slice(0, match.index).trim(), resetsAt: match[1] ? Number(match[1]) : null };
}
