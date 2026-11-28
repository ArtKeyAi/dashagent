import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { copySource, listFiles, projectMcpEntries, regenerateNativeFiles } from '@dashagent/importer';
import { loadPipeline } from '@dashagent/pipeline';
import type { BoundValue, McpServer, McpTransport, PipelineDeclares, PipelineSetup } from '@dashagent/types';
import type { CallOrigin, ServiceContext } from '../context';
import {
  envNames,
  envValue,
  isInside,
  mcpEntryNames,
  mcpEntryValues,
  projectMcpPath,
  readProjectMcp,
  referencedName,
  sourcePlace,
  type SourcePlace,
} from '../env/source-values';
import type { HandlerGroup } from '../handlers';
import type { PipelineInternals } from '../pipelines';
import { findPackages } from '../pipelines/deps';
import { noteAppWrite } from '../pipelines/edit/app-writes';
import { requirementIds } from '../pipelines/requirements';
import { boundKey, linkedServer, linkSetup, readSetup, saveSetup } from '../pipelines/setup';
import { removeTree } from '../remove-tree';

/**
 * Connecting what an imported pipeline needs (import gaps, "Onboarding: Connect"): link same-named shared servers and
 * stored keys ("Import from Dashagent"), import values from the source project on the user's click ("Import from
 * <project>"), copy back files switched off at accept ("Include from source"), and say which items the source project
 * could meet (`sourceHas`, names only). Values go from the project's files to the keychain and nowhere else: never into
 * a result, an error, a log, app data or the pipeline folder.
 */

export type ConnectMethods = 'env.importFromDashagent' | 'env.importFromSource' | 'imports.includeFromSource';

export interface ConnectOptions {
  context: Pick<ServiceContext, 'dataDir' | 'settings' | 'keychain' | 'call'>;
  pipelines: Pick<PipelineInternals, 'entry' | 'setSource'>;
  homeDir?: string;
  now?: () => number;
}

/** How long `sourceHas` reuses what it read: the requirements check asks for every item, often. */
const SOURCE_CACHE_MS = 5_000;
const MAX_VALUE = 4096;

const fromDashboard = (origin?: CallOrigin) => origin?.by === 'dashboard' || !!origin?.fromDashboard;
const valuesOf = (transport: McpTransport): Record<string, BoundValue> => (transport.type === 'stdio' ? transport.env : transport.headers);
const keyOf = (value: BoundValue): string | null => ('key' in value ? value.key : null);

/**
 * Adds links to a pipeline's setup and takes what it links off "Run without it" (a linked item is meant to be used).
 * Accept and the connect handlers' callers check the links are allowed.
 */
export function linkAndClear(dataDir: string, pipelineId: string, links: { keys?: Record<string, string>; mcp?: Record<string, string> }): void {
  const keys = links.keys ?? {};
  const mcp = links.mcp ?? {};
  if (Object.keys(keys).length + Object.keys(mcp).length === 0) return;
  const setup = linkSetup(dataDir, pipelineId, { keys, mcp });
  const cleared = new Set([...Object.keys(keys).map((name) => `key:${name}`), ...Object.keys(mcp).map((name) => `mcp:${name}`)]);
  if (setup.skip?.some((id) => cleared.has(id))) saveSetup(dataDir, pipelineId, { ...setup, skip: setup.skip.filter((id) => !cleared.has(id)) });
}

