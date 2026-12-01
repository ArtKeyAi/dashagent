import type { Command } from '../command';
import { SKILL_NAME } from '../names';
import { EXIT } from '../output';
import { notBuilt } from './stub';

export const skillCommand: Command = {
  name: 'skill',
  summary: `Add or update the "${SKILL_NAME}" skill in a project, for Claude Code, Codex, OpenCode and Antigravity.`,
  usage: 'dashagent skill add [folder]',
  details: `Writes .claude/skills/${SKILL_NAME}/ and .agents/skills/${SKILL_NAME}/ in the project: SKILL.md and its references (copies of this CLI's docs). Replaces an older copy. Writes no agent config and no MCP server.`,
  flags: {},
  output: { written: 'The files written, relative to the project.' },
  exits: { [EXIT.ok]: 'Written.', [EXIT.usage]: 'Not "skill add".' },
  run: notBuilt('skill'),
};
