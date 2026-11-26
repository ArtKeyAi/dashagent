import type { UsageLimits, UsageWindow } from '@dashagent/types';

/** How the usage guard words things, for held runs, schedule events and run errors. */

/** "14:05" today, else "Fri 14:05", in the system's zone. */
export function timeText(at: number, now = Date.now()): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date(now).toDateString() ? time : `${date.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

const limitLabel = (window: UsageWindow) => (/limit$/i.test(window.label) ? window.label : `${window.label} limit`);

/** "Claude Code's 5-hour limit is used up." */
export function usedUpReason(agentName: string, windows: UsageWindow[]): string {
  const labels = windows.map((window) => limitLabel(window).replace(/^(\w)/, (letter) => letter.toLowerCase()));
  return `${agentName}'s ${labels.join(' and ')} ${labels.length > 1 ? 'are' : 'is'} used up.`;
}

/** "5-hour limit 18 %, Weekly limit 94 %", or "no reading". */
export function readingText(reading: UsageLimits | null): string {
  if (!reading || reading.windows.length === 0) return 'no usage reading';
  return reading.windows.map((window) => `${limitLabel(window)} ${Math.round(window.usedPercent)} %`).join(', ');
}

/** A usage-limit failure of a run you started: the agent's words, then when it resets. */
export function limitMessage(agentName: string, limit: { message: string; resetsAt: number | null }, now = Date.now()): string {
  const reset = limit.resetsAt ? ` It resets at ${timeText(limit.resetsAt, now)}.` : '';
  const said = limit.message ? ` ${limit.message.replace(/\s*$/, '')}${/[.!?]$/.test(limit.message) ? '' : '.'}` : '';
  return `${agentName}'s usage limit is reached.${reset}${said}`;
}
