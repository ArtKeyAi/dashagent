import { posix } from 'node:path';
import type { Draft, DraftAgent } from '../draft';
import { asString, isRecord, readText, staysInside, toPosix } from '../files';
import { parseYaml } from '../frontmatter';
import { slug, tierFromModel } from '../names';
import { addDomainsFromText, addKey, addReferencedFiles, addScript, addTool, note, type Bag } from './collect';
import { addMcpServer } from './mcp';
import { field } from './parts';
import type { PluginMeta } from './plugin';

/**
 * A Goose recipe: instructions and prompt become one agent, sub-recipes become steps after it (their order is
 * inferred: Goose lets the model call them), parameters become inputs, extensions become MCP servers. Retry checks,
 * response schemas and Goose's own extensions have no equivalent and become notes.
 */
export async function readGoose(bag: Bag, entry: string): Promise<{ meta: PluginMeta; draft: Partial<Draft>; rules: string }> {
  const recipe = await loadRecipe(bag, entry);
  if (!recipe) throw new Error(`${entry} isn't a Goose recipe.`);
  const title = asString(recipe.title) ?? posix.basename(entry);
  const author = isRecord(recipe.author) ? asString(recipe.author.contact) : asString(recipe.author);
  const settings = isRecord(recipe.settings) ? recipe.settings : {};
  const tier = tierFromModel(asString(settings.goose_model));

  for (const parameter of Array.isArray(recipe.parameters) ? recipe.parameters : []) {
    if (!isRecord(parameter) || !asString(parameter.key)) continue;
    const type = { number: 'number', boolean: 'toggle', select: 'choice', file: 'longText' }[String(parameter.input_type)] ?? 'text';
    bag.inputs.push(
      field({
        id: String(parameter.key),
        type: type as 'text',
        description: asString(parameter.description),
        required: parameter.requirement !== 'optional',
        default: parameter.default,
        options: Array.isArray(parameter.options) ? parameter.options.map(String) : [],
      }),
    );
    if (parameter.input_type === 'file') note(bag, `The input "${parameter.key}" was a file in Goose (its contents were pasted in); here you paste the text.`);
    if (parameter.input_type === 'date') note(bag, `The input "${parameter.key}" was a date in Goose; here it's text.`);
  }

  addExtensions(bag, recipe.extensions, entry);

  const retry = isRecord(recipe.retry) ? recipe.retry : null;
  if (retry) {
    const checks = Array.isArray(retry.checks) ? retry.checks : [];
    for (const [index, check] of checks.entries()) {
      const command = isRecord(check) ? asString(check.command) : null;
      if (command) addScript(bag, { path: entry, kind: 'shellStep', runs: command, when: `after the run, up to ${retry.max_retries ?? '?'} retries`, detail: `retry.checks[${index}]` });
    }
    const onFailure = asString(retry.on_failure);
    if (onFailure) addScript(bag, { path: entry, kind: 'shellStep', runs: onFailure, when: 'when a check fails', detail: 'retry.on_failure' });
    addTool(bag, 'sh');
    note(bag, "Goose's retry checks (shell commands that re-run the recipe on failure) have no equivalent; they aren't kept.");
  }
  if (isRecord(recipe.response)) note(bag, 'The recipe asks for structured output (response.json_schema); the step instructions mention it.');
  if (Array.isArray(recipe.activities) && recipe.activities.length > 0) {
    note(bag, `Goose Desktop buttons (activities) were left out: ${recipe.activities.map(String).join('; ').slice(0, 300)}`);
  }
  const knobs = ['temperature', 'max_turns'].filter((key) => settings[key] !== undefined);
  if (knobs.length > 0) note(bag, `Goose settings ${knobs.join(', ')} have no equivalent and were left out.`);

  const main: DraftAgent = {
    name: slug(title),
    description: (asString(recipe.description) ?? title).slice(0, 500),
    ...(tier ? { tier } : {}),
    instructions: instructionsOf(recipe),
  };
  const agents: DraftAgent[] = [main];
  for (const sub of Array.isArray(recipe.sub_recipes) ? recipe.sub_recipes : []) {
    if (!isRecord(sub) || !asString(sub.path)) continue;
    const path = toPosix(posix.join(posix.dirname(entry), String(sub.path)));
    const child = staysInside(path) ? await loadRecipe(bag, path) : null;
    if (!child) {
      note(bag, `The sub-recipe ${String(sub.path)} isn't in the source; it was left out.`);
      continue;
    }
    addExtensions(bag, child.extensions, path);
    const values = isRecord(sub.values) ? Object.entries(sub.values).map(([key, value]) => `- ${key}: ${String(value)}`) : [];
    const name = slug(asString(sub.name) ?? posix.basename(path).replace(/\.ya?ml$/, ''));
    if (agents.some((agent) => agent.name === name)) continue;
    agents.push({
      name,
      description: (asString(sub.description) ?? asString(child.description) ?? name).slice(0, 500),
      instructions: [instructionsOf(child), values.length > 0 ? `\n\n## Fixed values\n\n${values.join('\n')}` : ''].join('').slice(0, 20000),
    });
  }
  if (agents.length > 1) note(bag, 'Goose lets the model call sub-recipes when it wants; here they run as steps after the main one (order inferred).');

  const rules = [
    `# ${title}`,
    '',
    asString(recipe.description) ?? '',
    '',
    'Imported from a Goose recipe. In the instructions, `{{ name }}` stands for the input (or fixed value) of that name.',
  ].join('\n');
  return {
    rules,
    meta: { name: title, title, description: asString(recipe.description), version: asString(recipe.version), author, license: null },
    draft: {
      agents,
      steps: agents.map((agent) => ({ agent: agent.name, ...(agent.tier ? { tier: agent.tier } : {}) })),
    },
  };
}

