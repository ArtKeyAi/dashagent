import type { InputField, InputValue, InputValues, RecordFields, SkillInfo } from '@dashagent/types';
import type { AgentFile, Pipeline, PipelineStep } from '../load';
import { appFileSections, type AppFiles } from './app-files';
import { contextSections, type PromptContext } from './context';

export * from './app-files';

/**
 * The prompts the runner sends. They carry the pipeline's rules, the instructions, the inputs and the earlier
 * results themselves, so no agent has to find or load `AGENTS.md` on its own.
 */

export interface EarlierStep {
  id: string;
  ok: boolean;
  summary: string | null;
  outputs: string[];
}

/** The data row a run was started from (M5b), with its fields when the run started; null fields when it's gone. */
export interface DataRow {
  collection: string;
  id: string;
  fields: RecordFields | null;
}

/** A message in a task's thread (M5b), as the prompts show it. */
export interface ThreadMessage {
  from: string;
  to: string;
  text: string;
}

/**
 * Another run of the same pipeline that is active at the same time (decision 2 after M5b): runs may overlap, so each
 * run's agents hear what the others are doing. Gathered by the runner, best-effort.
 */
export interface OtherRun {
  number: number;
  /** What it runs, for example `the task "Ship a post"` or `the workflow "Write a post"`. */
  what: string;
  /** The subagents or steps working right now. */
  working: string[];
  /** True while it waits for the user's approval. */
  waiting: boolean;
  /** Files it changed so far, as far as the app can tell: its finished steps' outputs and the edits its agents reported. */
  files: string[];
  /** Collections it wrote records to. */
  collections: string[];
}

/** The note shows at most this many runs, and this many names in each list, so it stays near 15 lines. */
const OTHER_RUNS_SHOWN = 10;
const NAMES_SHOWN = 5;

const oneLine = (text: string, limit = 120) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
};
const listOf = (names: string[]) => {
  const shown = names.slice(0, NAMES_SHOWN).map((name) => oneLine(name, 100));
  return names.length > NAMES_SHOWN ? `${shown.join(', ')} and ${names.length - NAMES_SHOWN} more` : shown.join(', ');
};

/**
 * A short note about the other active runs of the pipeline, for every agent prompt in a run: what each runs, who is
 * working now, and the files and collections it has touched so far. Null when no other run is active.
 */
export function otherRunsNote(others: OtherRun[]): string | null {
  if (others.length === 0) return null;
  const sorted = [...others].sort((a, b) => a.number - b.number);
  const lines = sorted.slice(0, OTHER_RUNS_SHOWN).map((run) => {
    const now = run.working.length > 0 ? `${listOf(run.working)} working now` : run.waiting ? 'waiting for approval' : 'between turns';
    const files = run.files.length > 0 ? `Files so far: ${listOf(run.files)}.` : 'No file changes reported yet.';
    const records = run.collections.length > 0 ? ` Records in: ${listOf(run.collections)}.` : '';
    return `- Run ${run.number}, ${oneLine(run.what)}: ${now}. ${files}${records}`;
  });
  if (sorted.length > OTHER_RUNS_SHOWN) lines.push(`- And ${sorted.length - OTHER_RUNS_SHOWN} more runs.`);
  return [
    '## Other runs working now',
    '',
    "Other runs of this pipeline are going at the same time as yours. Avoid editing files another run is working on; if you need to coordinate with one, do it through the records. File lists are best-effort: the app sees only finished steps' outputs and the edits agents report.",
    '',
    ...lines,
  ].join('\n');
}

/** The note as a prompt section list: empty when no other run is active. */
const othersSection = (others: OtherRun[] | undefined) => {
  const note = otherRunsNote(others ?? []);
  return note ? [note] : [];
};

const FINISH = [
  'End your reply with one line, exactly in this form:',
  'RESULT: ok - <one-line summary of what you did>',
  "If you couldn't do the step, end with: RESULT: failed - <the reason>",
].join('\n');

