import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { listFiles, looksLikeText } from '../files';
import type { McpUse, OutsideFiles } from '../summary';
import { addKey, addScript, runsFor, type Bag } from './collect';
import { keptTarget } from './keep';
import { newUses } from './mcp-needs';
import { CODE_EXT } from './scan';
import { scriptKeyNames } from './script-keys';

/**
 * What the kept files and the outside files use, once the keep plan is known: every code file is listed as a script,
 * scripts' environment reads become optional keys, and `mcp__<server>__…` names become MCP uses.
 */

const TEXT_EXT = /\.(md|markdown|mdx|txt|ya?ml|toml|jsonc?)$/i;
const PROSE_EXT = /\.(md|markdown|mdx|txt)$/i;
const SCAN_LIMIT = 1024 * 1024;

/** Every file under the outside copy that belongs to a candidate, as pipeline paths. */
export async function outsideCopied(outside: OutsideFiles): Promise<string[]> {
  const files = await listFiles(outside.dir);
  return files.filter((path) => outside.files.some((file) => path === file.to || path.startsWith(`${file.to}/`)));
}

/** `texts`: rules and written instructions, which aren't kept files but still say what the steps use. */
export async function scanUses(
  bag: Bag,
  outside: { dir: string; copied: string[] } | null,
  texts: Array<{ text: string; foundIn: string }>,
): Promise<McpUse[]> {
  const uses = newUses();
  for (const { text, foundIn } of texts) uses.add(text, foundIn, true);
  for (const agent of bag.agents) {
    uses.add([agent.body, ...(agent.tools ?? [])].join('\n'), agent.file, true);
  }
  const listed = new Set(bag.scripts.map((script) => script.path));
  const files = [
    ...[...bag.files].sort().filter((path) => keptTarget(bag.keep, path) !== null).map((path) => ({ path, full: join(bag.root, ...path.split('/')), outside: false })),
    ...(outside?.copied ?? []).map((path) => ({ path, full: join(outside!.dir, ...path.split('/')), outside: true })),
  ];
  for (const file of files) {
    const code = CODE_EXT.test(file.path);
    if (!code && !TEXT_EXT.test(file.path)) continue;
    if (code && !listed.has(file.path)) {
      addScript(bag, { path: file.path, kind: 'script', runs: runsFor(file.path), when: null, detail: file.outside ? 'outside script' : 'script' });
      listed.add(file.path);
    }
    if ((await stat(file.full)).size > SCAN_LIMIT) continue;
    const data = await readFile(file.full);
    if (!looksLikeText(data)) continue;
    const text = data.toString('utf8');
    uses.add(text, file.path, PROSE_EXT.test(file.path));
    if (code) for (const name of scriptKeyNames(text)) addKey(bag, name, file.path, { required: false });
  }
  return uses.list();
}
