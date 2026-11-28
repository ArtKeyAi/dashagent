import { z } from 'zod';
import { PipelineId } from './pipelines';

/** The shared environment: keys, company basics, MCP servers and shared tools. */

/** Key names are environment-variable names, because that's how pipelines receive them. */
export const KeyName = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/, 'Use capitals, digits and underscores, starting with a letter.');

/** A pipeline whose setup links a stored key, and the declared names it receives the key under. */
export const KeyUse = z.object({
  pipelineId: PipelineId,
  name: z.string(),
  keyNames: z.array(z.string()),
});
export type KeyUse = z.infer<typeof KeyUse>;

export const KeyInfo = z.object({
  name: KeyName,
  label: z.string().nullable(),
  updatedAt: z.number(),
  /**
   * The pipelines whose setup links this key (a link, not a copy: a new value reaches all of them). Only `keys.list`
   * fills it; agents and MCP servers that use the key aren't counted.
   */
  usedBy: z.array(KeyUse).optional(),
});
export type KeyInfo = z.infer<typeof KeyInfo>;

export const CompanyBasics = z.object({
  name: z.string().max(200),
  website: z.string().max(500),
  description: z.string().max(4000),
  country: z.string().max(100),
  currency: z.string().max(10),
  language: z.string().max(100),
});
export type CompanyBasics = z.infer<typeof CompanyBasics>;

/**
 * A value given to an MCP server: a stored key (by name) or a plain, non-secret value.
 * A key can sit inside a larger value through `template`, where `{key}` marks the spot
 * (for example `Bearer {key}`).
 */
export const BoundValue = z.union([
  z.object({ key: KeyName, template: z.string().includes('{key}').optional() }),
  z.object({ value: z.string() }),
]);
export type BoundValue = z.infer<typeof BoundValue>;

export const McpTransport = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('stdio'),
    command: z.string().min(1),
    args: z.array(z.string()),
    env: z.record(z.string(), BoundValue),
  }),
  z.object({
    type: z.literal('http'),
    url: z.url(),
    headers: z.record(z.string(), BoundValue),
  }),
]);
export type McpTransport = z.infer<typeof McpTransport>;

export const McpServer = z.object({
  id: z.string(),
  /** Short name the agents see, for example "github". */
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  title: z.string().nullable(),
  /** The official MCP Registry name it came from, if any. */
  registryName: z.string().nullable(),
  transport: McpTransport,
  addedAt: z.number(),
  /** `oauth`: an HTTP server you sign in to in the browser (Dashagent's own sign-in, tokens in the keychain). Absent means none. */
  auth: z.enum(['none', 'oauth']).optional(),
  /** For an `oauth` server: whether a sign-in is stored. Only `mcp.list` fills it. */
  signedIn: z.boolean().optional(),
  /** The pipelines that link this server, and the needs it meets there. Only `mcp.list` fills it. */
  usedBy: z.array(z.object({ pipelineId: PipelineId, name: z.string(), needs: z.array(z.string()) })).optional(),
});
export type McpServer = z.infer<typeof McpServer>;

/** A variable a registry server asks for (an environment variable, header or argument). */
export const McpVariable = z.object({
  name: z.string(),
  description: z.string().nullable(),
  required: z.boolean(),
  secret: z.boolean(),
  default: z.string().nullable(),
});
export type McpVariable = z.infer<typeof McpVariable>;

/** One way to run a registry server: a package (npm, PyPI, Docker…) or a remote endpoint. */
export const McpInstallOption = z.object({
  kind: z.enum(['npm', 'pypi', 'docker', 'remote', 'other']),
  label: z.string(),
  /** The transport with every variable still unbound; `mcp.add` binds them. */
  transport: McpTransport,
  variables: z.array(McpVariable),
});
export type McpInstallOption = z.infer<typeof McpInstallOption>;

export const RegistryEntry = z.object({
  name: z.string(),
  title: z.string().nullable(),
  description: z.string(),
  version: z.string(),
  websiteUrl: z.string().nullable(),
  repositoryUrl: z.string().nullable(),
  options: z.array(McpInstallOption),
});
export type RegistryEntry = z.infer<typeof RegistryEntry>;

export const McpTestResult = z.object({
  ok: z.boolean(),
  tools: z.array(z.object({ name: z.string(), description: z.string().nullable() })),
  error: z.string().nullable(),
  durationMs: z.number(),
  /** True when an HTTP server answered that it needs a sign-in (401 with OAuth metadata). */
  needsSignIn: z.boolean().optional(),
});
export type McpTestResult = z.infer<typeof McpTestResult>;

export const ToolId = z.enum(['ffmpeg', 'chrome', 'python', 'node']);
export type ToolId = z.infer<typeof ToolId>;

export const ToolCheck = z.object({
  id: ToolId,
  name: z.string(),
  found: z.boolean(),
  version: z.string().nullable(),
  path: z.string().nullable(),
  install: z.object({
    manager: z.enum(['winget', 'brew', 'apt']).nullable(),
    /** The exact command the Install button runs in a visible terminal. */
    command: z.string().nullable(),
    url: z.string(),
  }),
});
export type ToolCheck = z.infer<typeof ToolCheck>;

/** What a visible-terminal action started. */
export const TerminalLaunch = z.object({
  started: z.boolean(),
  command: z.string(),
  error: z.string().nullable(),
});
export type TerminalLaunch = z.infer<typeof TerminalLaunch>;
