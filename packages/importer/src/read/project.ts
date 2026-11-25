import { note, type Bag } from './collect';
import { filesIn, keepFolders, readCodexAgent, readCommand, readMarkdownAgent, readSkill, skillFolders } from './parts';

/** An agent project: a folder or repo with Claude, Codex, OpenCode or Antigravity config and no plugin manifest. */
export async function readProject(bag: Bag): Promise<void> {
  for (const path of filesIn(bag, '.claude/agents', /\.md$/i, true)) await readMarkdownAgent(bag, path, 'claude');
  for (const path of filesIn(bag, '.codex/agents', /\.toml$/i, true)) await readCodexAgent(bag, path);
  for (const dir of ['.opencode/agents', '.opencode/agent', '.opencode/mode', '.opencode/modes']) {
    for (const path of filesIn(bag, dir, /\.md$/i, true)) await readMarkdownAgent(bag, path, 'opencode');
  }
  for (const path of filesIn(bag, '.agents/agents', /\.md$/i)) await readMarkdownAgent(bag, path, 'antigravity');
  for (const path of filesIn(bag, 'agents', /\.md$/i)) await readMarkdownAgent(bag, path, 'claude');

  for (const dir of ['.claude/skills', '.agents/skills', '.opencode/skills', 'skills']) {
    for (const folder of skillFolders(bag, dir)) await readSkill(bag, folder);
  }
  for (const dir of ['.claude/commands', '.opencode/commands', '.opencode/command', 'commands']) {
    for (const path of filesIn(bag, dir, /\.md$/i)) await readCommand(bag, path);
  }
  keepFolders(bag, ['scripts', 'bin']);

  const others: Array<[string, string]> = [
    ['.claude/rules/', 'Claude rules in .claude/rules'],
    ['.claude/output-styles/', 'Claude output styles'],
    ['.cursor/', 'Cursor config'],
    ['.gemini/', 'Gemini config'],
    ['.github/plugin/', 'a Copilot plugin'],
    ['.windsurf/', 'Windsurf config'],
    ['.codex/skills/', 'Codex built-in skills'],
  ];
  for (const [prefix, what] of others) {
    if ([...bag.files].some((path) => path.startsWith(prefix))) note(bag, `Found ${what} (${prefix}); not imported.`);
  }
  if (bag.files.has('CLAUDE.local.md')) note(bag, 'CLAUDE.local.md is personal; not imported.');
}
