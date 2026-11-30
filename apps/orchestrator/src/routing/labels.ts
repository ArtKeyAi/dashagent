import { agentWords } from '@dashagent/agents';

/** How routing words what it chose (M6b "What shows"). */

/**
 * Why work left an agent, in one form: "moved from Claude Code (its weekly window is used up)". The router words the
 * cause from the agent's side ("Claude Code's weekly window is used up", "Model providers don't run hooks").
 */
export function movedReason(from: string, cause: string): string {
  if (cause.startsWith('moved from')) return cause;
  const words = agentWords(from);
  let said = cause.replace(/\.$/, '');
  if (said.startsWith(`${from}${words.s} `)) said = `${words.its} ${said.slice(from.length + words.s.length + 1)}`;
  else if (said.startsWith(`${from} `)) said = `${words.it} ${said.slice(from.length + 1)}`;
  return `moved from ${from} (${said})`;
}
