import type { Command } from '../command';
import { CLI_NAME, SKILL_NAME } from '../names';
import { CliError, EXIT } from '../output';
import { findProject } from '../project';
import { writeSkill } from '../skill';

export const skillCommand: Command = {
  name: 'skill',
  summary: `Add or update the "${SKILL_NAME}" skill in a project, for Claude Code, Codex, OpenCode and Antigravity.`,
  usage: 'dashagent skill add [folder]',
  details: `Writes .claude/skills/${SKILL_NAME}/ and .agents/skills/${SKILL_NAME}/ in the project: SKILL.md and its references (copies of this CLI's docs). Replaces an older copy. Writes no agent config and no MCP server.`,
  flags: {},
  output: { written: 'The files written, relative to the project.' },
  exits: { [EXIT.ok]: 'Written.', [EXIT.usage]: 'Not "skill add".' },
  async run({ positionals, cwd }) {
    const [action, folder] = positionals;
    if (action !== 'add') throw new CliError(EXIT.usage, action ? `"${CLI_NAME} skill ${action}" isn't a command.` : 'Say what to do with the skill.', `Run "${CLI_NAME} skill add [folder]".`);
    const project = findProject(cwd, folder);
    const written = writeSkill(project.root);
    return {
      code: EXIT.ok,
      data: { written },
      text: `Wrote the ${SKILL_NAME} skill in ${project.root}:\n${written.map((path) => `  ${path}`).join('\n')}`,
    };
  },
};