export function createConnect({ context, pipelines, homeDir = homedir(), now = Date.now }: ConnectOptions) {
  const { dataDir } = context;
  const listedKeys = () => context.settings.get().keys.map((key) => key.name);
  const servers = () => context.settings.get().mcpServers;
  /** Listed in the settings and really in the keychain. */
  const isStored = async (name: string) => listedKeys().includes(name) && (await context.keychain.get(name)) !== null;

  async function declaresOf(folder: string): Promise<PipelineDeclares> {
    const loaded = await loadPipeline(folder);
    if (!loaded.ok) throw new Error(`This pipeline doesn't load: ${loaded.problems.map((problem) => `${problem.file}: ${problem.message}`).join(' ')}`);
    return loaded.pipeline.declares;
  }

  /**
   * Saves links through `pipelines.setSetup` (which checks them against reservations) and takes them off "Run without
   * it". Returns the setup; with nothing to link, the setup as it is.
   */
  async function saveLinks(pipelineId: string, folder: string, declares: PipelineDeclares, keys: Record<string, string>, mcp: Record<string, string>): Promise<PipelineSetup> {
    if (Object.keys(keys).length + Object.keys(mcp).length === 0) return context.call('pipelines.setup', { pipelineId });
    const saved = readSetup(dataDir, pipelineId).skip ?? [];
    const cleared = new Set([...Object.keys(keys).map((name) => `key:${name}`), ...Object.keys(mcp).map((name) => `mcp:${name}`)]);
    const known = requirementIds(declares, findPackages(folder));
    const skip = saved.some((id) => cleared.has(id)) ? { skip: saved.filter((id) => !cleared.has(id) && known.has(id)) } : {};
    return context.call('pipelines.setSetup', { pipelineId, keys, mcp, ...skip });
  }

  // ---- Import from Dashagent ----------------------------------------------------------------------

  /** Links every missing MCP need to a shared server of its name, and every missing key to a stored key of its name. */
  async function importFromDashagent({ pipelineId }: { pipelineId: string }, origin?: CallOrigin): Promise<PipelineSetup> {
    if (fromDashboard(origin)) throw new Error('Only you can link servers and keys, from the app or in your own words in the chat.');
    const item = pipelines.entry(pipelineId);
    const declares = await declaresOf(item.folder);
    const setup = readSetup(dataDir, item.id);
    const stored = listedKeys();
    const mcp: Record<string, string> = {};
    for (const need of declares.requirements.mcp ?? []) {
      if (declares.mcpServers.some((server) => server.name === need.name)) continue;
      const linked = linkedServer(setup, need.name);
      if (linked && servers().some((server) => server.id === linked)) continue;
      const same = servers().find((server) => server.name === need.name);
      if (same) mcp[need.name] = same.id;
    }
    const keys: Record<string, string> = {};
    for (const key of declares.keys) {
      const bound = boundKey(setup, key.name);
      if (bound && stored.includes(bound)) continue;
      if (stored.includes(key.name)) keys[key.name] = key.name;
    }
    return saveLinks(item.id, item.folder, declares, keys, mcp);
  }

  // ---- Import from the source project -------------------------------------------------------------

  /**
   * Reads, on this call only, the values the named requirements need from the source project, stores them in the
   * keychain and links them. `key:NAME` reads the `.env` line; `mcp:<need>` reads the env or header values of that entry
   * in the project `.mcp.json` (and adds the entry as a shared server when the app has none of its name). A script's
   * key with the same name as a server's key slot links to that slot's stored key, so the value is imported once.
   */
  async function importFromSource(
    { pipelineId, items }: { pipelineId: string; items: string[] },
    origin?: CallOrigin,
  ): Promise<{ imported: string[]; missing: string[]; setup: PipelineSetup }> {
    if (fromDashboard(origin)) throw new Error('Only you can import values from the source project, from the app or in your own words in the chat.');
    const item = pipelines.entry(pipelineId);
    const place = sourcePlace(item.source);
    if (!place) throw new Error("This pipeline wasn't imported from a folder on this computer, so there's no project to import values from.");
    const declares = await declaresOf(item.folder);
    const setup = readSetup(dataDir, item.id);
    const mcpPath = projectMcpPath(place, homeDir);
    const mcpText = readProjectMcp(mcpPath);
    const mcpFile = mcpPath ? relative(place.sourceDir, mcpPath).split(sep).join('/') : '.mcp.json';
    const label = `Imported from ${basename(place.sourceDir)}`;
    const imported = new Set<string>();
    const missing = new Set<string>();
    const keyLinks: Record<string, string> = {};
    const mcpLinks: Record<string, string> = {};

    /**
     * A value from the project entry: a `${NAME}` reference reads NAME from the `.env` files instead. A value that still
     * holds a placeholder (`Bearer ${KEY}`, `${KEY:-x}`) isn't a value, so it's never stored.
     */
    const entryValue = (need: string, variable: string): string | null => {
      const raw = mcpText ? mcpEntryValues(mcpText, need)[variable] : undefined;
      if (raw === undefined) return null;
      const name = referencedName(raw);
      const value = name ? envValue(place, homeDir, name) : raw;
      return value === null || value.includes('${') ? null : value;
    };

    /**
     * Stores a value under `name`, or under the same value's existing name; a name holding a different value is never
     * overwritten (`NAME_2` then). Returns the name used, or null when the value can't be stored.
     */
    async function store(name: string, value: string): Promise<string | null> {
      if (value.length < 1 || value.length > MAX_VALUE) return null;
      for (let n = 1; n <= 9; n++) {
        const candidate = n === 1 ? name : `${name.slice(0, 61)}_${n}`;
        const current = listedKeys().includes(candidate) ? await context.keychain.get(candidate) : null;
        if (current === value) return candidate;
        if (current !== null) continue;
        try {
          await context.call('keys.set', { name: candidate, value, label });
        } catch {
          // Never the value, nor an error that might quote it.
          throw new Error(`Couldn't store ${candidate} in the keychain.`);
        }
        return candidate;
      }
      return null;
    }

    /** The shared server each need is linked to now (saved links and this call's). */
    const linkedServers = (): Array<{ need: string; server: McpServer }> =>
      (declares.requirements.mcp ?? []).flatMap((need) => {
        const id = mcpLinks[need.name] ?? linkedServer(setup, need.name);
        const server = id ? servers().find((candidate) => candidate.id === id) : undefined;
        return server ? [{ need: need.name, server }] : [];
      });

    // MCP needs first, so a script's key with a slot's name can share the slot's key.
    for (const id of items.filter((value) => value.startsWith('mcp:'))) {
      const name = id.slice(4);
      const need = (declares.requirements.mcp ?? []).find((candidate) => candidate.name === name);
      if (!need) {
        missing.add(name);
        continue;
      }
      if (declares.mcpServers.some((server) => server.name === name)) continue;
      const linkedId = linkedServer(setup, name);
      const existing = servers().find((server) => server.id === linkedId) ?? servers().find((server) => server.name === name);
      let server: McpServer;
      if (existing) {
        // Fill the key slots it still lacks, by variable or header name.
        server = existing;
        for (const [variable, value] of Object.entries(valuesOf(existing.transport))) {
          const slot = keyOf(value);
          if (!slot || (await isStored(slot))) continue;
          const found = entryValue(name, variable);
          const storedAs = found === null ? null : await store(slot, found);
          if (storedAs) imported.add(storedAs);
          else missing.add(slot);
        }
      } else {
        const entry = mcpText ? projectMcpEntries(mcpText, mcpFile, [name])[0] : undefined;
        if (!entry?.transport) {
          missing.add(name);
          continue;
        }
        // Each slot reads the project's value, or the stored key a declared key of its name is linked to already.
        const bound: Record<string, BoundValue> = {};
        for (const [variable, value] of Object.entries(valuesOf(entry.transport))) {
          const slot = keyOf(value);
          bound[variable] = value;
          if (!slot) continue;
          const declared = boundKey(setup, slot);
          if (declares.keys.some((key) => key.name === slot) && declared && (await isStored(declared))) {
            bound[variable] = { ...value, key: declared } as BoundValue;
            continue;
          }
          const found = entryValue(name, variable);
          const storedAs = found === null ? null : await store(slot, found);
          if (storedAs) {
            bound[variable] = { ...value, key: storedAs } as BoundValue;
            imported.add(storedAs);
          } else {
            missing.add(slot);
          }
        }
        const transport: McpTransport = entry.transport.type === 'stdio' ? { ...entry.transport, env: bound } : { ...entry.transport, headers: bound };
        server = await context.call('mcp.add', { name, title: need.title ?? null, registryName: null, transport });
      }
      mcpLinks[name] = server.id;
      imported.add(name);
    }

    /** The stored key of a linked server's slot named like a declared key (by slot or variable name), filling it if it can. */
    async function slotKey(name: string, fill: boolean): Promise<string | null> {
      for (const { need, server } of linkedServers()) {
        for (const [variable, value] of Object.entries(valuesOf(server.transport))) {
          const slot = keyOf(value);
          if (!slot || (slot !== name && variable !== name)) continue;
          if (await isStored(slot)) return slot;
          if (!fill) continue;
          const found = entryValue(need, variable);
          const storedAs = found === null ? null : await store(slot, found);
          if (storedAs) {
            imported.add(storedAs);
            return storedAs;
          }
        }
      }
      return null;
    }

    for (const id of items.filter((value) => value.startsWith('key:'))) {
      const name = id.slice(4);
      if (!declares.keys.some((key) => key.name === name)) {
        missing.add(name);
        continue;
      }
      const bound = keyLinks[name] ?? boundKey(setup, name);
      if (bound && (await isStored(bound))) continue;
      let storedAs = await slotKey(name, true);
      if (!storedAs) {
        // The `.env` line, else the variable in the project entry of a server the pipeline needs.
        const fromEnv = envValue(place, homeDir, name);
        const fromEntry = () => {
          for (const need of declares.requirements.mcp ?? []) {
            const value = entryValue(need.name, name);
            if (value !== null) return value;
          }
          return null;
        };
        const value = fromEnv ?? fromEntry();
        storedAs = value === null ? null : await store(name, value);
      }
      if (storedAs) {
        keyLinks[name] = storedAs;
        imported.add(name);
      } else {
        missing.add(name);
      }
    }

    // Every other declared key still unlinked shares a linked server's slot of its name.
    for (const key of declares.keys) {
      if (keyLinks[key.name]) continue;
      const bound = boundKey(setup, key.name);
      if (bound && (await isStored(bound))) continue;
      const slot = await slotKey(key.name, false);
      if (slot) {
        keyLinks[key.name] = slot;
        imported.add(key.name);
      }
    }

    const saved = await saveLinks(item.id, item.folder, declares, keyLinks, mcpLinks);
    cache.delete(item.id);
    return { imported: [...imported], missing: [...missing].filter((name) => !imported.has(name)), setup: saved };
  }

  // ---- Include from source ------------------------------------------------------------------------

  /**
   * Copies pipeline paths from where the pipeline was imported from, through the safe copy's filter: an outside file or
   * skill by the source record's mapping (the whole skill folder), anything else from the source folder (a gitignored
   * file a step needs, say). A file already in the pipeline folder stays as it is.
   */
  async function includeFromSource({ pipelineId, paths }: { pipelineId: string; paths: string[] }, origin?: CallOrigin): Promise<{ included: string[]; missing: string[] }> {
    if (fromDashboard(origin)) throw new Error('Only you can copy files from the source project, from the app or in your own words in the chat.');
    const item = pipelines.entry(pipelineId);
    const record = item.source;
    const place = sourcePlace(record);
    if (!record || !place) throw new Error("This pipeline wasn't imported from a folder on this computer, so there's nothing to include from it. Update it from source instead.");
    const asked: Array<{ path: string; from: string; to: string; outside: boolean }> = [];
    const missing: string[] = [];
    let skill = false;
    for (const raw of paths) {
      const path = raw.replaceAll('\\', '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
      const parts = path.split('/');
      if (!path || path.startsWith('/') || /^[A-Za-z]:/.test(path) || parts.some((part) => part === '' || part === '.' || part === '..')) {
        missing.push(raw);
        continue;
      }
      const entry = (record.outside ?? []).find((candidate) => path === candidate.to || path.startsWith(`${candidate.to}/`));
      const from = entry ? resolve(place.sourceDir, ...entry.from.split('/')) : resolve(place.sourceDir, ...parts);
      if ((!entry && !isInside(from, place.sourceDir)) || !existsSync(from)) {
        missing.push(raw);
        continue;
      }
      if (entry?.kind === 'skill') skill = true;
      asked.push({ path: raw, from, to: entry ? entry.to : path, outside: !!entry });
    }

    const written: string[] = [];
    const temp = join(dataDir, 'imports', `include-${randomUUID().slice(0, 8)}`);
    try {
      // Outside files follow the repo's .gitignore as the import did; a file from the folder itself is asked for by name.
      for (const outside of [true, false]) {
        const items = asked.filter((wanted) => wanted.outside === outside).map(({ from, to }) => ({ path: from, to }));
        if (items.length === 0) continue;
        const dest = join(temp, outside ? 'o' : 'f');
        await copySource({ type: 'paths', items }, dest, undefined, outside ? { gitignoreRoot: place.repoRoot ?? place.sourceDir } : {});
        for (const path of await listFiles(dest)) {
          const target = join(item.folder, ...path.split('/'));
          if (existsSync(target)) continue;
          mkdirSync(dirname(target), { recursive: true });
          copyFileSync(join(dest, ...path.split('/')), target);
          written.push(path);
        }
      }
    } finally {
      removeTree(temp);
    }
    if (skill && written.length > 0) {
      const work = join(dataDir, 'imports', `include-${randomUUID().slice(0, 8)}-rs`);
      const generated = await regenerateNativeFiles(item.folder, work, record.generated.filter((path) => existsSync(join(item.folder, ...path.split('/')))));
      removeTree(work);
      pipelines.setSource(item.id, { ...pipelines.entry(item.id).source!, generated });
      written.push(...generated);
    }
    // The app's own write: a chat turn going on now doesn't sweep it into a review (M6).
    if (written.length > 0) noteAppWrite(item.id, written);
    const included: string[] = [];
    for (const wanted of asked) {
      if (existsSync(join(item.folder, ...wanted.to.split('/'))) && existsSync(join(item.folder, ...wanted.path.replaceAll('\\', '/').split('/')))) included.push(wanted.path);
      else missing.push(wanted.path);
    }
    return { included, missing };
  }

  // ---- What the source project holds (names only) -------------------------------------------------

  const cache = new Map<string, { at: number; env: Set<string>; mcp: Set<string>; slots: Set<string> }>();

  /** What the source project could meet: `.env` names, and project `.mcp.json` entries the app can add as they are. */
  function readNames(place: SourcePlace | null): { env: Set<string>; mcp: Set<string>; slots: Set<string> } {
    if (!place) return { env: new Set(), mcp: new Set(), slots: new Set() };
    const text = readProjectMcp(projectMcpPath(place, homeDir));
    const addable = text ? projectMcpEntries(text, '.mcp.json', mcpEntryNames(text)).filter((entry) => entry.transport !== null) : [];
    return {
      env: envNames(place, homeDir),
      mcp: new Set(addable.map((entry) => entry.name)),
      slots: new Set(addable.flatMap((entry) => Object.keys(valuesOf(entry.transport!)))),
    };
  }

  /**
   * True when the source project holds what a requirement needs: a `.env` line (or a project server's variable) for
   * `key:NAME`, a project `.mcp.json` entry the app can add for `mcp:<need>`. Reads names only, reused for a few seconds,
   * and never throws: the requirements check calls it for every item.
   */
  function sourceHas(pipelineId: string, id: string): boolean {
    try {
      let known = cache.get(pipelineId);
      if (!known || now() - known.at > SOURCE_CACHE_MS) {
        known = { at: now(), ...readNames(sourcePlace(pipelines.entry(pipelineId).source)) };
        cache.set(pipelineId, known);
      }
      const name = id.slice(id.indexOf(':') + 1);
      if (id.startsWith('key:')) return known.env.has(name) || known.slots.has(name);
      if (id.startsWith('mcp:')) return known.mcp.has(name);
      return false;
    } catch {
      return false;
    }
  }

  const handlers: HandlerGroup<ConnectMethods> = {
    'env.importFromDashagent': importFromDashagent,
    'env.importFromSource': importFromSource,
    'imports.includeFromSource': includeFromSource,
  };
  return { handlers, sourceHas };
}
