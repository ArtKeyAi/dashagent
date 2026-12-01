import type { Command } from '../command';
import { EXIT } from '../output';
import { notBuilt } from './stub';

export const runCommand: Command = {
  name: 'run',
  summary: "Run one of the suite's actions on the dev data, without a page.",
  usage: 'dashagent run <action> [folder] [--input <id>=<value>]... [--record <collection>/<id>] [--data demo|empty|worst]',
  details:
    "Runs a script action the way the app does (its args, inputs, keys and the DASHAGENT_RECORDS_* files) in the scratch copy, and prints its result and record changes. Keys are placeholders unless set in .dashagent-dev/keys.env. A gated action isn't run: start it from the dev page, where a person approves it. MCP actions run only in the app.",
  flags: {
    input: { type: 'string', multiple: true, value: '<id>=<value>', description: 'An input value; repeat for more.' },
    record: { type: 'string', value: '<collection>/<id>', description: 'The row the action runs on ({{record.*}} in its args).' },
    data: { type: 'string', value: '<choice>', description: 'demo, empty or worst, as in dev.' },
  },
  output: {
    action: "The action's name.",
    result: '{ ok, summary, output, error, exitCode, ms }.',
    records: 'The record changes it made: { collection, op, id }.',
  },
  exits: {
    [EXIT.ok]: 'The action succeeded.',
    [EXIT.problems]: 'The action failed (see result.error).',
    [EXIT.usage]: 'No such action, or a bad input.',
    [EXIT.waiting]: 'The action is gated: run it from the dev page, where a person approves it.',
  },
  run: notBuilt('run'),
};
