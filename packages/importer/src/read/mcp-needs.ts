import { McpNeedName } from '@dashagent/suite';
import type { McpUse } from '../summary';

/**
 * MCP servers a text uses, from Claude's tool names: `mcp__<server>__<tool>`, and `mcp__<server>` alone in a tool
 * list. Names that can't be a need (capitals, `dashagent`, too long) are skipped: the import agent names those.
 */

const TOOL_NAME = /\bmcp__([A-Za-z0-9-][A-Za-z0-9_-]*?)(?:__([A-Za-z0-9_*-]+))?(?![A-Za-z0-9_-])/g;

export function mcpToolNames(text: string): Array<{ server: string; tool: string | null }> {
  const found: Array<{ server: string; tool: string | null }> = [];
  for (const match of text.matchAll(TOOL_NAME)) {
    const server = match[1]!;
    if (!McpNeedName.safeParse(server).success) continue;
    const tool = match[2] && !match[2].includes('*') ? match[2] : null;
    found.push({ server, tool });
  }
  return found;
}

/**
 * M6d: MCP servers prose names with their tools, as the old blog did: "TinyFish (`search`, `fetch_content`)" or "try
 * Exa `web_fetch_exa`". A name counts with a backticked tool list in brackets, or right before one backticked tool,
 * when at least one tool looks like an MCP tool (`snake_case`); once known, "TinyFish `search`" adds a tool. A line
 * that calls it a fallback, optional or "when … fails" doesn't make it required.
 */
const NAME = String.raw`\b([A-Z][A-Za-z0-9]*)\**`;
const TOOL = '`([a-z][a-z0-9_]*)`';
const LISTED = new RegExp(String.raw`${NAME}\s*\(\s*(${TOOL}(?:\s*(?:,|and|or)\s*${TOOL})*)\s*\)`, 'g');
const NEXT_TO = new RegExp(String.raw`${NAME}\s+${TOOL}`, 'g');
/** Words that start a sentence or name a field, a file type, a program or the agents themselves: never an MCP server. */
const NOT_SERVERS = new Set(
  `a an and as at by if in into on or the then to via with from for each every only also never always
  add ask build call check copy create delete edit fetch fill find get give go include keep list load make open pass
  post put read return returns run save search see send set show start stop store test try update use write
  api args bash chrome claude codex example git http json mcp node note opencode python url yaml antigravity
  body column columns config data default env environment field fields file files folder format frontmatter header
  headers input inputs key keys meta metadata name names option optional options output outputs param params
  parameter parameters path paths payload properties property record records request required response result results
  row rows schema settings slug step steps title tool tools value values variable variables`.split(/\s+/),
);
/** Where a sentence or a list item starts: a name there followed by one tool is a verb ("Fill `seo_title`"). */
const SENTENCE_START = /(?:^\s*(?:[-*>]|\d+\.)?\s*|[.!?:]\s+)\**$/;
const FALLBACK = /fallback|optional|only when|\bfails?\b|if available/i;

export function proseMcpNames(text: string, known: ReadonlySet<string> = new Set()): Array<{ server: string; tools: string[]; required: boolean }> {
  const seen: Array<{ server: string; tools: string[]; required: boolean; strong: boolean }> = [];
  const add = (name: string, tools: string[], line: string) => {
    const server = name.toLowerCase();
    if (NOT_SERVERS.has(server) || !McpNeedName.safeParse(server).success || tools.some((tool) => tool.startsWith('mcp__'))) return;
    seen.push({ server, tools, required: !FALLBACK.test(line), strong: tools.some((tool) => tool.includes('_')) });
  };
  for (const line of text.split('\n')) {
    for (const match of line.matchAll(LISTED)) add(match[1]!, [...match[2]!.matchAll(/`([a-z][a-z0-9_]*)`/g)].map((item) => item[1]!), line);
    for (const match of line.matchAll(NEXT_TO)) {
      if (!SENTENCE_START.test(line.slice(0, match.index))) add(match[1]!, [match[2]!], line);
    }
  }
  // A name with only a plain tool ("TinyFish `search`") counts once it's known from a stronger mention.
  const strong = new Set([...known, ...seen.filter((item) => item.strong).map((item) => item.server)]);
  return seen.filter((item) => strong.has(item.server)).map(({ strong: _strong, ...item }) => item);
}

/** Collects uses across files. `strong` is false for data and logs: a need found only there isn't required. */
export function newUses(): { add(text: string, foundIn: string, strong: boolean): void; list(): McpUse[] } {
  const uses = new Map<string, McpUse>();
  const use = (server: string, foundIn: string) => {
    const item: McpUse = uses.get(server) ?? { name: server, tools: [], foundIn: [], required: false, prose: true };
    uses.set(server, item);
    if (!item.foundIn.includes(foundIn)) item.foundIn.push(foundIn);
    return item;
  };
  return {
    add(text, foundIn, strong) {
      for (const { server, tool } of mcpToolNames(text)) {
        const item = use(server, foundIn);
        if (tool && !item.tools.includes(tool)) item.tools.push(tool);
        item.required ||= strong;
        delete item.prose;
      }
      // Prose names count only in instructions (strong texts), never in data or logs.
      if (!strong) return;
      for (const { server, tools, required } of proseMcpNames(text, new Set(uses.keys()))) {
        const item = use(server, foundIn);
        for (const tool of tools) if (!item.tools.includes(tool)) item.tools.push(tool);
        item.required ||= required;
      }
    },
    list: () => [...uses.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