async function loadRecipe(bag: Bag, path: string): Promise<Record<string, unknown> | null> {
  const value = parseYaml((await readText(bag.root, path)) ?? '');
  if (!isRecord(value)) return null;
  return isRecord(value.recipe) ? value.recipe : value;
}

function instructionsOf(recipe: Record<string, unknown>): string {
  const parts = [asString(recipe.instructions), asString(recipe.prompt) ? `## Task\n\n${asString(recipe.prompt)}` : null];
  if (isRecord(recipe.response)) parts.push(`## Output\n\nEnd with JSON that matches this schema:\n\n${JSON.stringify(recipe.response.json_schema ?? recipe.response, null, 2)}`);
  const text = parts.filter(Boolean).join('\n\n');
  return (text || asString(recipe.description) || 'Do what the run asks.').slice(0, 20000);
}

function addExtensions(bag: Bag, extensions: unknown, file: string): void {
  for (const extension of Array.isArray(extensions) ? extensions : []) {
    if (!isRecord(extension)) continue;
    const name = asString(extension.name) ?? 'extension';
    const type = asString(extension.type);
    if (type === 'stdio') {
      addMcpServer(bag, { name, raw: extension, file, transport: 'goose stdio', goose: true });
      for (const key of Array.isArray(extension.env_keys) ? extension.env_keys : []) if (typeof key === 'string') addKey(bag, key, file);
    } else if (type === 'streamable_http' || type === 'sse') {
      addMcpServer(bag, { name, raw: extension, file, transport: `goose ${type}`, goose: true });
      for (const key of Array.isArray(extension.env_keys) ? extension.env_keys : []) if (typeof key === 'string') addKey(bag, key, file);
    } else {
      note(bag, `The Goose ${type ?? 'unknown'} extension "${name}" in ${file} has no equivalent (every agent has its own tools); it was left out.`);
    }
    if (typeof extension.cmd === 'string') addReferencedFiles(bag, [extension.cmd, ...(Array.isArray(extension.args) ? extension.args : [])].join(' '), 'file an MCP server runs', file);
    addDomainsFromText(bag, JSON.stringify(extension.uri ?? ''), file);
  }
}
