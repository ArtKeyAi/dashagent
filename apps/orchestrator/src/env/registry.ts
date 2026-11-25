import { McpInstallOption, RegistryEntry, type BoundValue, type McpVariable } from '@dashagent/types';
import { z } from 'zod';

/**
 * The official MCP Registry (registry.modelcontextprotocol.io), read-only.
 *
 * Each server becomes a RegistryEntry whose options are ready-to-run transports with
 * placeholders. Every `{name}` in an option's args, env values, header values or URL is a
 * variable listed once in `variables`; `mcp.add` receives the transport with them filled in.
 * A value that is exactly `{name}` can be bound to a stored key. An env var or header whose
 * optional variable is left empty is dropped. Optional arguments that need input are left
 * out here, because they can't be dropped cleanly later.
 */

const REGISTRY_URL = 'https://registry.modelcontextprotocol.io/v0/servers';
const PAGE_SIZE = 30;
const TIMEOUT_MS = 15_000;

// Lenient schemas: unknown fields pass, most fields are optional, and an entry that still
// doesn't fit is skipped rather than failing the page.
const Input = z.object({
  description: z.string().optional(),
  isRequired: z.boolean().optional(),
  isSecret: z.boolean().optional(),
  default: z.string().optional(),
  value: z.string().optional(),
});
type Input = z.infer<typeof Input>;
const Templated = Input.extend({ variables: z.record(z.string(), Input).optional() });
type Templated = z.infer<typeof Templated>;
const KeyValue = Templated.extend({ name: z.string().min(1) });
type KeyValue = z.infer<typeof KeyValue>;
const Argument = Templated.extend({ type: z.string(), name: z.string().optional(), valueHint: z.string().optional() });
type Argument = z.infer<typeof Argument>;

const Package = z.object({
  registryType: z.string(),
  identifier: z.string().min(1),
  version: z.string().optional(),
  transport: z.object({ type: z.string() }).optional(),
  runtimeArguments: z.array(Argument).optional(),
  packageArguments: z.array(Argument).optional(),
  environmentVariables: z.array(KeyValue).optional(),
});
type Package = z.infer<typeof Package>;

const Remote = z.object({
  type: z.string(),
  url: z.string(),
  headers: z.array(KeyValue).optional(),
  variables: z.record(z.string(), Input).optional(),
});
type Remote = z.infer<typeof Remote>;

const Item = z.object({
  server: z.object({
    name: z.string(),
    title: z.string().optional(),
    description: z.string(),
    version: z.string(),
    websiteUrl: z.string().optional(),
    repository: z.object({ url: z.string() }).optional(),
    packages: z.array(Package).optional(),
    remotes: z.array(Remote).optional(),
  }),
  _meta: z
    .object({ 'io.modelcontextprotocol.registry/official': z.object({ isLatest: z.boolean().optional() }).optional() })
    .optional(),
});

const Page = z.object({
  servers: z.array(z.unknown()),
  metadata: z.object({ nextCursor: z.string().optional() }).optional(),
});

type Variables = Map<string, McpVariable>;

const PLACEHOLDERS = /\{([\w.-]+)\}/g;
const hasPlaceholder = (value: string) => /\{[\w.-]+\}/.test(value);

function addVariable(variables: Variables, name: string, input: Input): void {
  if (variables.has(name)) return;
  variables.set(name, {
    name,
    description: input.description ?? null,
    required: input.isRequired ?? false,
    secret: input.isSecret ?? false,
    default: input.default ?? null,
  });
}

/**
 * A fixed value with its `{placeholders}` listed, or a `{name}` placeholder for the user to fill.
 * A placeholder takes the outer input's description and flags unless its own entry in
 * `variables` says otherwise (some publishers leave the map out).
 */
function render(name: string, input: Templated, variables: Variables): string {
  if (input.value === undefined) {
    addVariable(variables, name, input);
    return `{${name}}`;
  }
  for (const [, inner] of input.value.matchAll(PLACEHOLDERS)) {
    if (inner) addVariable(variables, inner, { ...input, ...input.variables?.[inner] });
  }
  return input.value;
}

function renderValues(items: KeyValue[] = [], variables: Variables): Record<string, BoundValue> {
  return Object.fromEntries(items.map((item) => [item.name, { value: render(item.name, item, variables) }]));
}

/** Command-line tokens; a named argument is two tokens, so no shell or `=` parsing is needed. */
function renderArgs(args: Argument[] = [], variables: Variables): string[] {
  const tokens: string[] = [];
  for (const arg of args) {
    const needsInput = arg.value === undefined || hasPlaceholder(arg.value);
    if (needsInput && !arg.isRequired) continue;
    const flag = arg.type === 'named' ? arg.name : undefined;
    const value = render(arg.valueHint ?? flag?.replace(/^-+/, '') ?? 'value', arg, variables);
    tokens.push(...(flag ? [flag, value] : [value]));
  }
  return tokens;
}

/**
 * Docker `-e NAME={value}` arguments become environment variables passed by name, so a secret
 * stays off the command line and can come from the keychain.
 */
