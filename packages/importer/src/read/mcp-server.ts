import { asString, isRecord, parseJson, readText } from '../files';
import { keyName, slug } from '../names';
import { addKey, note, type Bag } from './collect';
import { addMcpFile, addMcpServer } from './mcp';
import type { PluginMeta } from './plugin';

/**
 * An MCP server as a source: a registry `server.json` or an `.mcp.json` snippet. A registry entry prefers a remote
 * (nothing runs on this computer); a package becomes a stdio server that runs `npx`, `uvx` or `docker`.
 */
export async function readMcpSource(bag: Bag, entry: string): Promise<PluginMeta> {
  const value = parseJson((await readText(bag.root, entry)) ?? '');
  if (!isRecord(value)) throw new Error(`${entry} isn't valid JSON.`);
  bag.handled.add(entry);
  if (!isRegistryValue(value)) {
    addMcpFile(bag, value, entry);
    const first = bag.mcp[0]?.server.name ?? 'mcp-server';
    return { name: first, title: null, description: null, version: null, author: null, license: null };
  }

  const name = asString(value.name) ?? 'mcp-server';
  const serverName = slug(name.split('/').pop() ?? name, 'server');
  const website = asString(value.websiteUrl);
  if (website) note(bag, `Website: ${website} (a link, not a host the server reaches).`);
  const remotes = (Array.isArray(value.remotes) ? value.remotes : []).filter(isRecord);
  const packages = (Array.isArray(value.packages) ? value.packages : []).filter(isRecord);
  const remote = remotes.find((item) => asString(item.url));
  if (remote) {
    addMcpServer(bag, { name: serverName, raw: remoteEntry(bag, remote, entry), file: entry, transport: asString(remote.type) ?? 'remote' });
    if (packages.length > 0) note(bag, `Also published as a package (${packages.map((item) => asString(item.identifier)).join(', ')}) that runs on this computer; the remote was chosen.`);
  } else if (packages[0]) {
    const raw = packageEntry(bag, packages[0], entry);
    if (raw) addMcpServer(bag, { name: serverName, raw, file: entry, transport: 'stdio' });
  } else {
    note(bag, 'The registry entry has no remote and no package; there is nothing to run.');
  }
  return {
    name,
    title: asString(value.title),
    description: asString(value.description),
    version: asString(value.version),
    author: null,
    license: null,
  };
}

function isRegistryValue(value: Record<string, unknown>): boolean {
  if (typeof value.$schema === 'string' && value.$schema.includes('modelcontextprotocol.io/schemas')) return true;
  return typeof value.name === 'string' && (Array.isArray(value.packages) || Array.isArray(value.remotes));
}

/** `{var}` placeholders become `${VAR}` keys; secret inputs and required ones without a default are keys. */
function fill(bag: Bag, template: string, variables: unknown, file: string): string {
  return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, variable: string) => {
    const spec = isRecord(variables) && isRecord(variables[variable]) ? variables[variable] : {};
    const name = keyName(variable);
    addKey(bag, name, file, { description: asString(spec.description), required: spec.isRequired !== false });
    return `\${${name}}`;
  });
}

function remoteEntry(bag: Bag, remote: Record<string, unknown>, file: string): Record<string, unknown> {
  const headers: Record<string, string> = {};
  for (const header of Array.isArray(remote.headers) ? remote.headers.filter(isRecord) : []) {
    const headerName = asString(header.name);
    if (!headerName) continue;
    const value = asString(header.value);
    if (value) headers[headerName] = fill(bag, value, header.variables, file);
    else if (header.isSecret === true || header.isRequired === true) {
      const name = addKey(bag, headerName, file, { description: asString(header.description), required: header.isRequired !== false });
      if (name) headers[headerName] = `\${${name}}`;
    }
  }
  // URL variables take their defaults; one without a default leaves an invalid URL, and the server is left out.
  const url = (asString(remote.url) ?? '').replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, variable: string) => {
    const spec = isRecord(remote.variables) && isRecord(remote.variables[variable]) ? remote.variables[variable] : {};
    return asString(spec.default) ?? match;
  });
  return { type: 'http', url, headers };
}

function packageEntry(bag: Bag, pkg: Record<string, unknown>, file: string): Record<string, unknown> | null {
  const id = asString(pkg.identifier);
  if (!id) return null;
  const version = asString(pkg.version);
  const registry = asString(pkg.registryType) ?? 'npm';
  const hint = asString(pkg.runtimeHint);
  const args = (list: unknown) =>
    (Array.isArray(list) ? list.filter(isRecord) : []).flatMap((arg) => {
      const value = asString(arg.value) ?? asString(arg.default) ?? asString(arg.valueHint);
      if (!value) return [];
      return arg.type === 'named' && asString(arg.name) ? [String(arg.name), value] : [value];
    });
  let command: string;
  let base: string[];
  if (registry === 'pypi' || hint === 'uvx') [command, base] = ['uvx', [version ? `${id}==${version}` : id]];
  else if (registry === 'oci' || hint === 'docker') [command, base] = ['docker', ['run', '-i', '--rm', ...args(pkg.runtimeArguments), version && !id.includes(':') ? `${id}:${version}` : id]];
  else if (registry === 'npm' || hint === 'npx') [command, base] = ['npx', ['-y', version ? `${id}@${version}` : id]];
  else {
    note(bag, `The package ${id} (${registry}) can't be run by the importer's rules; it was left out.`);
    return null;
  }
  const env: Record<string, string> = {};
  for (const variable of Array.isArray(pkg.environmentVariables) ? pkg.environmentVariables.filter(isRecord) : []) {
    const name = asString(variable.name);
    if (!name) continue;
    const fallback = asString(variable.default);
    if (variable.isSecret !== true && fallback) env[name] = fallback;
    else env[name] = `\${${addKey(bag, name, file, { description: asString(variable.description), required: variable.isRequired === true }) ?? name}}`;
  }
  return { command, args: [...base, ...args(pkg.packageArguments)], env };
}
