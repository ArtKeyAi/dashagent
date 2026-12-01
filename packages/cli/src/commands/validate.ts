import type { Command } from '../command';
import { EXIT } from '../output';
import { notBuilt } from './stub';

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
  run: notBuilt('validate'),
};