function splitDockerEnv(args: Argument[] = []): { args: Argument[]; env: KeyValue[] } {
  const env: KeyValue[] = [];
  const rest = args.filter((arg) => {
    const isEnvFlag = arg.type === 'named' && (arg.name === '-e' || arg.name === '--env');
    const match = isEnvFlag && arg.value && hasPlaceholder(arg.value) ? /^(\w+)=(.*)$/s.exec(arg.value) : null;
    if (match?.[1] && match[2] !== undefined) env.push({ ...arg, name: match[1], value: match[2] });
    return !match;
  });
  return { args: rest, env };
}

/** OCI identifiers usually carry their tag; older entries put it in `version`. */
function ociImage(identifier: string, version: string | undefined): string {
  return !version || /@sha256:|:[^/]+$/.test(identifier) ? identifier : `${identifier}:${version}`;
}

function packageOption(pkg: Package): McpInstallOption | null {
  if (pkg.transport && pkg.transport.type !== 'stdio') return null;
  const docker = pkg.registryType === 'oci' ? splitDockerEnv(pkg.runtimeArguments) : { args: pkg.runtimeArguments, env: [] };
  const variables: Variables = new Map();
  const runtimeArgs = renderArgs(docker.args, variables);
  const env = renderValues([...(pkg.environmentVariables ?? []), ...docker.env], variables);
  const packageArgs = renderArgs(pkg.packageArguments, variables);
  const { identifier, version } = pkg;

  let run: { kind: McpInstallOption['kind']; label: string; command: string; args: string[] };
  if (pkg.registryType === 'npm') {
    const spec = version ? `${identifier}@${version}` : identifier;
    run = { kind: 'npm', label: `npm · ${identifier}`, command: 'npx', args: ['-y', ...runtimeArgs, spec] };
  } else if (pkg.registryType === 'pypi') {
    const spec = version ? `${identifier}@${version}` : identifier;
    run = { kind: 'pypi', label: `PyPI · ${identifier}`, command: 'uvx', args: [...runtimeArgs, spec] };
  } else if (pkg.registryType === 'oci') {
    const image = ociImage(identifier, version);
    // `-e NAME` with no value hands the variable from Docker's own environment to the container.
    const passEnv = Object.keys(env).flatMap((name) => ['-e', name]);
    run = { kind: 'docker', label: `Docker · ${image}`, command: 'docker', args: ['run', '-i', '--rm', ...runtimeArgs, ...passEnv, image] };
  } else {
    return null;
  }

  return {
    kind: run.kind,
    label: run.label,
    transport: { type: 'stdio', command: run.command, args: [...run.args, ...packageArgs], env },
    variables: [...variables.values()],
  };
}

function remoteOption(remote: Remote): McpInstallOption | null {
  if (remote.type !== 'streamable-http') return null;
  const variables: Variables = new Map();
  const url = render('url', { value: remote.url, variables: remote.variables }, variables);
  const headers = renderValues(remote.headers, variables);
  return { kind: 'remote', label: `Remote · ${url}`, transport: { type: 'http', url, headers }, variables: [...variables.values()] };
}

/** One registry row as an entry, or null when it isn't the latest version, doesn't parse, or has nothing we can run. */
function toEntry(raw: unknown): RegistryEntry | null {
  const item = Item.safeParse(raw);
  if (!item.success) return null;
  if (item.data._meta?.['io.modelcontextprotocol.registry/official']?.isLatest === false) return null;
  const { server } = item.data;

  const options = [...(server.packages ?? []).map(packageOption), ...(server.remotes ?? []).map(remoteOption)].flatMap(
    (option) => {
      const checked = McpInstallOption.safeParse(option);
      return checked.success ? [checked.data] : [];
    },
  );
  if (options.length === 0) return null;

  const entry = RegistryEntry.safeParse({
    name: server.name,
    title: server.title || null,
    description: server.description,
    version: server.version,
    websiteUrl: server.websiteUrl || null,
    repositoryUrl: server.repository?.url || null,
    options,
  });
  return entry.success ? entry.data : null;
}

export interface RegistryPage {
  entries: RegistryEntry[];
  nextCursor: string | null;
}

export function parseRegistryPage(raw: unknown): RegistryPage {
  const page = Page.safeParse(raw);
  if (!page.success) throw new Error("The MCP Registry sent an answer we can't read.");
  const entries: RegistryEntry[] = [];
  for (const item of page.data.servers) {
    const entry = toEntry(item);
    if (entry && !entries.some((existing) => existing.name === entry.name)) entries.push(entry);
  }
  return { entries, nextCursor: page.data.metadata?.nextCursor ?? null };
}

/** Searches server names (the registry matches substrings). An empty query lists every server. */
export async function searchRegistry(query: string, cursor: string | null, fetchImpl: typeof fetch = fetch): Promise<RegistryPage> {
  const search = query.trim();
  if (search.length > 0 && search.length < 3) throw new Error('Type at least 3 characters to search the MCP Registry.');

  const url = new URL(REGISTRY_URL);
  url.searchParams.set('version', 'latest');
  url.searchParams.set('limit', String(PAGE_SIZE));
  if (search) url.searchParams.set('search', search);
  if (cursor) url.searchParams.set('cursor', cursor);

  let response: Response;
  try {
    response = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new Error(`Couldn't reach the MCP Registry: ${(error as Error).message}`);
  }
  if (!response.ok) throw new Error(`The MCP Registry answered with HTTP ${response.status}.`);
  return parseRegistryPage(await response.json());
}
