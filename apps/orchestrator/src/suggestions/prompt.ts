import type { SuiteDetail, Suggestion, SuggestionSignal } from '@dashagent/types';

/** What the suggestion job's agent is told (M6b "Suggested dashboard updates"). Pure. */

const list = (items: string[]) => (items.length > 0 ? items.join(', ') : 'none');

/** The suite in a few lines: what the dashboard can show and start. */
function factsSection(detail: Pick<SuiteDetail, 'name' | 'description' | 'workflows' | 'declares'>): string {
  const workflows = detail.workflows.map((workflow) => `  - ${workflow.id}${workflow.title !== workflow.id ? ` "${workflow.title}"` : ''}: over ${list(workflow.agents)}`);
  const collections = (detail.declares.collections ?? []).map(
    (collection) => `  - ${collection.name}${collection.key ? ` (key ${collection.key})` : ''}: ${list(collection.fields.map((field) => `${field.id} (${field.type})`))}`,
  );
  return [
    '## The suite',
    '',
    `- Name: ${detail.name}${detail.description ? `. ${detail.description}` : ''}`,
    workflows.length > 0 ? `- Workflows (start them by id):\n${workflows.join('\n')}` : '- Workflows: none',
    collections.length > 0 ? `- Collections (rows with their history):\n${collections.join('\n')}` : '- Collections: none',
    `- Outcome fields (recorded on runs): ${list((detail.declares.outcomes ?? []).map((field) => field.id))}`,
    `- Actions (run one by name): ${list((detail.declares.actions ?? []).map((action) => `${action.name}${action.quick ? ' (quick)' : ''}`))}`,
  ].join('\n');
}

function signalsSection(signals: readonly SuggestionSignal[]): string {
  const items = signals.map((signal, index) => [`${index + 1}. ${signal.summary}`, ...signal.evidence.map((line) => `   - ${line}`)].join('\n'));
  return ['## What code noticed while the user worked', '', ...items].join('\n');
}

const MARKS = [
  '- Wrap each new or changed block in `<Suggested note="a few words">` and `</Suggested>`, each tag on a line of its own, and import `Suggested` from `@dashagent/dashboard`. While the user decides, the dashboard runs your draft with those parts marked; Accept removes the wrapper lines.',
  '- A wrapper must not be the only thing a `return (…)` gives back around two or more siblings: removing its lines must leave valid code (wrap a single element, or put the siblings in a fragment inside it).',
];

const RULES = [
  '## Rules',
  '',
  '- Change only files under suite/dashboard/. A change anywhere else (suite.yaml, agents, scripts, data) is refused.',
  '- Read files with the `read_file` tool and list them with `list_files`; edit them with your own file-editing tool. Commands are refused, so run none.',
  '- The dashboard imports only `react`, `@dashagent/dashboard` and its own files under suite/dashboard/ (relative imports).',
  '- A suite has no steps: its verbs are workflows (`WorkflowButton`) and actions (`ActionButton`). Keep `<RunPanel />` in App.tsx, and put no prompt box on any page.',
  "- Keep everything else as it is: the pages, their order and names, the layout and the user's own edits.",
  '- When your edits are done, call `dashboard_check`. It builds and type-checks the dashboard. Fix what it reports and call it again until it reports no problems.',
  '- Then call `suggestion_submit` with a title of a few words the user reads on a bar ("Keywords page", at most 120 characters), why it helps in one or two sentences (at most 600 characters), and what it mainly saves: `clicks`, `time` or `data` (it shows useful data). When it answers that the suggestion is accepted, reply DONE.',
].join('\n');

export interface SuggestionPromptFacts {
  detail: Pick<SuiteDetail, 'name' | 'description' | 'workflows' | 'declares'>;
  signals: readonly SuggestionSignal[];
}

/** A fresh suggestion from signals. */
export function suggestionPrompt({ detail, signals }: SuggestionPromptFacts): string {
  const intro = `You may suggest an update to the dashboard of the Dashagent suite "${detail.name}", which is in ./suite. First read AUTHORING.md in this folder with \`read_file\`, to its end (a long file comes in parts): it explains how dashboards are written, the SDK and the kit. Then read suite/dashboard/ (\`list_files\` lists it).`;
  const job = [
    '## Your job: suggest one update, only if it is worth it',
    '',
    "Judge whether a change to the dashboard would save the user clicks or time, or show useful data they can't see now. The bar is high: the user didn't ask for this.",
    "- If no change clearly is, call `suggestion_none` with the reason in one sentence, and reply DONE. That's a good answer: the app keeps quiet about these signals.",
    '- If one is, make the smallest change that delivers it, in the field\'s own words (a page, a column, a chart, a button where the work is). Signals that belong together may make one update; leave out the ones that don\'t help.',
    ...MARKS,
  ].join('\n');
  return [intro, signalsSection(signals), job, factsSection(detail), RULES].join('\n\n');
}

/** Adjust in chat: the user's request about a waiting suggestion, on its draft. */
export function revisionPrompt({ detail, suggestion, request }: { detail: SuggestionPromptFacts['detail']; suggestion: Pick<Suggestion, 'title' | 'why' | 'signals'>; request: string }): string {
  const intro = `You are revising a suggested update to the dashboard of the Dashagent suite "${detail.name}", which is in ./suite. First read AUTHORING.md in this folder with \`read_file\`, to its end (a long file comes in parts): it explains how dashboards are written, the SDK and the kit. The draft is already in suite/dashboard/: its new and changed parts are wrapped in \`<Suggested>\`.`;
  const job = [
    '## Your job: change the draft as the user asks',
    '',
    `The suggestion: "${suggestion.title}". ${suggestion.why}`,
    '',
    `The user asked: "${request}"`,
    '',
    "Change the draft as asked. Keep the parts of the dashboard that aren't part of the suggestion as they are.",
    "- If the request can't be done in the dashboard, call `suggestion_none` with the reason in one sentence, and reply DONE: the draft stays as it is.",
    ...MARKS,
  ].join('\n');
  return [intro, job, signalsSection(suggestion.signals), factsSection(detail), RULES].join('\n\n');
}
