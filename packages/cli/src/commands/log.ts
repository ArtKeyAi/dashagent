import type { Command } from '../command';
import { EXIT } from '../output';
import { notBuilt } from './stub';

export const logCommand: Command = {
  name: 'log',
  summary: "Read the dev log (dashagent dev's, or the app's developer mode's), filtered.",
  usage: 'dashagent log [folder] [--app] [--type <type>]... [--since <time>] [--tail <n>] [--errors]',
  details: 'Each entry is one JSON object (dashagent docs dev-log). Prints the newest last.',
  flags: {
    app: { type: 'boolean', description: "Read the app's developer-mode log (app-log.jsonl) instead of dev's." },
    type: { type: 'string', multiple: true, value: '<type>', description: 'Only this type: build, reload, call, net, gate, action, run, error, console or pull. Repeat for more.' },
    since: { type: 'string', value: '<time>', description: 'Only entries after this ISO time, or this long ago (30s, 5m).' },
    tail: { type: 'string', value: '<n>', description: 'Only the last n entries. Default 50.' },
    errors: { type: 'boolean', description: 'Only what went wrong: errors, failed calls and actions, failed builds and refused requests.' },
  },
  output: { file: 'The log read, absolute.', entries: 'The entries, oldest first.' },
  exits: { [EXIT.ok]: 'Read (maybe nothing).', [EXIT.environment]: 'No log yet: run dashagent dev, or turn on developer mode in the app.' },
  run: notBuilt('log'),
};
