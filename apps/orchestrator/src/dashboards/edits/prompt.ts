import type { DeclaredCollection, EditKind, InputField, InputValue, InputValues, WorkflowKind } from '@dashagent/types';

/** What an edit job's agent is told (M5 "Edit jobs"). Pure. */

export interface EditFacts {
  name: string;
  description: string | null;
  /** Every default step; `off` for one turned off (M6): runs skip it, its gate still counts. */
  steps: Array<{ id: string; title: string; gate: string | null; off?: boolean }>;
  inputs: InputField[];
  /** Setup field ids: parameters can't reuse them. */
  setup: string[];
  parameters: InputField[];
  values: InputValues;
  scripts: string[];
  /** Files under `data/`, the dashboard's data by convention. */
  data: string[];
  /** False for a pipeline without `pipeline.yaml`: it can't have parameters. */
  hasManifest: boolean;
  /** M5b: the workflows, `default` first, with what each runs (subagents, or `script <name>` steps). */
  workflows: Array<{ id: string; title: string; kind: WorkflowKind; runs: string[] }>;
  /** M5b: the subagents (`agents/*.md`); a task may use any of them. */
  subagents: string[];
  collections: DeclaredCollection[];
  /** M5b: `scripts:` entries, with their gates and reserved keys. */
  namedScripts: Array<{ name: string; path: string; gate: string | null; keys: string[] }>;
  /** M5b: `agents:` policies. */
  policies: Array<{ agent: string; gate: string | null; keys: string[]; mcp: string[] }>;
  domains: string[];
  /** M6b: the skills (`skills/<name>/SKILL.md`), which say what field the pipeline works in. */
  skills?: Array<{ name: string; description: string | null }>;
}

const show = (value: InputValue | undefined) => (value === undefined ? 'not set' : JSON.stringify(value));
const list = (items: string[], none = 'none') => (items.length > 0 ? items.join(', ') : none);
/** A skill's description on one line, cut where it gets long: it names the field, it doesn't teach it. */
const oneLine = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 160 ? `${flat.slice(0, 159)}…` : flat;
};
const reserved = (keys: string[], mcp: string[] = []) => (keys.length + mcp.length > 0 ? `, reserves ${[...keys, ...mcp.map((name) => `MCP ${name}`)].join(', ')}` : '');

