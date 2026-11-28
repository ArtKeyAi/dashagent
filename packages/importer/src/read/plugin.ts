import { posix } from 'node:path';
import { asString, asStrings, isRecord, parseJson, readText, toPosix } from '../files';
import { keyName } from '../names';
import { addDomain, addKey, note, type Bag } from './collect';
import { addHooks } from './hooks';
import { addMcpFile, addMcpServer } from './mcp';
import { field, filesIn, keepFolders, readCommand, readMarkdownAgent, readSkill, skillFolders } from './parts';
import type { Meta } from './baseline';

/**
 * Claude Code and Codex plugins (and Cowork plugins, which are Claude plugins). The manifests are read as a union
 * (a plugin can carry both); a marketplace entry is the manifest when the plugin has none.
 */

export interface PluginMeta extends Meta {
  version: string | null;
  author: string | null;
  license: string | null;
}

export async function readPlugin(bag: Bag, fallbackName: string, entry: Record<string, unknown> | null): Promise<PluginMeta> {
  const manifests: Array<{ file: string; value: Record<string, unknown> }> = [];
  for (const file of ['.codex-plugin/plugin.json', 'plugin.json', '.claude-plugin/plugin.json']) {
    const value = parseJson((await readText(bag.root, file)) ?? '');
    if (!isRecord(value)) continue;
    if (file === 'plugin.json' && !(typeof value.$schema === 'string' && value.$schema.startsWith('https://agent-plugins.org/schemas/'))) continue;
    manifests.push({ file, value });
    bag.handled.add(file);
  }
  if (manifests.length === 0 && entry) manifests.push({ file: 'the marketplace entry', value: entry });
  const pick = (read: (value: Record<string, unknown>) => unknown) => {
    for (const { value } of manifests) {
      const found = read(value);
      if (found !== null && found !== undefined) return found;
    }
    return entry ? read(entry) : null;
  };
  const text = (read: (value: Record<string, unknown>) => unknown) => asString(pick(read));
  const openai = (value: Record<string, unknown>) => (isRecord(value.extensions) && isRecord(value.extensions['com.openai']) ? value.extensions['com.openai'] : {});
  const iface = (value: Record<string, unknown>) => (isRecord(value.interface) ? value.interface : isRecord(openai(value).interface) ? (openai(value).interface as Record<string, unknown>) : {});

  const meta: PluginMeta = {
    name: text((value) => value.name) ?? fallbackName,
    title: text((value) => value.displayName ?? iface(value).displayName),
    description: text((value) => value.description ?? iface(value).shortDescription),
    version: text((value) => value.version),
    author: text((value) => (isRecord(value.author) ? value.author.name : value.author) ?? iface(value).developerName),
    license: text((value) => value.license),
  };

  // Components named by the manifests; otherwise the standard folders.
  const listed = (key: string) => manifests.flatMap(({ value }) => pathsOf(value[key]));
  const agentFiles = listed('agents').filter((path) => path.endsWith('.md'));
  for (const path of agentFiles.length > 0 ? agentFiles : filesIn(bag, 'agents', /\.md$/i, true)) await readMarkdownAgent(bag, path, 'claude');

  const commandFiles = listed('commands').flatMap((path) => (path.endsWith('.md') ? [path] : filesIn(bag, path, /\.md$/i)));
  for (const path of commandFiles.length > 0 ? commandFiles : filesIn(bag, 'commands', /\.md$/i)) await readCommand(bag, path);
  for (const { value } of manifests) {
    if (isRecord(value.commands)) note(bag, 'Commands defined inline in the manifest were not imported; only command files are.');
  }

  const skillDirs = ['skills', ...listed('skills')];
  for (const dir of [...new Set(skillDirs)]) {
    if (bag.files.has(`${dir}/SKILL.md`)) await readSkill(bag, dir);
    for (const folder of skillFolders(bag, dir)) await readSkill(bag, folder);
  }
  if (bag.skills.length === 0 && bag.files.has('SKILL.md')) await readSkill(bag, '');

  for (const { file, value } of manifests) {
    for (const hooks of Array.isArray(value.hooks) ? value.hooks : value.hooks ? [value.hooks] : []) {
      if (typeof hooks === 'string') {
        const path = clean(hooks);
        if (path) addHooks(bag, parseJson((await readText(bag.root, path)) ?? ''), path, 'plugin hook');
      } else if (isRecord(hooks)) addHooks(bag, hooks, file, 'plugin hook');
    }
    for (const servers of Array.isArray(value.mcpServers) ? value.mcpServers : value.mcpServers ? [value.mcpServers] : []) {
      if (typeof servers === 'string') {
        const path = clean(servers);
        if (path && /\.json$/i.test(path)) addMcpFile(bag, parseJson((await readText(bag.root, path)) ?? ''), path);
        else note(bag, `MCP servers from ${servers} (a bundle or download) aren't imported.`);
      } else if (isRecord(servers)) {
        for (const [name, raw] of Object.entries(servers)) if (isRecord(raw)) addMcpServer(bag, { name, raw, file });
      }
    }
    readUserConfig(bag, value, file);
    const hosts = isRecord(value.network) ? asStrings(value.network.hosts) : [];
    for (const host of hosts) addDomain(bag, host, `${file} network.hosts`);
    const dependencies = Array.isArray(value.dependencies) ? value.dependencies : [];
    for (const dependency of dependencies) {
      const name = typeof dependency === 'string' ? dependency : isRecord(dependency) ? asString(dependency.name) : null;
      if (name) note(bag, `Needs the plugin "${name}", which isn't imported with this one.`);
    }
    for (const key of ['lspServers', 'outputStyles', 'themes', 'channels', 'monitors', 'workflows', 'apps']) {
      if (value[key] !== undefined) note(bag, `${file}: "${key}" has no equivalent in a pipeline and was left out.`);
    }
    const prompt = asString(iface(value).defaultPrompt);
    if (prompt) note(bag, `The plugin suggests starting with: "${prompt.slice(0, 200)}"`);
  }
  if (bag.files.has('.app.json')) note(bag, '.app.json lists ChatGPT connectors; they have no equivalent and were left out.');
  if (bag.files.has('mcp.json') && manifests.some(({ file }) => file === 'plugin.json')) {
    addMcpFile(bag, parseJson((await readText(bag.root, 'mcp.json')) ?? ''), 'mcp.json');
  }

  keepFolders(bag, ['scripts', 'bin', 'references', 'assets', 'templates', 'tools']);
  return meta;
}

