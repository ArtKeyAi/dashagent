import type { Command } from '../command';
import { EXIT } from '../output';
import { notBuilt } from './stub';

export const newCommand: Command = {
  name: 'new',
  summary: 'Start a suite project: the developer files at the top, the AI Suite in suite/.',
  usage: 'dashagent new <folder> [--name <name>] [--example <name>] [--no-install] [--no-skill]',
  details:
    'Writes AGENTS.md and CLAUDE.md for the coding agent, the "dashagent-suite" skill in .claude/skills and .agents/skills, package.json, tsconfig.json, .vscode settings for suite.yaml completion, and a starting suite in suite/ (one collection, one quick action, one gated action, one workflow, a dashboard). Then runs npm install, unless --no-install. Refuses a folder that already has files.',
  flags: {
    name: { type: 'string', value: '<name>', description: "The suite's name, as people read it. Default: from the folder's name." },
    example: { type: 'string', value: '<name>', description: 'Start from a worked example instead: seo, sales, blog, sample or sample-coordinator.' },
    'no-install': { type: 'boolean', description: "Don't run npm install." },
    'no-skill': { type: 'boolean', description: "Don't write the skill into .claude/skills and .agents/skills." },
    cli: { type: 'string', value: '<spec>', description: "The devDependency spec for this CLI, such as file:../dashagent-0.1.0.tgz. Default: this CLI's version." },
  },
  output: {
    folder: 'The project folder, absolute.',
    suite: 'The suite folder inside it.',
    files: 'Every file written, relative to the project.',
    installed: 'Whether npm install ran and succeeded.',
    next: 'The commands to run next.',
  },
  exits: {
    [EXIT.ok]: 'Written.',
    [EXIT.usage]: 'No folder given, or an unknown example.',
    [EXIT.environment]: 'The folder has files, or npm install failed.',
  },
  run: notBuilt('new'),
};