/** True when `AGENTS.md` is the coordinator's own instructions, so steps don't get it as rules. */
export function rulesAreCoordinator(pipeline: Pipeline, runner: 'steps' | 'coordinator'): boolean {
  return runner === 'coordinator' && pipeline.coordinator === null;
}

export function stepPrompt(options: {
  pipeline: Pipeline;
  runner: 'steps' | 'coordinator';
  step: Pick<PipelineStep, 'id' | 'outputs'>;
  agent: AgentFile;
  /** 1-based, with the total; null in coordinator mode, where the total isn't known. */
  position: { index: number; total: number } | null;
  inputs: InputValues;
  fields: InputField[];
  earlier: EarlierStep[];
  /** Extra instructions from the coordinator. */
  extra?: string | null;
  /** The pipeline's setup answers. */
  setup?: InputValues;
  /** Requirements the user set to "Run without it", by name: the Setup section says they aren't connected. */
  skipped?: string[];
  /** `rules.md` and `preferences.md` (M5). */
  appFiles?: AppFiles;
  /** M6c: the app-wide, pipeline and step context (`readPromptContext`). */
  context?: PromptContext | null;
  /** The data row the run was started from (M5b). */
  row?: DataRow | null;
  /** The pipeline's other active runs, right now. */
  otherRuns?: OtherRun[];
}): string {
  const { pipeline, runner, step, agent, position, inputs, fields, earlier, extra, setup = {}, skipped, appFiles, context, row, otherRuns } = options;
  const where = position ? `step ${position.index} of ${position.total}, "${step.id}"` : `the step "${step.id}"`;
  const sections = [
    `You are running ${where} of the pipeline "${pipeline.name}". Work only inside the current folder.`,
    ...othersSection(otherRuns),
  ];
  if (pipeline.rules && !rulesAreCoordinator(pipeline, runner)) sections.push(`## Pipeline rules\n\n${pipeline.rules.trim()}`);
  sections.push(...appFileSections(appFiles, pipeline.declares.parameters));
  sections.push(...contextSections(context, agent.name));
  sections.push(`## Your instructions\n\n${agent.body}`);
  if (extra?.trim()) sections.push(`## From the coordinator\n\n${extra.trim()}`);
  sections.push(...pipelineSections(pipeline, setup, skipped));
  sections.push(`## Inputs\n\n${formatInputs(fields, inputs)}`);
  if (row) sections.push(rowSection(row));
  if (earlier.length > 0) sections.push(`## Earlier steps\n\n${formatEarlier(earlier)}`);
  const outputs = step.outputs.length > 0 ? `Write these files: ${step.outputs.join(', ')}.\n` : '';
  sections.push(`## Finish\n\n${outputs}${FINISH}`);
  return sections.join('\n\n');
}

