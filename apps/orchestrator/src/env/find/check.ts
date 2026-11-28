import { scrubSecrets } from '@dashagent/importer';
import {
  KEY_PLACEHOLDER,
  KeyName,
  McpProposal,
  McpProposalSlot,
  McpServer,
  type BoundValue,
  type McpNeed,
  type McpTransport,
  type RegistryEntry,
} from '@dashagent/types';
import { z } from 'zod';
import { BRIDGE_NAME } from '../../bridge';
import { urlProblem, type Lookup } from './fetch';

/**
 * Code's check of what the search agent proposes (Connect round 2): the schema, the server-name rule, no literal
 * secrets (keys only as `{ key }` bindings or `{{key:NAME}}` placeholders, each one a slot), provenance from the MCP
 * Registry, and the fields code sets itself: `runsLocally`, `signIn` (probed) and `official`.
 */

/** What the agent submits: the proposal without the fields code sets. */
export const ProposalInput = McpProposal.omit({ signIn: true, runsLocally: true, official: true }).extend({
  name: z.string().max(64).describe('A short lowercase name for the server: letters, digits, - and _. Use the need\'s name unless it is taken.'),
  title: z.string().max(100).nullable().default(null).describe("The server's display name, for example the vendor's product name."),
  why: z.string().min(1).max(600).describe('One or two sentences: what it is and why it fits the need.'),
  // Nullable fields default to null: cheap models leave them out.
  source: McpProposal.shape.source
    .extend({ registryName: z.string().max(200).nullable().default(null), url: z.string().max(500).nullable().default(null) })
    .describe(
      'Where it came from: { kind: "registry", registryName: the exact registry name, url: the vendor page or null }, or { kind: "web", registryName: null, url: the vendor page you read }.',
    ),
  slots: z
    .array(
      McpProposalSlot.extend({
        name: z.string().max(64).describe('The key\'s name in capitals, digits and underscores, for example EXA_API_KEY.'),
        description: z.string().max(300).nullable().default(null),
        required: z.boolean().default(true),
        howToGet: z.string().max(500).nullable().default(null).describe("The vendor's https page where the user creates this key, or null when you didn't find it."),
      }),
    )
    .max(8)
    .describe('One per key the server needs. Never a value.'),
});
export type ProposalInput = z.infer<typeof ProposalInput>;

/** The commands a proposed local server may run: the ones the registry's packages use. */
const COMMANDS = new Set(['npx', 'uvx', 'docker']);
/** Characters a shell would act on (npx is a .cmd on Windows). */
const SHELL_CHARS = /[&|;<>^`$\r\n]/;
/** Names whose values are secrets. */
const SECRET_NAME = /(^|[^a-z])(key|apikey|token|secret|password|passwd|auth|authorization|bearer|credential|credentials|cookie|session)([^a-z]|$)|api[_-]?key|access[_-]?token|private/i;
/** A random-looking token: long, no spaces, many letters and digits (`mcp-server-2024` isn't one). */
const keyLike = (text: string) => /^[A-Za-z0-9_-]{24,}$/.test(text) && (text.match(/[0-9]/g)?.length ?? 0) >= 6 && (text.match(/[A-Za-z]/g)?.length ?? 0) >= 6;
/** A registry `{name}` placeholder left unfilled (not `{{key:NAME}}`; a template's `{key}` is taken out first). */
const REGISTRY_PLACEHOLDER = /(?<!\{)\{(?!\{)[\w.-]+\}(?!\})/;

const placeholders = (text: string): string[] => [...text.matchAll(new RegExp(KEY_PLACEHOLDER.source, 'g'))].map((match) => match[1]!);
const withoutPlaceholders = (text: string, by = 'KEY') => text.replace(new RegExp(KEY_PLACEHOLDER.source, 'g'), by);
const valuesOf = (transport: McpTransport): Record<string, BoundValue> => (transport.type === 'stdio' ? transport.env : transport.headers);
const where = (transport: McpTransport) => (transport.type === 'stdio' ? 'env' : 'headers');

/** The key names a transport uses: its `{ key }` bindings and its `{{key:NAME}}` placeholders. */
export function usedKeys(transport: McpTransport): string[] {
  const bound = Object.values(valuesOf(transport)).flatMap((value) => ('key' in value ? [value.key] : []));
  const texts = transport.type === 'stdio' ? transport.args : [transport.url];
  return [...new Set([...bound, ...texts.flatMap(placeholders)])];
}

function nameProblems(name: string, taken: string[]): string[] {
  if (!McpServer.shape.name.safeParse(name).success) return [`The name "${name}" must be lowercase letters, digits, - and _, starting with a letter or digit.`];
  if (name === BRIDGE_NAME) return [`The name "${BRIDGE_NAME}" is reserved for the app's own tools.`];
  if (taken.includes(name)) return [`A server named "${name}" is already in the app. Choose another name.`];
  return [];
}

