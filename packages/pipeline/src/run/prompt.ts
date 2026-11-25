import type { InputField, InputValue, InputValues, SkillInfo } from '@dashagent/types';
import type { AgentFile, Pipeline, PipelineStep } from '../load';
import { appFileSections, type AppFiles } from './app-files';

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
  /** `rules.md` and `preferences.md` (M5). */
  appFiles?: AppFiles;
}): string {
  const { pipeline, runner, step, agent, position, inputs, fields, earlier, extra, setup = {}, appFiles } = options;
  const where = position ? `step ${position.index} of ${position.total}, "${step.id}"` : `the step "${step.id}"`;
  const sections = [
    `You are running ${where} of the pipeline "${pipeline.name}". Work only inside the current folder.`,
  ];
  if (pipeline.rules && !rulesAreCoordinator(pipeline, runner)) sections.push(`## Pipeline rules\n\n${pipeline.rules.trim()}`);
  sections.push(...appFileSections(appFiles, pipeline.declares.parameters));
  sections.push(`## Your instructions\n\n${agent.body}`);
  if (extra?.trim()) sections.push(`## From the coordinator\n\n${extra.trim()}`);
  sections.push(...pipelineSections(pipeline, setup));
  sections.push(`## Inputs\n\n${formatInputs(fields, inputs)}`);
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
  /** `rules.md` and `preferences.md` (M5). */
  appFiles?: AppFiles;
}): string {
  const { pipeline, inputs, fields, done, setup = {}, appFiles } = options;
  const lead = pipeline.coordinator ? pipeline.agents.find((agent) => agent.name === pipeline.coordinator) : null;
  const sections = [`You coordinate the pipeline "${pipeline.name}". Work only inside the current folder.`];
  if (lead) {
    if (pipeline.rules) sections.push(`## Pipeline rules\n\n${pipeline.rules.trim()}`);
    sections.push(`## Your instructions\n\n${lead.body}`);
  } else if (pipeline.rules) {
    sections.push(`## Your instructions\n\n${pipeline.rules.trim()}`);
  }
  sections.push(...appFileSections(appFiles, pipeline.declares.parameters));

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
  sections.push(...pipelineSections(pipeline, setup));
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
  appFiles?: AppFiles;
}): string {
  const { pipeline, task, setup = {}, appFiles } = options;
  const sections = [`You are doing a one-off task for the pipeline "${pipeline.name}". Work only inside the current folder.`];
  if (pipeline.rules) sections.push(`## Pipeline rules\n\n${pipeline.rules.trim()}`);
  sections.push(...appFileSections(appFiles, pipeline.declares.parameters));
  sections.push(...pipelineSections(pipeline, setup));
  sections.push(`## Your task: ${task.title.trim()}\n\n${task.prompt.trim()}`);
  sections.push(`## Finish\n\n${FINISH.replace("couldn't do the step", "couldn't do the task")}`);
  return sections.join('\n\n');
}

/** The skills index. Every agent reads a skill's file itself, so all of them get skills the same way. Null when there are none. */
export function skillsSection(skills: SkillInfo[]): string | null {
  if (skills.length === 0) return null;
  const lines = skills.map((skill) => `- ${skill.name}${skill.description ? `: ${skill.description}` : ''} (${skill.path})`);
  return `## Skills\n\nRead a skill's SKILL.md when the work needs it.\n\n${lines.join('\n')}`;
}

/** The pipeline's setup answers (asked once, at onboarding), with defaults filled in. Null when there are none. */
export function setupSection(fields: InputField[], values: InputValues): string | null {
  const lines = fields.flatMap((field) => {
    const value = values[field.id] ?? field.default;
    return value === null || value === undefined || value === '' ? [] : [formatValue(field.title, value)];
  });
  return lines.length > 0 ? `## Setup\n\n${lines.join('\n')}` : null;
}

function pipelineSections(pipeline: Pipeline, setup: InputValues): string[] {
  return [skillsSection(pipeline.declares.skills), setupSection(pipeline.declares.setup, setup)].filter(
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