export function coordinatorPrompt(options: {
  pipeline: Pipeline;
  inputs: InputValues;
  fields: InputField[];
  /** Steps already done in this run (a resumed run): the coordinator must not run them again. */
  done: EarlierStep[];
  /** The pipeline's setup answers. */
  setup?: InputValues;
  /** Requirements the user set to "Run without it", by name: the Setup section says they aren't connected. */
  skipped?: string[];
  /** `rules.md` and `preferences.md` (M5). */
  appFiles?: AppFiles;
  /** M6c: the app-wide, pipeline and step context (`readPromptContext`). */
  context?: PromptContext | null;
  /** The pipeline's other active runs, right now. */
  otherRuns?: OtherRun[];
}): string {
  const { pipeline, inputs, fields, done, setup = {}, skipped, appFiles, context, otherRuns } = options;
  const lead = pipeline.coordinator ? pipeline.agents.find((agent) => agent.name === pipeline.coordinator) : null;
  const sections = [`You coordinate the pipeline "${pipeline.name}". Work only inside the current folder.`, ...othersSection(otherRuns)];
  if (lead) {
    if (pipeline.rules) sections.push(`## Pipeline rules\n\n${pipeline.rules.trim()}`);
    sections.push(`## Your instructions\n\n${lead.body}`);
  } else if (pipeline.rules) {
    sections.push(`## Your instructions\n\n${pipeline.rules.trim()}`);
  }
  sections.push(...appFileSections(appFiles, pipeline.declares.parameters));
  sections.push(...contextSections(context, null));

  const stepAgents = pipeline.agents.filter((agent) => agent.name !== pipeline.coordinator);
  sections.push(
    `## Step agents\n\n${stepAgents.map((agent) => `- ${agent.name}: ${agent.description ?? 'no description'}`).join('\n')}`,
  );
  if (pipeline.steps.length > 0) {
    const plan = pipeline.steps.map((step, index) => {
      const gate = step.gate ? ` (waits for approval: ${step.gate.kind})` : '';
      return `${index + 1}. ${step.id}${step.id === step.agent ? '' : ` (agent ${step.agent})`}${gate}`;
    });
    sections.push(`## Plan\n\n${plan.join('\n')}`);
  }
  sections.push(
    [
      '## How to run steps',
      '',
      'Run every step with the app\'s `run_step` tool: give the agent\'s name, and extra instructions if the step needs them. Each step runs as a fresh agent and returns its result. Don\'t do a step\'s work yourself, and don\'t use your own subagents for steps.',
      'Before anything that spends money, publishes, sends or deletes, and the pipeline has no gate for it, call `ask_approval` with a short title, the kind and the cost if you know it. Go on only if it is approved.',
      'A tool may answer that it is still running or still waiting (for a step, or for the user). Then call it again with the same arguments, and keep doing so until it gives a result. A step that already ran returns its saved result; to run it once more, pass `again: true`.',
    ].join('\n'),
  );
  sections.push(...pipelineSections(pipeline, setup, skipped));
  sections.push(`## Inputs\n\n${formatInputs(fields, inputs)}`);
  if (done.length > 0) {
    sections.push(`## Already done in this run\n\n${formatEarlier(done)}\n\nDon't run these steps again.`);
  }
  sections.push(`## Finish\n\n${FINISH.replace('what you did', 'what the run produced')}`);
  return sections.join('\n\n');
}

/**
 * A one-off task (M5 `runs.task`): the pipeline's whole context (`AGENTS.md`, learned rules, preferences, skills,
 * setup), then the task. Pure, so a later task run by a coordinator can reuse it.
 */
export function taskPrompt(options: {
  pipeline: Pipeline;
  task: { title: string; prompt: string };
  setup?: InputValues;
  /** Requirements the user set to "Run without it", by name: the Setup section says they aren't connected. */
  skipped?: string[];
  appFiles?: AppFiles;
  /** M6c: the app-wide, pipeline and step context (`readPromptContext`). */
  context?: PromptContext | null;
  /** M5b: the task's free inputs and the data row it was started from. */
  inputs?: InputValues;
  row?: DataRow | null;
  /** The pipeline's other active runs, right now. */
  otherRuns?: OtherRun[];
}): string {
  const { pipeline, task, setup = {}, skipped, appFiles, context, inputs = {}, row, otherRuns } = options;
  const sections = [`You are doing a one-off task for the pipeline "${pipeline.name}". Work only inside the current folder.`, ...othersSection(otherRuns)];
  if (pipeline.rules) sections.push(`## Pipeline rules\n\n${pipeline.rules.trim()}`);
  sections.push(...appFileSections(appFiles, pipeline.declares.parameters));
  sections.push(...contextSections(context, null));
  sections.push(...pipelineSections(pipeline, setup, skipped));
  if (Object.keys(inputs).length > 0) sections.push(`## Inputs\n\n${formatInputs([], inputs)}`);
  if (row) sections.push(rowSection(row));
  sections.push(`## Your task: ${task.title.trim()}\n\n${task.prompt.trim()}`);
  sections.push(`## Finish\n\n${FINISH.replace("couldn't do the step", "couldn't do the task")}`);
  return sections.join('\n\n');
}

