import type { Command } from '../command';
import { EXIT, type CommandResult } from '../output';
import { problemLine, type Problem } from '../problems';
import { findProject } from '../project';
import { counts, validateSuite, type ValidateReport } from '../validate';

export const validateCommand: Command = {
  name: 'validate',
  summary: 'Check the suite the way the app will: suite.yaml, files, actions, gates and keys, secrets, the dashboard and the package.',
  usage: 'dashagent validate [folder] [--no-dashboard]',
  details:
    "Runs every check the app would refuse or warn about, plus the dashboard's type check and build with the app's own compiler and declarations. Each problem has the file and line, what's wrong in plain words, and the fix. Green means the app imports and builds it. Writes only under .dashagent-dev/.",
  flags: {
    'no-dashboard': { type: 'boolean', description: "Skip the dashboard's type check and build (faster while editing suite.yaml)." },
  },
  output: {
    suite: "{ name, version, folder } of the suite checked; name and version are null when suite.yaml doesn't load.",
    problems:
      'Every finding: { severity: "error"|"warning", check, file, line, column, message, fix }. check is one of manifest, files, actions, safety, secrets, types, build, styles, package.',
    counts: '{ errors, warnings }.',
  },
  exits: {
    [EXIT.ok]: 'No errors (warnings may remain).',
    [EXIT.problems]: 'At least one error.',
    [EXIT.environment]: 'No suite found, or the type checker is missing.',
  },
  async run({ positionals, flags, cwd }) {
    const project = findProject(cwd, positionals[0]);
    const report = await validateSuite(project, { dashboard: !flags['no-dashboard'] });
    return validateResult(report);
  },
};

/** The validate answer. */
export function validateResult(report: ValidateReport): CommandResult {
  const total = counts(report.problems);
  return {
    code: total.errors > 0 ? EXIT.problems : EXIT.ok,
    data: { suite: report.suite, problems: report.problems, counts: total },
    text: problemsText(report.suite, report.problems),
  };
}

/** The findings as text, one per line, under a count. Pack and publish print it when validate stops them. */
export function problemsText(suite: ValidateReport['suite'], problems: Problem[]): string {
  const total = counts(problems);
  const name = suite.name ? `${suite.name}${suite.version ? ` ${suite.version}` : ''}` : 'The suite';
  const head =
    problems.length === 0
      ? `${name}: no problems. The app imports and builds it.`
      : `${name}: ${plural(total.errors, 'error')}, ${plural(total.warnings, 'warning')}.`;
  return [head, ...problems.map(problemLine), `(${suite.folder})`].join('\n');
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