const httpsLink = (link: string) => {
  try {
    return new URL(link).protocol === 'https:';
  } catch {
    return false;
  }
};

function slotProblems(input: ProposalInput): string[] {
  const problems: string[] = [];
  const names = input.slots.map((slot) => slot.name);
  for (const slot of input.slots) {
    if (!KeyName.safeParse(slot.name).success) problems.push(`The slot "${slot.name}" needs a key name in capitals, digits and underscores (for example EXA_API_KEY).`);
    if (slot.howToGet !== null && !httpsLink(slot.howToGet)) problems.push(`The slot ${slot.name}'s howToGet must be an https:// page, or null.`);
  }
  const twice = names.filter((name, index) => names.indexOf(name) !== index);
  if (twice.length > 0) problems.push(`Each slot needs its own name; ${[...new Set(twice)].join(', ')} is listed twice.`);
  const used = usedKeys(input.transport);
  for (const name of used) if (!names.includes(name)) problems.push(`The transport uses the key ${name}, which isn't one of the slots. Add it to slots.`);
  for (const name of names) if (!used.includes(name)) problems.push(`The slot ${name} isn't used in the transport. Bind it ({ "key": "${name}" } in ${where(input.transport)}, or {{key:${name}}} in the ${input.transport.type === 'stdio' ? 'args' : 'URL'}) or remove it.`);
  return problems;
}

/** Literal secrets: the importer's scan of known formats, then values under secret names and random-looking tokens. */
function secretProblems(transport: McpTransport): string[] {
  const problems: string[] = [];
  const literal = (what: string) => `${what} holds a literal value that looks like a key. Never put a key in the proposal: use a slot instead.`;
  for (const hit of scrubSecrets(JSON.stringify({ transport }, null, 2), 'proposal.json').hits) {
    problems.push(`${hit.where.replace(/^transport\./, '')} holds what looks like a key (${hit.pattern}). Never put a key in the proposal: use a slot instead.`);
  }
  for (const [name, value] of Object.entries(valuesOf(transport))) {
    if (!('value' in value)) continue;
    const text = value.value;
    if (placeholders(text).length > 0) problems.push(`${where(transport)}.${name}: in ${where(transport)}, bind a key as { "key": "NAME" } (with "template" for text around it), not {{key:NAME}}.`);
    else if (/^authorization$/i.test(name) && text.trim()) problems.push(`headers.${name} must be a slot ({ "key": "NAME", "template": "Bearer {key}" }), not a value.`);
    else if ((SECRET_NAME.test(name) && text.length >= 8 && !/\s/.test(text)) || keyLike(text)) problems.push(literal(`${where(transport)}.${name}`));
  }
  if (transport.type === 'http') {
    const [beforeQuery = '', query = ''] = transport.url.split('#')[0]!.split('?');
    for (const segment of beforeQuery.split('/').slice(3)) if (keyLike(segment)) problems.push(literal('A part of the URL path'));
    for (const pair of query.split('&').filter(Boolean)) {
      const [name = '', value = ''] = pair.split('=');
      const plain = decodeURIComponentSafe(value);
      if (!plain || placeholders(plain).length > 0) continue;
      if ((SECRET_NAME.test(name) && plain.length >= 8) || keyLike(plain)) problems.push(literal(`The URL's ${name} parameter`));
    }
  } else {
    transport.args.forEach((arg, index) => {
      if (placeholders(arg).length > 0) return;
      const inline = /^--?([\w-]+)=(.*)$/s.exec(arg);
      const flag = inline ? inline[1]! : /^--?([\w-]+)$/.exec(transport.args[index - 1] ?? '')?.[1];
      const value = inline ? inline[2]! : arg;
      const secretFlag = !!flag && SECRET_NAME.test(flag) && (!!inline || !arg.startsWith('-'));
      if (keyLike(value) || (secretFlag && value.length >= 8)) problems.push(literal(`Argument ${index + 1}`));
    });
  }
  return [...new Set(problems)];
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
}