/** `userConfig`: sensitive entries become keys, the rest setup fields. */
function readUserConfig(bag: Bag, manifest: Record<string, unknown>, file: string): void {
  if (!isRecord(manifest.userConfig)) return;
  for (const [id, raw] of Object.entries(manifest.userConfig)) {
    if (!isRecord(raw)) continue;
    const title = asString(raw.title);
    const description = asString(raw.description);
    if (raw.sensitive === true) {
      addKey(bag, keyName(id), file, { title, description, required: raw.required === true });
      continue;
    }
    const options = asStrings(raw.options);
    const type =
      raw.type === 'number' ? 'number' : raw.type === 'boolean' ? 'toggle' : options.length > 0 ? 'choice' : 'text';
    bag.setup.push(field({ id, type, title, description, required: raw.required === true, default: raw.default, options }));
  }
}

/** Paths a manifest gives as a string or a list, made relative (`./skills/` → `skills`). */
function pathsOf(value: unknown): string[] {
  return (typeof value === 'string' ? [value] : Array.isArray(value) ? value : []).flatMap((item) => {
    const path = typeof item === 'string' ? clean(item) : null;
    return path ? [path] : [];
  });
}

function clean(path: string): string | null {
  const normal = toPosix(path);
  if (!normal || normal === '.' || normal.startsWith('..') || posix.isAbsolute(normal) || /^[a-z]+:/i.test(normal)) return null;
  return normal;
}