/** The longest a message may be in a prompt, and the most of a thread a prompt carries (the newest is kept). */
const MESSAGE_LIMIT = 8_000;
const THREAD_LIMIT = 40_000;

export interface OrchestratorAgent {
  name: string;
  description: string | null;
  /** The kind of approval it waits for before its first turn, if any. */
  gate: string | null;
}

/**
 * The orchestrator of a task or a free workflow (M5b): the pipeline's context, the instruction, the subagents it may
 * message and the rules. Subagents work only through `message_agent`, and gated actions happen only through the gated
 * subagents and scripts. A resumed run also carries the messages and the subagent turns so far.
 */
export function orchestratorPrompt(options: {
  pipeline: Pipeline;
  title: string;
  instruction: string;
  agents: OrchestratorAgent[];
  inputs: InputValues;
  fields: InputField[];
  row?: DataRow | null;
  turns: { used: number; limit: number };
  /** Named scripts it may run, with their gates. */
  scripts: Array<{ name: string; title: string; gate: string | null }>;
  /** A resumed run: what happened before it stopped. */
  resume?: { messages: ThreadMessage[]; done: EarlierStep[] } | null;
  setup?: InputValues;
  /** Requirements the user set to "Run without it", by name: the Setup section says they aren't connected. */
  skipped?: string[];
  appFiles?: AppFiles;
  /** M6c: the app-wide, pipeline and step context (`readPromptContext`). */
  context?: PromptContext | null;
  /** The pipeline's other active runs, right now. */
  otherRuns?: OtherRun[];
}): string {
  const { pipeline, title, instruction, agents, inputs, fields, row, turns, scripts, resume, setup = {}, skipped, appFiles, context, otherRuns } = options;
  const sections = [`You are the orchestrator of a task for the pipeline "${pipeline.name}". Work only inside the current folder.`, ...othersSection(otherRuns)];
  if (pipeline.rules) sections.push(`## Pipeline rules\n\n${pipeline.rules.trim()}`);
  sections.push(...appFileSections(appFiles, pipeline.declares.parameters));
  sections.push(...contextSections(context, null));
  sections.push(`## Your task: ${title.trim()}\n\n${instruction.trim()}`);
  const gated = (gate: string | null) => (gate ? ` (the user approves it before it runs: ${gate})` : '');
  sections.push(`## Subagents\n\n${agents.map((agent) => `- ${agent.name}: ${agent.description ?? 'no description'}${gated(agent.gate)}`).join('\n')}`);
  const how = [
    '## How to work',
    '',
    "Your subagents do the work. Send one a message with the app's `message_agent` tool: `agent` is its name and `message` is what you want from it. Each message is a fresh turn of that subagent, which sees its own earlier messages in this run, and the tool returns its reply.",
    "Subagents can't reach each other. To pass something from one to another, put it in your message to the other. You may message several subagents at the same time.",
    `You have ${turns.limit} subagent turns in all, and ${turns.used} are used. When \`message_agent\` says the limit is reached, finish, or say what is left for the user.`,
    'Publishing, sending, spending money and deleting happen only through the subagents and scripts the pipeline gates for them. Never do them yourself, with commands, files or any other tool.',
    "For those, message the gated subagent or run the gated script directly: the app asks the user before it runs, so don't call `ask_approval` for them. Call `ask_approval` (a short title and the kind) only before such an action that no gated subagent or script covers, and go on only if it is approved.",
    "Don't use your own subagent or task tools: use `message_agent`, so every turn is tracked.",
    'A tool may answer that a subagent or the user is still working or waiting. Then call it again with the same arguments, and keep doing so until it gives a result.',
  ];
  if (scripts.length > 0) {
    const list = scripts.map((script) => `${script.name} (${script.title})${gated(script.gate)}`).join(', ');
    how.push(`Run a pipeline script with \`run_script\`: \`script\` is its name or its path under scripts/ or bin/, and \`args\` its arguments. Named scripts: ${list}.`);
  }
  if (pipeline.collections.length > 0) {
    const names = pipeline.collections.map((collection) => collection.name).join(', ');
    how.push(`Read and change the pipeline's records with \`records_list\`, \`records_get\`, \`records_upsert\` and \`records_history\`. Collections: ${names}.`);
  }
  sections.push(how.join('\n'));
  sections.push(...pipelineSections(pipeline, setup, skipped));
  sections.push(`## Inputs\n\n${formatInputs(fields, inputs)}`);
  if (row) sections.push(rowSection(row));
  if (resume && (resume.messages.length > 0 || resume.done.length > 0)) {
    const parts = ['## Earlier in this run', '', "This run stopped and is now continuing. Don't repeat work that is done: carry on from where it stopped."];
    if (resume.messages.length > 0) parts.push('', '### Messages', '', formatThread(resume.messages, null));
    if (resume.done.length > 0) parts.push('', '### Subagent turns so far', '', formatEarlier(resume.done));
    sections.push(parts.join('\n'));
  }
  sections.push(`## Finish\n\n${FINISH.replace('what you did', 'what the task produced').replace("couldn't do the step", "couldn't do the task")}`);
  return sections.join('\n\n');
}

