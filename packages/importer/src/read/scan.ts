import { isRecord, parseJson, readText } from '../files';
import { inlineShell, parseMarkdown } from '../frontmatter';
import { parse as parseTomlText } from 'smol-toml';
import { addDomainsFromText, addReferencedFiles, addScript, addToolsFromCommand, note, runsFor, type Bag } from './collect';
import { addFrontmatterHooks, addHooks } from './hooks';
import { addMcpFile, addMcpServer, addOpencodeMcp } from './mcp';

/**
 * The code-running scan. It ignores the kind: every known place that holds a hook, an MCP server, a script or other
 * code is checked, so a plugin that also carries project config still shows all of it (formats.md section 12).
 */

export const CODE_EXT = /\.(py|js|mjs|cjs|ts|mts|cts|sh|bash|zsh|ps1|psm1|bat|cmd|rb|pl|lua|php)$/i;
const SCRIPT_DIRS = /^(scripts|helpers|hooks|\.claude\/hooks|tools)\/|(^|\/)skills\/[^/]+\/scripts\//;
const MARKDOWN_WITH_CODE = /(^|\/)(commands?|skills|agents?)\/.+\.md$|(^|\/)SKILL\.md$/i;

export async function scanCode(bag: Bag): Promise<void> {
  const read = (path: string) => readText(bag.root, path);
  const has = (path: string) => bag.files.has(path) && !bag.handled.has(path);

  if (has('hooks/hooks.json')) addHooks(bag, parseJson((await read('hooks/hooks.json')) ?? ''), 'hooks/hooks.json', 'plugin hook');
  if (has('.claude/settings.json')) {
    const settings = parseJson((await read('.claude/settings.json')) ?? '');
    addHooks(bag, isRecord(settings) ? { hooks: settings.hooks ?? {} } : null, '.claude/settings.json', 'project hook');
    for (const key of ['statusLine', 'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'otelHeadersHelper', 'fileSuggestion']) {
      const value = isRecord(settings) ? settings[key] : undefined;
      const command = typeof value === 'string' ? value : isRecord(value) && typeof value.command === 'string' ? value.command : null;
      if (command) {
        addScript(bag, { path: '.claude/settings.json', kind: 'plugin', runs: command, when: key, detail: `settings ${key}` });
        note(bag, `.claude/settings.json runs a command for ${key}; it isn't kept.`);
      }
    }
  }
  if (has('.codex/hooks.json')) addHooks(bag, parseJson((await read('.codex/hooks.json')) ?? ''), '.codex/hooks.json', 'project hook');
  if (has('.codex/config.toml')) await scanCodexConfig(bag, '.codex/config.toml');
  if (has('.agents/hooks.json')) {
    addScript(bag, { path: '.agents/hooks.json', kind: 'hook', runs: 'Antigravity hooks', when: null, detail: 'Antigravity hooks file' });
    note(bag, ".agents/hooks.json holds Antigravity hooks; they aren't imported.");
  }

  for (const file of ['.mcp.json', '.agents/mcp_config.json']) if (has(file)) addMcpFile(bag, parseJson((await read(file)) ?? ''), file);
  if (has('mcp.json')) {
    const value = parseJson((await read('mcp.json')) ?? '');
    if (isRecord(value) && isRecord(value.mcpServers)) addMcpFile(bag, value, 'mcp.json');
  }
  for (const file of ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']) {
    if (!has(file)) continue;
    const value = parseJson((await read(file)) ?? '');
    addOpencodeMcp(bag, value, file);
    if (isRecord(value) && (value.plugin || value.plugins)) {
      addScript(bag, { path: file, kind: 'plugin', runs: JSON.stringify(value.plugins ?? value.plugin), when: null, detail: 'OpenCode plugins' });
      note(bag, `${file} loads OpenCode plugins (code run inside OpenCode); they aren't imported.`);
    }
  }

  for (const path of [...bag.files].sort()) {
    if (/^bin\/[^/]+$/.test(path)) {
      addScript(bag, { path, kind: 'bin', runs: path.slice(4), when: null, detail: "on the steps' PATH" });
    } else if (/^(\.claude\/workflows|workflows)\/[^/]+\.(js|mjs|ts)$/.test(path)) {
      addScript(bag, { path, kind: 'plugin', runs: runsFor(path), when: null, detail: 'Claude Code workflow script' });
    } else if (/^\.opencode\/plugins?\//.test(path)) {
      addScript(bag, { path, kind: 'plugin', runs: path, when: null, detail: 'OpenCode plugin' });
    } else if (path === 'monitors/monitors.json') {
      addScript(bag, { path, kind: 'plugin', runs: 'background monitors', when: null, detail: 'Claude Code monitors' });
      note(bag, "monitors/monitors.json starts background commands in Claude Code; monitors aren't imported.");
    } else if (CODE_EXT.test(path) && SCRIPT_DIRS.test(path)) {
      addScript(bag, { path, kind: 'script', runs: runsFor(path), when: null, detail: /skills\//.test(path) ? 'skill script' : 'script' });
      if (/\.py$/i.test(path)) bag.tools.add('python');
    }
    if (MARKDOWN_WITH_CODE.test(path)) await scanMarkdown(bag, path);
  }
}

async function scanMarkdown(bag: Bag, path: string): Promise<void> {
  const text = await readText(bag.root, path);
  if (text === null) return;
  for (const command of inlineShell(text)) {
    addScript(bag, { path, kind: 'inlineShell', runs: command, when: 'before the prompt is sent', detail: 'inline !`…` shell' });
    addToolsFromCommand(bag, command);
    addDomainsFromText(bag, command, path);
    addReferencedFiles(bag, command, 'file an inline command runs', path);
  }
  const { data } = parseMarkdown(text);
  if (data.hooks) addFrontmatterHooks(bag, data.hooks, path);
  if (isRecord(data.mcpServers) || Array.isArray(data.mcpServers)) {
    addScript(bag, { path, kind: 'mcpCommand', runs: JSON.stringify(data.mcpServers).slice(0, 200), when: null, detail: 'MCP servers in frontmatter' });
    note(bag, `${path} declares MCP servers in its frontmatter; they aren't kept.`);
  }
}

/** `.codex/config.toml`: `[mcp_servers.*]` and `[hooks]`. A file that can't be read is still listed as possibly running code. */
async function scanCodexConfig(bag: Bag, file: string): Promise<void> {
  bag.handled.add(file);
  let config: Record<string, unknown>;
  try {
    config = parseTomlText((await readText(bag.root, file)) ?? '') as Record<string, unknown>;
  } catch (error) {
    addScript(bag, { path: file, kind: 'plugin', runs: 'unknown (the file could not be read)', when: null, detail: 'Codex config' });
    note(bag, `${file} could not be read (${(error as Error).message}); it may start MCP servers or hooks.`);
    return;
  }
  if (isRecord(config.mcp_servers)) {
    for (const [name, raw] of Object.entries(config.mcp_servers)) {
      if (isRecord(raw)) addMcpServer(bag, { name, raw, file, transport: `codex ${raw.url ? 'http' : 'stdio'} (${file})` });
    }
  }
  if (isRecord(config.hooks)) addHooks(bag, { hooks: config.hooks }, file, 'project hook');
}
