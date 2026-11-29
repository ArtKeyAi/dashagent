/** Where a run stands: the agent's closing `RESULT:` line. */

/** Reads the agent's closing `RESULT:` line. The last one wins; null when there is none. */
export function parseResultLine(text: string): { ok: boolean; summary: string } | null {
  const atLineStart = [...text.matchAll(/^\s*\**RESULT\**\s*:\s*\**\s*(ok|failed)\**\b[\s*]*[-–—:]?\s*(.*)$/gim)];
  // Some agents glue their last message to the one before it ("…draft.md`.RESULT: ok - …").
  const matches =
    atLineStart.length > 0 ? atLineStart : [...text.matchAll(/\bRESULT\**\s*:\s*\**\s*(ok|failed)\**\b[\s*]*[-–—:]?\s*(.*)$/gim)];
  const last = matches.at(-1);
  if (!last) return null;
  return { ok: last[1]!.toLowerCase() === 'ok', summary: (last[2] ?? '').trim().replace(/\*+$/, '').trim() };
}
