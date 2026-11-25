import type { BuildProblem, EditJob, EditKind, PipelineChange } from '@dashagent/types';

/** How dashboards, edit jobs and changes read in the UI. Wording only: every fact comes from the API. */

const kinds: Record<EditKind, { change: string; working: string; done: string }> = {
  create: { change: 'Create pipeline', working: 'Creating the dashboard', done: 'Created the dashboard' },
  dashboard: { change: 'Dashboard change', working: 'Changing the dashboard', done: 'Changed the dashboard' },
  parameters: { change: 'Parameters', working: 'Applying your parameters', done: 'Applied your parameters' },
};

export const changeKindLabel = (kind: EditKind) => kinds[kind].change;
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

/** What Undo asks before it reverts a change. */
export function undoQuestion(change: PipelineChange): { title: string; body: string } {
  if (change.kind === 'create') {
    return {
      title: 'Undo Create pipeline?',
      body: 'The dashboard, its parameters, rules.md and preferences.md are removed, and the pipeline opens on its chat and action panel again.',
    };
  }
  const files = change.files.length === 1 ? '1 file goes' : `${change.files.length} files go`;
  return {
    title: 'Undo this change?',
    body: `${files} back to how they were before it. If something else changed them since, nothing is undone and the folder stays as it is.`,
  };
}
