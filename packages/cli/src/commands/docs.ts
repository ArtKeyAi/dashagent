import type { Command } from '../command';
import { EXIT } from '../output';
import { notBuilt } from './stub';

export const docsCommand: Command = {
  name: 'docs',
  summary: 'Print the developer docs: everything in one file, or one topic.',
  usage: 'dashagent docs [topic] [--path]',
  details:
    'Topics: reference (suite.yaml), authoring (the dashboard SDK and kit), guide (your first suite), cli (these commands), dev-log (the log format), agents (how a coding agent works with the kit), examples (the worked examples). Without a topic: llms-full.txt, all of them in one file.',
  flags: { path: { type: 'boolean', description: "Print the file's path instead of its text." } },
  output: { topic: 'The topic, or "all".', path: 'The file, absolute.', text: 'Its text (left out with --path).' },
  exits: { [EXIT.ok]: 'Printed.', [EXIT.usage]: 'No such topic.' },
  run: notBuilt('docs'),
};