function transportProblems(transport: McpTransport): string[] {
  const problems: string[] = [];
  const leftover = (texts: string[]) => texts.some((text) => REGISTRY_PLACEHOLDER.test(text));
  const values = Object.values(valuesOf(transport)).map((value) => ('value' in value ? value.value : (value.template ?? '')).replaceAll('{key}', ''));
  if (transport.type === 'http') {
    let url: URL | null = null;
    try {
      url = new URL(withoutPlaceholders(transport.url));
    } catch {
      problems.push(`The URL ${transport.url.slice(0, 200)} isn't valid.`);
    }
    if (url && url.protocol !== 'https:') problems.push('A remote server needs an https:// URL.');
    if (url && placeholders(transport.url.split('/').slice(0, 3).join('/')).length > 0) problems.push("A key can't be part of the URL's host.");
    if (leftover([transport.url, ...values])) problems.push(PLACEHOLDER_HELP);
  } else {
    const command = transport.command.trim().toLowerCase();
    if (!COMMANDS.has(command)) problems.push(`A local server runs with npx, uvx or docker (the registry's package commands), not "${transport.command.slice(0, 60)}".`);
    if ([transport.command, ...transport.args].some((part) => SHELL_CHARS.test(part))) problems.push('The command and arguments may not hold shell characters (& | ; < > ^ ` $).');
    if (leftover([...transport.args, ...values])) problems.push(PLACEHOLDER_HELP);
  }
  return problems;
}

const PLACEHOLDER_HELP =
  'Replace each registry {placeholder}: a key becomes a slot ({{key:NAME}} in the URL or args, { "key": "NAME" } in env or headers); a setting gets its plain value, and an optional one is left out.';

/** The package a registry option runs, from its label (`npm · @scope/pkg`). */
const packageOf = (label: string) => label.split(' · ')[1]?.trim() ?? '';
/** A package spec without its version or tag: `pkg@1.2`, `pkg==1.2`, `image:tag`. */
const bare = (spec: string) => spec.replace(/(@[^/@]+|==.+|:[^/:]+)$/, '').toLowerCase();
const commandOf = (command: string) => command.trim().toLowerCase().replace(/\.(cmd|exe)$/, '');
/** A URL's origin and path, placeholders made into wildcards, without its query. */
function urlPattern(url: string): RegExp {
  const base = url.split('#')[0]!.split('?')[0]!.replace(/\/+$/, '').toLowerCase();
  const escaped = withoutPlaceholders(base, '\u0000')
    .replace(/\{[\w.-]+\}/g, '\u0000')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replaceAll('\u0000', '[^/?#]+');
  return new RegExp(`^${escaped}$`);
}
const urlBase = (url: string) => withoutPlaceholders(url.split('#')[0]!.split('?')[0]!.replace(/\/+$/, '').toLowerCase(), 'key');

/** True when the transport is one of the entry's options: the same remote URL, or the same command running the same package. */
export function matchesEntry(transport: McpTransport, entry: RegistryEntry): boolean {
  return entry.options.some((option) => {
    if (option.transport.type === 'http' && transport.type === 'http') return urlPattern(option.transport.url).test(urlBase(transport.url));
    if (option.transport.type !== 'stdio' || transport.type !== 'stdio') return false;
    if (commandOf(option.transport.command) !== commandOf(transport.command)) return false;
    const pkg = bare(packageOf(option.label));
    return pkg !== '' && transport.args.some((arg) => bare(arg) === pkg);
  });
}

/** Suffixes a vendor's GitHub org or domain often carries (`exa-labs`, `tinyfish-io`). */
const OWNER_SUFFIXES = ['labs', 'lab', 'ai', 'hq', 'inc', 'io', 'dev', 'app', 'team', 'org', 'official', 'mcp', 'oss', 'tech', 'co', 'corp', 'cloud', 'api', 'hub'];
/** Words in a need's name or title that don't name a vendor. */
const GENERIC = new Set(['mcp', 'server', 'servers', 'api', 'apis', 'the', 'and', 'for', 'tool', 'tools', 'official', 'remote', 'local']);
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Who owns a registry name's namespace: the GitHub org of `io.github.<org>/…`, else the domain's own label
 * (`ai.tinyfish/…` → `tinyfish`, for tinyfish.ai). The registry verifies both when a server is published.
 */
export function namespaceOwner(registryName: string): string | null {
  const parts = (registryName.split('/')[0] ?? '').toLowerCase().split('.');
  if (parts.length < 2) return null;
  if (parts[0] === 'io' && parts[1] === 'github') return parts[2] || null;
  return parts[1] || null;
}

/** The vendor names a need gives: its name and title, whole and word by word. */
function vendorNames(need: Pick<McpNeed, 'name' | 'title'>): string[] {
  const words = [need.name, need.title ?? ''].flatMap((text) => [squash(text), ...text.toLowerCase().split(/[^a-z0-9]+/)]);
  return [...new Set(words.filter((word) => word.length >= 3 && !GENERIC.has(word)))];
}

/**
 * `official`: the registry namespace's owner is the need's vendor, by its name or title (`exa` matches the org
 * `exa-labs`, `tinyfish` the domain namespace `ai.tinyfish`). Anything else, a third-party namespace or a server from
 * the web, is not official.
 */