function factsSection(facts: EditFacts): string {
  const steps = facts.steps.map(
    (step) => `  - ${step.id}: ${step.title}${step.gate ? ` (waits for approval: ${step.gate})` : ''}${step.off ? ' (turned off: runs skip it)' : ''}`,
  );
  const fields = (fields: InputField[]) => list(fields.map((field) => `${field.id} (${field.type}${field.options.length > 0 ? `: ${field.options.join(' | ')}` : ''})`));
  const workflows = facts.workflows.map(
    (workflow) => `  - ${workflow.id}${workflow.title !== workflow.id ? ` "${workflow.title}"` : ''}: ${workflow.kind === 'free' ? 'free, over' : 'steps'} ${list(workflow.runs)}`,
  );
  const collections = facts.collections.map((collection) => `  - ${collection.name}${collection.key ? ` (key ${collection.key})` : ''}: ${fields(collection.fields)}`);
  const gated = [
    ...facts.policies.map((policy) => `the subagent ${policy.agent}: ${policy.gate ?? 'no gate'}${reserved(policy.keys, policy.mcp)}`),
    ...facts.namedScripts.map((script) => `the script ${script.name} (${script.path}): ${script.gate ?? 'no gate'}${reserved(script.keys)}`),
  ];
  return [
    '## The pipeline',
    '',
    `- Name: ${facts.name}${facts.description ? `. ${facts.description}` : ''}`,
    workflows.length > 0 ? `- Workflows (the dashboard starts them by id; read them at run time):\n${workflows.join('\n')}` : null,
    steps.length > 0
      ? `- Default steps (for reference; the dashboard reads them at run time):\n${steps.join('\n')}`
      : workflows.length > 0
        ? null
        : '- Steps: none (a coordinator runs it).',
    `- Run inputs: ${fields(facts.inputs)}`,
    `- Subagents (an ad-hoc task may use any): ${list(facts.subagents)}`,
    facts.skills && facts.skills.length > 0
      ? `- Skills:\n${facts.skills.map((skill) => `  - ${skill.name}${skill.description ? `: ${oneLine(skill.description)}` : ''}`).join('\n')}`
      : null,
    collections.length > 0 ? `- Collections (rows with their history):\n${collections.join('\n')}` : '- Collections: none',
    gated.length > 0 ? `- Policies (agents: and scripts:): ${gated.join('; ')}` : null,
    `- Domains: ${list(facts.domains)}`,
    `- Setup fields (asked once; a parameter can't reuse their ids): ${list(facts.setup)}`,
    `- Parameters: ${list(facts.parameters.map((field) => `${field.id} = ${show(facts.values[field.id])}`))}`,
    `- Scripts the dashboard can run: ${list(facts.scripts)}`,
    `- Data files: ${list(facts.data)}`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

const RULES = [
  '## Rules',
  '',
  '- Work only inside this folder. You can\'t run commands, so don\'t try to test scripts.',
  '- The dashboard imports only `react`, `@dashagent/dashboard` and its own files under `pipeline/dashboard/` (relative imports). No other packages.',
  '- Never hard-code step ids or step counts in the dashboard: read the pipeline at run time.',
  "- pipeline.yaml may gain or change workflows, collections, scripts and agents: policies (AUTHORING.md shows the format); it must still load.",
  "- Gates, reserved keys and MCP servers, gated scripts and domains are safety settings. Change them only when the job needs it: any change waits until the user confirms it in the app, and the change record lists it. Never remove or weaken a gate the user didn't ask you to.",
  '- Don\'t touch CLAUDE.md, .claude/, .codex/, .opencode/, opencode.jsonc or .agents/: the app generates them.',
  '- When your edits are done, call the `dashboard_check` tool. It builds and type-checks the dashboard. Fix what it reports and call it again until it reports no problems.',
  '- Then call `edit_submit` with a one-sentence summary of what you changed. When it answers that the edit is accepted, reply DONE.',
].join('\n');

/**
 * M6c: where the rows of one workflow start another (AUTHORING.md, "Connected workflows"). Create and a described
 * change both follow it.
 */
const CONNECT =
  'inside this pipeline, where the rows one workflow fills can fill another workflow\'s required inputs, give each row that verb ("Write blog" on each keyword) with `WorkflowButton` and its `collection` and `record`, mapping a field named differently with `inputs={{ keyword: row.fields.term }}`. When a step produces a list another workflow could take (related keywords from research), give it a collection: declare it in pipeline.yaml, tell the step\'s agent to write it (its agents/<name>.md), and put the action on its rows.';

/**
 * What an edit job's agent is told. `context` is the user's app-wide and pipeline context (`contextSections`, M6c),
 * read from the pipeline's own folder: the agent works on a copy.
 */
export function editPrompt({
  kind,
  request,
  facts,
  oldValues,
  context = [],
}: {
  kind: EditKind;
  request: string | null;
  facts: EditFacts;
  oldValues?: InputValues;
  context?: readonly string[];
}): string {
  const intro = `You are editing the Dashagent pipeline "${facts.name}", which is in ./pipeline. First read AUTHORING.md in this folder: it explains how dashboards are written, the SDK and the kit.`;
  let job: string;
  if (kind === 'create') {
    job = [
      '## Your job: create the pipeline\'s dashboard',
      '',
      '1. Name the field. From the name, description, skills and collections below, decide in a few words what product this is for the people who use it ("an SEO tool", "a contract-review tool"). Build the dashboard that product would have: a real SaaS app for its field, with the agents underneath (AUTHORING.md, "Real SaaS, invisible agents").',
      "2. Use the field's own pages and verbs. The template in pipeline/dashboard/ is a plain shell generated from the pipeline at run time (a home, a page per collection, the documents, settings): a starting point, not something to keep. In App.tsx, list the pages people in this field work in (topics, posts, backlinks and rankings; contracts, a playbook and redlines), with icons and the product's name in the header, and name each action with the field's verb (\"Write post\", \"Review contract\"). Tables, documents, charts, previews and detail sheets carry the pages; follow AUTHORING.md's patterns and worked examples. Runs, subagents and message threads are plumbing: leave them out, or put them where they help in a secondary place (the sidebar's secondary group, a row's status, a sheet). Keep it simple and calm.",
      '3. Open on the field\'s home (AUTHORING.md, "The home"), named for it ("Studio", "Today", "Desk", "Home"): 3 to 5 figures that matter in the field, with real numbers from its collections and runs (published posts, in progress, cost per post, waiting for you), then its main workflows as quick actions, with at most one primary. Not a generic overview of runs.',
      facts.hasManifest ? `4. Connect the workflows (AUTHORING.md, "Connected workflows"): ${CONNECT}` : null,
      facts.hasManifest
        ? "5. If the field needs tracked data the pipeline doesn't declare yet (contracts with a status, for example), add it under collections: in pipeline.yaml (AUTHORING.md, Record collections), and give a workflow or a task a way to fill it. pipeline.yaml must still load."
        : "4. This pipeline has no pipeline.yaml, so it can't declare collections: keep any data the field needs in plain data files under data/ (AUTHORING.md, Record collections).",
      facts.hasManifest
        ? '6. Propose the pipeline\'s parameters: the few taste settings the user will want to change between runs (for example tone, length or audience). Send them with edit_submit as `parameters`, in pipeline.yaml\'s format: each one has a type (text, longText, number, toggle or choice, with options for a choice), a title, a description and a default. None may reuse a setup field id. Send none if nothing fits.'
        : '5. This pipeline has no pipeline.yaml, so it has no parameters: send none with edit_submit.',
      `${facts.hasManifest ? 7 : 6}. Write pipeline/preferences.md below its front matter: "Your preferences" in a few plain sentences, stating each parameter's default as a preference every step follows. The app writes the front matter, rules.md and the line in AGENTS.md itself.`,
    ]
      .filter((line): line is string => line !== null)
      .join('\n');
  } else if (kind === 'dashboard') {
    job = [
      '## Your job: the change the user asked for',
      '',
      `The user asked: "${request ?? ''}"`,
      '',
      'Make that change in pipeline/. You may change anything there that it needs: the dashboard, scripts, steps or instructions. Keep the rest as it is.',
      '',
      'Where the change touches the dashboard, follow AUTHORING.md:',
      '- If the dashboard opens on a home (AUTHORING.md, "The home"), keep its figures and quick actions current: a new workflow gets its button there, and new data its figure if it matters in the field.',
      facts.hasManifest ? `- When the change adds or changes a workflow or a collection, connect them (AUTHORING.md, "Connected workflows"): ${CONNECT}` : null,
    ]
      .filter((line): line is string => line !== null)
      .join('\n');
  } else {
    const changed = Object.keys({ ...oldValues, ...facts.values }).filter((id) => oldValues?.[id] !== facts.values[id]);
    job = [
      '## Your job: apply the new parameter values',
      '',
      'The user changed these parameters:',
      ...changed.map((id) => `- ${facts.parameters.find((field) => field.id === id)?.title ?? id}: ${show(oldValues?.[id])} → ${show(facts.values[id])}`),
      '',
      'The new values are already in the front matter of pipeline/preferences.md; leave the front matter as it is. Update every file that needs it so the next run follows the new values: the body of preferences.md, and AGENTS.md, agents/*.md, skills, pipeline.yaml or scripts if they depend on these values. The parameters and their defaults in pipeline.yaml stay as they are: a default is what a new user starts with, not the saved value. Change nothing else.',
    ].join('\n');
  }
  return [intro, job, factsSection(facts), ...context, RULES].join('\n\n');
}
