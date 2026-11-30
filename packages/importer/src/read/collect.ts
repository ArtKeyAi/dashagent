import { posix } from 'node:path';
import type { InputField } from '@dashagent/types';
import { keyName, PLUGIN_VARS, RESERVED_ENV, titleOf } from '../names';
import type {
  KeptPath,
  SourceAgent,
  SourceCommand,
  SourceDomain,
  SourceHook,
  SourceKey,
  SourceMcp,
  SourceScript,
  SourceSkill,
} from '../summary';

/** What the readers fill in while they walk a source. One bag per read; `finish` turns it into summary fields. */
export interface Bag {
  root: string;
  files: Set<string>;
  agents: SourceAgent[];
  skills: SourceSkill[];
  commands: SourceCommand[];
  mcp: SourceMcp[];
  hooks: SourceHook[];
  scripts: SourceScript[];
  keys: Map<string, SourceKey>;
  domains: Map<string, SourceDomain>;
  tools: Set<string>;
  setup: InputField[];
  inputs: InputField[];
  keep: KeptPath[];
  notes: string[];
  /** Config files already read, so the code scan doesn't read them twice. */
  handled: Set<string>;
  /** Paths a command line names outside the folder (`../x.mjs`), with the file that names them. */
  outsideRefs: Array<{ token: string; foundIn: string }>;
}

export function newBag(root: string, files: string[]): Bag {
  return {
    root,
    files: new Set(files),
    agents: [],
    skills: [],
    commands: [],
    mcp: [],
    hooks: [],
    scripts: [],
    keys: new Map(),
    domains: new Map(),
    tools: new Set(),
    setup: [],
    inputs: [],
    keep: [],
    notes: [],
    handled: new Set(),
    outsideRefs: [],
  };
}

export function note(bag: Bag, text: string): void {
  if (!bag.notes.includes(text)) bag.notes.push(text);
}

export function addKey(
  bag: Bag,
  raw: string,
  foundIn: string,
  meta: { title?: string | null; description?: string | null; required?: boolean } = {},
): string | null {
  const name = keyName(raw);
  if (PLUGIN_VARS.has(name) || RESERVED_ENV.has(name)) return null;
  const existing = bag.keys.get(name);
  if (existing) {
    if (!existing.foundIn.includes(foundIn)) existing.foundIn.push(foundIn);
    existing.description ??= meta.description ?? null;
    if (meta.title && existing.title === titleOf(name)) existing.title = meta.title;
    return name;
  }
  bag.keys.set(name, {
    name,
    title: meta.title ?? titleOf(name),
    description: meta.description ?? null,
    required: meta.required ?? true,
    foundIn: [foundIn],
  });
  return name;
}

export function addDomain(bag: Bag, host: string, foundIn: string, why: string | null = null): void {
  const clean = host.toLowerCase().replace(/\.$/, '');
  if (!/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/.test(clean)) return;
  const existing = bag.domains.get(clean);
  if (existing) {
    if (!existing.foundIn.includes(foundIn)) existing.foundIn.push(foundIn);
    existing.why ??= why;
  } else bag.domains.set(clean, { host: clean, why, foundIn: [foundIn] });
}

