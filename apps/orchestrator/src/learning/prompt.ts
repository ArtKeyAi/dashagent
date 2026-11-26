import { MAX_RULE_CHARS } from '@dashagent/pipeline';
import type { WordsContext } from './capture';

/** The rule job's and the consolidation's prompts. The agent has one tool, `rules_submit`, and nothing else. */

const TOOL_ONLY =
  'You have one tool, rules_submit, from the "dashagent" MCP server. Do not read or write files, run commands or use any other tool. When rules_submit answers "Accepted", reply DONE.';

const listed = (rules: readonly string[]) => (rules.length > 0 ? rules.map((rule, index) => `${index + 1}. ${rule}`).join('\n') : '(none yet)');

/** "Feedback on the task "Weekly post", step "draft" (agent "writer"): rejected the run, in the app." */
function where(context: WordsContext, pipeline: string, workflowTitle: string | null): string {
  const what = context.task ? `the task "${context.task}"` : workflowTitle ? `the workflow "${workflowTitle}"` : `the pipeline "${pipeline}"`;
  const step = context.step ? `, step "${context.step}"${context.agent && context.agent !== context.step ? ` (agent "${context.agent}")` : ''}` : '';
  const verdict = context.verdict ? `the user ${context.verdict}` : 'the user said';
  return `About ${what}${step}: ${verdict}, in ${context.from}.`;
}

export interface RulePromptFacts {
  pipeline: string;
  rules: readonly string[];
  text: string;
  context: WordsContext;
  /** The run's workflow title, when it followed one. */
  workflowTitle: string | null;
}

export function rulePrompt({ pipeline, rules, text, context, workflowTitle }: RulePromptFacts): string {
  return [
    `You keep the list of rules that every step of the pipeline "${pipeline}" follows. The rules come from the user's own words.`,
    `## The current rules\n\n${listed(rules)}`,
    `## The user's words\n\n${where(context, pipeline, workflowTitle)}\n\n\`\`\`text\n${text}\n\`\`\``,
    [
      '## What to do',
      '',
      'Decide whether these words state a lasting preference for how the work should be done from now on.',
      '- If they do not (thanks, praise, "looks good", a remark about this one run only), call rules_submit with change "none" and the current rules unchanged.',
      `- Otherwise write ONE short, concrete rule: an instruction on one line, at most ${MAX_RULE_CHARS} characters, that a step can follow without this context (for example "Write dates as YYYY-MM-DD."). Then check it against the current rules:`,
      '  - if a rule already says the same or nearly the same thing, merge the two into one rule (change "merged");',
      '  - if a rule contradicts the new words, replace it (change "replaced"): the newer words win;',
      '  - otherwise add the new rule at the end (change "added").',
      '- Keep every other rule word for word, in its order.',
      '',
      'Call rules_submit once with the WHOLE new list (every rule you keep, one per item, without numbers or "- "), the change, and a one-line summary for the user.',
      '',
      TOOL_ONLY,
    ].join('\n'),
  ].join('\n\n');
}

export function consolidatePrompt({ pipeline, rules, words }: { pipeline: string; rules: readonly string[]; words: number }): string {
  return [
    `You tidy the list of rules that every step of the pipeline "${pipeline}" follows. The rules come from the user's own words, oldest first. The list has grown to ${words} words.`,
    `## The current rules\n\n${listed(rules)}`,
    [
      '## What to do',
      '',
      'Make the list shorter and clearer:',
      '- merge rules that repeat or overlap into one;',
      '- where rules contradict each other, keep the newer one (later in the list);',
      '- keep every distinct preference that still applies: shorten the wording, never the meaning;',
      `- one instruction per rule, on one line, at most ${MAX_RULE_CHARS} characters.`,
      '',
      'Call rules_submit once with the WHOLE new list (one rule per item, without numbers or "- "), change "merged", and a one-line summary for the user.',
      '',
      TOOL_ONLY,
    ].join('\n'),
  ].join('\n\n');
}
