import { parseYaml } from './frontmatter';
import { isRecord, parseJson } from './files';
import { keyName } from './names';

/**
 * The secret scan of the safe copy: literal keys in known formats become a `${NAME}` reference. The name comes from
 * where the secret sat (a JSON or YAML path, or the `name =` before it on its line), else from its format.
 */

export interface SecretHit {
  /** The reference name the secret became. */
  name: string;
  /** Where it was, in words: a JSON path or a line number. */
  where: string;
  /** Which format matched, for example `sk-` or `Bearer`. */
  pattern: string;
}

interface Pattern {
  label: string;
  regex: RegExp;
  fallback: string;
  /** Only in a header context (an Authorization header). */
  headerOnly?: boolean;
  /** The capture group holding the secret; 0 for the whole match. */
  group?: number;
}

const PATTERNS: Pattern[] = [
  {
    label: 'private key',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    fallback: 'PRIVATE_KEY',
  },
  { label: 'sk-ant-', regex: /(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}/g, fallback: 'ANTHROPIC_API_KEY' },
  { label: 'sk-', regex: /(?<![A-Za-z0-9_-])sk-(?:proj-)?[A-Za-z0-9_-]{20,}/g, fallback: 'OPENAI_API_KEY' },
  { label: 'github_pat_', regex: /(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{22,}/g, fallback: 'GITHUB_TOKEN' },
  { label: 'ghp_', regex: /(?<![A-Za-z0-9_])gh[pousr]_[A-Za-z0-9]{30,}/g, fallback: 'GITHUB_TOKEN' },
  { label: 'AKIA', regex: /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g, fallback: 'AWS_ACCESS_KEY_ID' },
  { label: 'xox-', regex: /(?<![A-Za-z0-9])xox[abposr]-[A-Za-z0-9-]{10,}/g, fallback: 'SLACK_TOKEN' },
  { label: 'AIza', regex: /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}/g, fallback: 'GOOGLE_API_KEY' },
  {
    label: 'JWT',
    regex: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    fallback: 'TOKEN',
  },
  {
    label: 'Bearer',
    regex: /\b(?:Bearer|Token|Basic)\s+([A-Za-z0-9._~+/=-]{20,})/g,
    fallback: 'TOKEN',
    headerOnly: true,
    group: 1,
  },
];

