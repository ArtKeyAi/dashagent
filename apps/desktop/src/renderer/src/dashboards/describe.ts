import type { BuildProblem, ChangeKind, EditJob, EditKind, PipelineChange } from '@dashagent/types';

/** How dashboards, edit jobs and changes read in the UI. Wording only: every fact comes from the API. */

const kinds: Record<EditKind, { change: string; working: string; done: string }> = {
  create: { change: 'Create pipeline', working: 'Creating the dashboard', done: 'Created the dashboard' },
  dashboard: { change: 'Dashboard change', working: 'Changing the dashboard', done: 'Changed the dashboard' },
  parameters: { change: 'Parameters', working: 'Applying your parameters', done: 'Applied your parameters' },
};

const otherKinds: Record<Exclude<ChangeKind, EditKind>, string> = {
  rule: 'New rule',
  consolidate: 'Rules tidied',
  rules: 'Rules edited',
  edit: 'Pipeline edit',
  chat: 'Chat edit',
  dashboardFiles: 'Dashboard edits',
  suggestion: 'Suggested update',
  retire: 'Old dashboard removed',
  context: 'Context',
};

export const changeKindLabel = (kind: ChangeKind) => (kind in kinds ? kinds[kind as EditKind].change : otherKinds[kind as Exclude<ChangeKind, EditKind>]);
export const jobWorkingLabel = (job: Pick<EditJob, 'kind'>) => kinds[job.kind].working;
export const jobDoneLabel = (job: Pick<EditJob, 'kind'>) => kinds[job.kind].done;

/** `file:line`, for a build problem. */
export const problemPlace = (problem: BuildProblem) => (problem.line === null ? problem.file : `${problem.file}:${problem.line}`);

/** The request "Ask the agent to fix it" sends: the problems, file and line first. */
export function fixRequest(problems: BuildProblem[]): string {
  const lines = problems.slice(0, 20).map((problem) => `- ${problemPlace(problem)}: ${problem.message}`);
  const more = problems.length > 20 ? `\n- and ${problems.length - 20} more` : '';
  return `The dashboard doesn't build. Fix these problems:\n${lines.join('\n')}${more}`.slice(0, 4000);
}

/**
 * The request "Ask the agent to fix it" sends for an error the running dashboard hit: the message, then the frames
 * that are the dashboard's own code (its compiled `app.js`). The runtime's frames (React, the kit) and the frame's
 * token mean nothing to the agent, so they're left out.
 */
export function runtimeFixRequest(error: { message: string; stack: string | null; componentStack: string | null }): string {
  const own = (text: string) =>
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /\/_app\/app\.js/.test(line))
      .map((line) => line.replace(/dashboard:\/\/[0-9a-f]+\/_app\/app\.js\?b=[0-9a-f]+/g, 'app.js'))
      .slice(0, 8);
  const parts = [`The dashboard hit an error while it ran. Find the cause in dashboard/ and fix it:\n${error.message}`];
  const components = error.componentStack ? own(error.componentStack) : [];
  if (components.length > 0) parts.push(`In these components, innermost first:\n${components.join('\n')}`);
  const calls = error.stack ? own(error.stack) : [];
  if (calls.length > 0) parts.push(`Called from (the compiled bundle, so line numbers don't match the source):\n${calls.join('\n')}`);
  return parts.join('\n\n').slice(0, 4000);
}

/** What Undo asks before it reverts a change. */
export function undoQuestion(change: PipelineChange): { title: string; body: string } {
  if (change.kind === 'create') {
    return {
      title: 'Undo Create pipeline?',
      body: 'The dashboard, its parameters, rules.md and preferences.md are removed, and the pipeline opens on its chat and action panel again.',
    };
  }
  if (change.kind === 'rule') {
    return {
      title: 'Undo this rule?',
      body: 'The rule comes out of rules.md, and any rule it merged away comes back. The other rules stay as they are.',
    };
  }
  const one = change.files.length === 1;
  return {
    title: 'Undo this change?',
    body: `${one ? '1 file goes back to how it was' : `${change.files.length} files go back to how they were`} before it. If something else changed ${one ? 'it' : 'them'} since, nothing is undone and the folder stays as it is.`,
  };
}

/**
 * A learned rule's notice: its bold lead and its text. The orchestrator's summary already starts with its own label
 * ("New rule: …", "Tidied the rules: …"), which then leads, so the label isn't said twice.
 */
export function ruleNotice(lead: string, summary: string | null): { lead: string; text: string } {
  const labelled = summary ? /^(New rule|Merged rule|Changed rule|Tidied the rules): ([\s\S]*)$/.exec(summary) : null;
  return labelled ? { lead: labelled[1] ?? lead, text: labelled[2] ?? '' } : { lead, text: summary ?? '' };
}