/**
 * One turn of a subagent in a task or a free workflow (M5b): its instructions, the pipeline's rules, the run's inputs
 * and data row, its own thread in this run, and the new message from the orchestrator.
 */
export function subagentPrompt(options: {
  pipeline: Pipeline;
  agent: AgentFile;
  inputs: InputValues;
  fields: InputField[];
  row?: DataRow | null;
  /** Messages to and from this subagent so far, oldest first. */
  thread: ThreadMessage[];
  message: string;
  /** Whether its session has the app's `run_script` and `records_*` tools. */
  tools?: { scripts: boolean; records: boolean };
  setup?: InputValues;
  /** Requirements the user set to "Run without it", by name: the Setup section says they aren't connected. */
  skipped?: string[];
  appFiles?: AppFiles;
  /** M6c: the app-wide, pipeline and step context (`readPromptContext`). */
  context?: PromptContext | null;
  /** The pipeline's other active runs, right now. */
  otherRuns?: OtherRun[];
}): string {
  const { pipeline, agent, inputs, fields, row, thread, message, tools, setup = {}, skipped, appFiles, context, otherRuns } = options;
  const sections = [
    `You are the subagent "${agent.name}" in a task of the pipeline "${pipeline.name}". Work only inside the current folder. An orchestrator sends you messages, and your reply goes back to it.`,
    ...othersSection(otherRuns),
  ];
  if (pipeline.rules) sections.push(`## Pipeline rules\n\n${pipeline.rules.trim()}`);
  sections.push(...appFileSections(appFiles, pipeline.declares.parameters));
  sections.push(...contextSections(context, agent.name));
  sections.push(`## Your instructions\n\n${agent.body}`);
  sections.push(...pipelineSections(pipeline, setup, skipped));
  sections.push(`## Inputs\n\n${formatInputs(fields, inputs)}`);
  if (row) sections.push(rowSection(row));
  const hints: string[] = [];
  if (tools?.scripts) hints.push("Run a pipeline script with the app's `run_script` tool. A gated script waits for the user.");
  if (tools?.records) hints.push("Read and change the pipeline's records with `records_list`, `records_get`, `records_upsert` and `records_history`.");
  if (hints.length > 0) sections.push(`## Tools\n\n${hints.join('\n')}`);
  if (thread.length > 0) sections.push(`## Your thread in this run\n\n${formatThread(thread, agent.name)}`);
  sections.push(`## The new message from the orchestrator\n\n${clip(message.trim(), MESSAGE_LIMIT)}`);
  sections.push(`## Finish\n\nReply to the orchestrator. ${FINISH.replace('what you did', 'your reply')}`);
  return sections.join('\n\n');
}

