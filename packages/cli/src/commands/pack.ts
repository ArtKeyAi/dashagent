import type { Command } from '../command';
import { EXIT } from '../output';
import { notBuilt } from './stub';

export const packCommand: Command = {
  name: 'pack',
  summary: 'Validate, then write the suite as one .dsuite file, the way the app exports it (no data, no context).',
  usage: 'dashagent pack [folder] [--out <file-or-folder>]',
  details: "Uses the app's own packer: every file's hash, literal secrets refused, no data files and no .dashagent/context. Errors from validate stop it.",
  flags: { out: { type: 'string', value: '<path>', description: 'The file, or a folder for <name>-<version>.dsuite. Default: the project folder.' } },
  output: { file: 'The .dsuite written, absolute.', bytes: 'Its size.', files: 'How many files it holds.', problems: 'What stopped it, as in validate.' },
  exits: { [EXIT.ok]: 'Written.', [EXIT.problems]: 'Validate found errors, or the suite is too big; nothing written.' },
  run: notBuilt('pack'),
};