/** Every `http(s)://host` in a text, for commands and configs. */
export function addDomainsFromText(bag: Bag, text: string, foundIn: string): void {
  for (const match of text.matchAll(/\bhttps?:\/\/([A-Za-z0-9.-]+(?::\d{1,5})?)(?=[/"'\s?#]|$)/g)) {
    addDomain(bag, match[1]!, foundIn);
  }
}

export function addDomainFromUrl(bag: Bag, url: string, foundIn: string, why: string | null = null): void {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') addDomain(bag, parsed.host, foundIn, why);
  } catch {
    // Not a URL (a placeholder, say): no domain.
  }
}

/** Programs the suite needs, from the first word of a command. `sh` is bash: the app runs shell scripts with bash (Git Bash on Windows). */
const TOOL_NAMES: Record<string, string> = {
  node: 'node', npx: 'node', npm: 'node', pnpm: 'node', python: 'python', python3: 'python', py: 'python', pip: 'python',
  uv: 'uv', uvx: 'uv', bun: 'bun', bunx: 'bun', deno: 'deno', docker: 'docker', podman: 'podman', git: 'git', gh: 'gh',
  curl: 'curl', wget: 'wget', bash: 'bash', sh: 'bash', zsh: 'zsh', pwsh: 'pwsh', powershell: 'powershell', jq: 'jq',
  go: 'go', ruby: 'ruby', ffmpeg: 'ffmpeg', make: 'make', java: 'java', cargo: 'cargo',
};

export function addToolsFromCommand(bag: Bag, command: string): void {
  for (const part of command.split(/\s*(?:&&|\|\||;|\||\n)\s*/)) {
    const words = part.trim().split(/\s+/).filter((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word));
    const first = words[0]?.replace(/^["']|["']$/g, '');
    if (!first) continue;
    const name = first.split(/[\\/]/).pop()!.toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
    const tool = TOOL_NAMES[name];
    if (tool) bag.tools.add(tool);
  }
}

export function addTool(bag: Bag, tool: string): void {
  bag.tools.add(tool);
}

export function addScript(bag: Bag, script: SourceScript): void {
  const same = bag.scripts.find((item) => item.path === script.path && item.kind === script.kind && item.runs === script.runs);
  if (!same) bag.scripts.push(script);
}

export function keep(bag: Bag, from: string, to: string = from): void {
  if (!bag.keep.some((item) => item.from === from && item.to === to)) bag.keep.push({ from, to });
}

const INTERPRETERS: Record<string, string> = {
  py: 'python', js: 'node', mjs: 'node', cjs: 'node', ts: 'node', sh: 'bash', bash: 'bash', ps1: 'powershell -File',
  rb: 'ruby', pl: 'perl',
};

/** How a script file would run, from its extension. */
export function runsFor(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const interpreter = INTERPRETERS[ext];
  return interpreter ? `${interpreter} ${path}` : path;
}

/** Plugin-root forms a command may use for a file in the source. */
const ROOT_PREFIX = /^(?:\$\{?(?:CLAUDE_PLUGIN_ROOT|PLUGIN_ROOT|CLAUDE_PROJECT_DIR)\}?|\{\{\s*recipe_dir\s*\}\}|\.)\//;

/**
 * Files in the source that a command line names: listed as scripts and kept at the same path. Quotes anywhere in a
 * word are dropped first (`"$CLAUDE_PROJECT_DIR"/.claude/hooks/x.sh`). A path that leaves the folder (`../x.mjs`)
 * is recorded for `findOutside`.
 */
export function addReferencedFiles(bag: Bag, commandLine: string, detail: string, foundIn = ''): string[] {
  const found: string[] = [];
  for (const raw of commandLine.split(/[\s=]+/)) {
    const word = raw.replace(/["']/g, '').replace(/[,;)]+$/g, '').replace(ROOT_PREFIX, '');
    if (!word) continue;
    const token = word.includes('..') ? posix.normalize(word) : word;
    if (token.startsWith('../')) {
      if (!bag.outsideRefs.some((item) => item.token === token && item.foundIn === foundIn)) bag.outsideRefs.push({ token, foundIn });
      continue;
    }
    if (!bag.files.has(token)) continue;
    found.push(token);
    keep(bag, token);
    addScript(bag, { path: token, kind: 'script', runs: runsFor(token), when: null, detail });
    const ext = token.split('.').pop()?.toLowerCase();
    if (ext === 'py') bag.tools.add('python');
    if (ext && ['js', 'mjs', 'cjs'].includes(ext)) bag.tools.add('node');
  }
  return found;
}

/** `${NAME}` references in a text, minus the plugin's own variables. `${NAME:-default}` counts as NAME. */
export function refsIn(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-[^}]*)?\}/g)) {
    if (!PLUGIN_VARS.has(match[1]!)) names.add(match[1]!);
  }
  return [...names];
}