/** Messages as blocks, oldest first, keeping the newest when the thread is long. `self` reads as "you". */
function formatThread(messages: ThreadMessage[], self: string | null): string {
  const name = (who: string) => (who === self ? 'you' : who);
  const blocks: string[] = [];
  let size = 0;
  for (const message of [...messages].reverse()) {
    const block = `[${name(message.from)} → ${name(message.to)}]\n${clip(message.text.trim(), MESSAGE_LIMIT)}`;
    if (size + block.length > THREAD_LIMIT && blocks.length > 0) {
      blocks.push('[Earlier messages are left out.]');
      break;
    }
    blocks.push(block);
    size += block.length;
  }
  return blocks.reverse().join('\n\n');
}

const clip = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit)}\n[Cut here.]` : text);

/** The data row, field by field. */
function rowSection(row: DataRow): string {
  const head = `From the collection "${row.collection}", row "${row.id}"`;
  if (!row.fields) return `## Data row\n\n${head}. The row no longer exists.`;
  const lines = Object.entries(row.fields).flatMap(([field, value]) => (value === null ? [] : [formatValue(field, value)]));
  return `## Data row\n\n${head}:\n${lines.length > 0 ? lines.join('\n') : '(no fields set)'}`;
}

/** The skills index. Every agent reads a skill's file itself, so all of them get skills the same way. Null when there are none. */
export function skillsSection(skills: SkillInfo[]): string | null {
  if (skills.length === 0) return null;
  const lines = skills.map((skill) => `- ${skill.name}${skill.description ? `: ${skill.description}` : ''} (${skill.path})`);
  return `## Skills\n\nRead a skill's SKILL.md when the work needs it.\n\n${lines.join('\n')}`;
}

/**
 * The pipeline's setup answers (asked once, at onboarding), with defaults filled in, and what the user chose to run
 * without (`skipped`, by name). Null when there's neither.
 */
export function setupSection(fields: InputField[], values: InputValues, skipped: string[] = []): string | null {
  const lines = fields.flatMap((field) => {
    const value = values[field.id] ?? field.default;
    return value === null || value === undefined || value === '' ? [] : [formatValue(field.title, value)];
  });
  if (skipped.length > 0) lines.push(`Not connected (the user chose to run without it): ${skipped.join(', ')}`);
  return lines.length > 0 ? `## Setup\n\n${lines.join('\n')}` : null;
}

function pipelineSections(pipeline: Pipeline, setup: InputValues, skipped?: string[]): string[] {
  return [skillsSection(pipeline.declares.skills), setupSection(pipeline.declares.setup, setup, skipped)].filter(
    (section): section is string => section !== null,
  );
}

function formatInputs(fields: InputField[], inputs: InputValues): string {
  const lines = Object.entries(inputs).map(([id, value]) => formatValue(fields.find((field) => field.id === id)?.title ?? id, value));
  return lines.length > 0 ? lines.join('\n') : 'None.';
}

function formatValue(title: string, value: InputValue): string {
  const text = typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value);
  return text.includes('\n') ? `- ${title}:\n${indent(text)}` : `- ${title}: ${text}`;
}

function formatEarlier(steps: EarlierStep[]): string {
  return steps
    .map((step) => {
      const files = step.outputs.length > 0 ? ` (files: ${step.outputs.join(', ')})` : '';
      return `- ${step.id}: ${step.ok ? 'ok' : 'failed'}${step.summary ? ` - ${step.summary}` : ''}${files}`;
    })
    .join('\n');
}

const indent = (text: string) =>
  text
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');
