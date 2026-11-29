import { generatedText, loadSuite, RULES_FILE, sopProse } from '@dashagent/suite';
import type { SuiteDefinition } from '@dashagent/types';
import { fileBytes } from '../../dashboards/edits/staging';

/**
 * What the editor's SOP, Actions, Bundles and Capabilities sections edit (M6d `suites.definition`): AGENTS.md's prose
 * without its generated section, and the actions, bundles, outputs and MCP servers in full, from the loaded folder.
 */
export async function suiteDefinition(folder: string): Promise<SuiteDefinition> {
  const loaded = await loadSuite(folder);
  if (!loaded.ok) {
    const first = loaded.problems[0];
    const where = first ? `${first.file}${first.line ? `:${first.line}` : ''}: ${first.message}` : 'it has problems';
    throw new Error(`This suite doesn't load, so its definition can't be read (${where}). Fix it in Files.`);
  }
  const { suite } = loaded;
  const text = fileBytes(folder, RULES_FILE)?.toString('utf8') ?? null;
  const declared = new Map(suite.mcp.map((need) => [need.name, need]));
  const inSuite = new Set(suite.declares.mcpServers.map((server) => server.name));
  return {
    sop: text === null ? null : sopProse(text),
    generated: text === null ? null : generatedText(text),
    actions: suite.actions.map(({ hash: _hash, ...action }) => action),
    bundles: suite.bundles,
    outputs: suite.outputs,
    mcp: [...new Set([...declared.keys(), ...inSuite])].map((name) => ({
      name,
      title: declared.get(name)?.title ?? null,
      declared: declared.has(name),
      inSuite: inSuite.has(name),
      tools: declared.get(name)?.tools ?? {},
    })),
  };
}