/** Names whose literal value is a secret whatever its format. */
const SECRET_KEY = /^(bearer_token|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|password|passwd)$/i;
const NAMED_LINE = /\b(bearer_token|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|password|passwd)["']?\s*[:=]\s*["']([^"'\s]{12,})["']/gi;

/** A literal value long enough to be a secret, not a placeholder. */
function literalSecret(value: string): boolean {
  return value.length >= 12 && value.length <= 500 && !/\s/.test(value) && !/[${<]/.test(value) && /[A-Za-z]/.test(value) && /[0-9]/.test(value);
}

/** Container words that don't name a secret: `mcpServers.notes.headers.Authorization` → NOTES_AUTHORIZATION. */
const CONTAINERS = new Set(['mcpservers', 'servers', 'mcp', 'mcp_servers', 'headers', 'http_headers', 'extensions', 'remotes', 'packages', 'config']);
const ENV_CONTAINERS = new Set(['env', 'envs', 'environment', 'environmentvariables']);

interface Found {
  secret: string;
  name: string;
  where: string;
  pattern: string;
}

/** Replaces every literal secret in a text file. `path` picks the parser (JSON, YAML or plain text). */
export function scrubSecrets(text: string, path: string): { text: string; hits: SecretHit[] } {
  const lower = path.toLowerCase();
  const structured = /\.jsonc?$/.test(lower) ? parseJson(text) : /\.ya?ml$/.test(lower) ? parseYaml(text) : null;
  const found = structured !== null && typeof structured === 'object' ? fromStructure(structured) : [];
  const known = new Set(found.map((item) => item.secret));
  for (const item of fromLines(text)) if (!known.has(item.secret)) found.push(item);
  if (found.length === 0) return { text, hits: [] };

  // One name per secret; two different secrets never share a name.
  const names = new Map<string, string>();
  const used = new Set<string>();
  const hits: SecretHit[] = [];
  for (const item of found) {
    if (names.has(item.secret)) continue;
    let name = item.name;
    for (let n = 2; used.has(name); n++) name = `${item.name}_${n}`;
    used.add(name);
    names.set(item.secret, name);
    hits.push({ name, where: item.where, pattern: item.pattern });
  }
  let out = text;
  // Longest first, so a secret that contains another is replaced whole.
  for (const secret of [...names.keys()].sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join(`\${${names.get(secret)}}`);
  }
  return { text: out, hits };
}

function fromStructure(value: unknown): Found[] {
  const found: Found[] = [];
  const walk = (node: unknown, path: string[]) => {
    if (typeof node === 'string') {
      const hits = matches(node, isHeaderPath(path));
      for (const { secret, pattern } of hits) {
        found.push({ secret, name: nameFromPath(path) ?? pattern.fallback, where: path.join('.'), pattern: pattern.label });
      }
      const key = path[path.length - 1] ?? '';
      if (hits.length === 0 && SECRET_KEY.test(key) && literalSecret(node)) {
        found.push({ secret: node, name: nameFromPath(path) ?? keyName(key), where: path.join('.'), pattern: 'named secret' });
      }
    } else if (Array.isArray(node)) node.forEach((item, index) => walk(item, [...path, String(index)]));
    else if (isRecord(node)) for (const [key, item] of Object.entries(node)) walk(item, [...path, key]);
  };
  walk(value, []);
  return found;
}

function fromLines(text: string): Found[] {
  const found: Found[] = [];
  text.split('\n').forEach((line, index) => {
    const header = /authori[sz]ation|header/i.test(line);
    for (const { secret, pattern, at } of matches(line, header).filter((item) => item.pattern.label !== 'private key')) {
      const before = line.slice(0, at);
      const keys = [...before.matchAll(/([A-Za-z_][A-Za-z0-9_.-]*)["']?\s*[:=]/g)];
      const key = keys[keys.length - 1]?.[1];
      const name = key && !/^(bearer|token|basic)$/i.test(key) ? keyName(key.split('.').pop() ?? key) : pattern.fallback;
      found.push({ secret, name, where: `line ${index + 1}`, pattern: pattern.label });
    }
    // `bearer_token = "…"`, `password: "…"`: a literal value under a secret's name (TOML, YAML, code).
    for (const match of line.matchAll(NAMED_LINE)) {
      const [, key, secret] = match;
      if (key && secret && literalSecret(secret) && !found.some((item) => item.secret === secret)) {
        found.push({ secret, name: keyName(key), where: `line ${index + 1}`, pattern: 'named secret' });
      }
    }
  });
  // A private key spans lines: match it on the whole text too.
  for (const match of text.matchAll(PATTERNS[0]!.regex)) {
    if (!found.some((item) => item.secret === match[0])) {
      found.push({ secret: match[0], name: 'PRIVATE_KEY', where: `line ${text.slice(0, match.index).split('\n').length}`, pattern: 'private key' });
    }
  }
  return found;
}

function matches(text: string, header: boolean): Array<{ secret: string; pattern: Pattern; at: number }> {
  const out: Array<{ secret: string; pattern: Pattern; at: number }> = [];
  for (const pattern of PATTERNS) {
    if (pattern.headerOnly && !header) continue;
    for (const match of text.matchAll(pattern.regex)) {
      const secret = match[pattern.group ?? 0];
      if (!secret || /^[$({]/.test(secret)) continue;
      if (out.some((item) => item.secret.includes(secret) || secret.includes(item.secret))) continue;
      const at = (match.index ?? 0) + match[0].indexOf(secret);
      out.push({ secret, pattern, at });
    }
  }
  return out;
}

function isHeaderPath(path: string[]): boolean {
  return path.some((part) => /^(headers|http_headers|authorization)$/i.test(part));
}

function nameFromPath(path: string[]): string | null {
  const parts = path.filter((part) => !/^\d+$/.test(part));
  const last = parts[parts.length - 1];
  if (!last) return null;
  const parent = parts[parts.length - 2]?.toLowerCase();
  if (parent && ENV_CONTAINERS.has(parent)) return keyName(last);
  const meaningful = parts.filter((part) => !CONTAINERS.has(part.toLowerCase()) && !ENV_CONTAINERS.has(part.toLowerCase()));
  const tail = meaningful.slice(-2);
  return tail.length > 0 ? keyName(tail.join('_')) : null;
}