export function isOfficial(registryName: string, need: Pick<McpNeed, 'name' | 'title'>): boolean {
  const owner = namespaceOwner(registryName);
  if (!owner) return false;
  const squashed = squash(owner);
  return vendorNames(need).some((vendor) => squashed === vendor || OWNER_SUFFIXES.some((suffix) => squashed === vendor + suffix));
}

/** The URL to probe for sign-in: the query parameters that carry a key are left out. Null when a key sits in the path. */
export function probeUrl(url: string): string | null {
  const [beforeQuery = '', query = ''] = url.split('#')[0]!.split('?');
  if (placeholders(beforeQuery).length > 0) return null;
  const kept = query.split('&').filter((pair) => pair && placeholders(decodeURIComponentSafe(pair)).length === 0);
  return kept.length > 0 ? `${beforeQuery}?${kept.join('&')}` : beforeQuery;
}

/** The transport an `oauth` server is added with: the sign-in replaces the keys, so key headers and key query parameters go. */
export function signInTransport(transport: McpTransport): McpTransport {
  if (transport.type !== 'http') return transport;
  const headers = Object.fromEntries(Object.entries(transport.headers).filter(([, value]) => !('key' in value)));
  return { ...transport, url: probeUrl(transport.url) ?? transport.url, headers };
}

export interface CheckContext {
  need: Pick<McpNeed, 'name' | 'title'>;
  /** Server names already in the app. */
  taken: string[];
  /** Searches the MCP Registry (the app's `searchRegistry`, with the injected fetch in tests). */
  searchRegistry(query: string): Promise<RegistryEntry[]>;
  lookup: Lookup;
  probeSignIn(url: string): Promise<boolean>;
  probeTimeoutMs?: number;
}

/** `schema`: the submission doesn't fit the schema at all, which costs the agent no try. */
export type CheckResult = { ok: true; proposal: McpProposal } | { ok: false; problems: string[]; schema?: true };

async function registryEntry(name: string, ctx: CheckContext): Promise<RegistryEntry | null> {
  const entries = await ctx.searchRegistry(name);
  return entries.find((entry) => entry.name === name) ?? null;
}

/** Checks a submission. Problems go back to the agent; a passing one gets the fields code sets. */
export async function checkProposal(given: unknown, ctx: CheckContext): Promise<CheckResult> {
  const parsed = ProposalInput.safeParse(given);
  if (!parsed.success) return { ok: false, problems: [`The proposal doesn't fit the schema:\n${z.prettifyError(parsed.error)}`], schema: true };
  const input = parsed.data;
  const problems = [...nameProblems(input.name, ctx.taken), ...slotProblems(input), ...secretProblems(input.transport), ...transportProblems(input.transport)];
  const { source } = input;
  if (source.url !== null && !httpsLink(source.url)) problems.push('source.url must be an https:// page, or null.');
  if (source.kind === 'web' && !source.url) problems.push("A server found on the web needs source.url: the vendor's page you read.");
  if (source.kind === 'registry' && !source.registryName) problems.push('A registry server needs source.registryName: its exact name in the MCP Registry.');

  let entry: RegistryEntry | null = null;
  if (source.registryName) {
    try {
      entry = await registryEntry(source.registryName, ctx);
      if (!entry) problems.push(`There is no MCP Registry entry named "${source.registryName}". Use a name exactly as registry_search shows it, or { kind: "web", registryName: null } with the vendor's page.`);
      else if (!matchesEntry(input.transport, entry)) {
        const options = entry.options.map((option) => option.label).join('; ');
        problems.push(`The transport isn't one of ${entry.name}'s options (${options}). Use one of them: the same remote URL, or the same command and package.`);
      }
    } catch (error) {
      problems.push(`Couldn't check the MCP Registry: ${(error as Error).message}`);
    }
  }

  // The probe is a request to a URL the agent chose: the same public-https rule as web_fetch first.
  let probed: string | null = null;
  if (input.transport.type === 'http' && problems.length === 0) {
    probed = probeUrl(input.transport.url);
    const refused = await urlProblem(withoutPlaceholders(probed ?? input.transport.url), ctx.lookup);
    if (refused) problems.push(`The server URL can't be used: ${refused}`);
  }
  if (problems.length > 0) return { ok: false, problems };

  const signIn = probed ? await probe(probed, ctx) : false;
  const official = entry ? isOfficial(entry.name, ctx.need) : false;
  return { ok: true, proposal: McpProposal.parse({ ...input, signIn, runsLocally: input.transport.type === 'stdio', official }) };
}

async function probe(url: string, ctx: CheckContext): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), ctx.probeTimeoutMs ?? 15_000)));
  try {
    return await Promise.race([ctx.probeSignIn(url).catch(() => false), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
