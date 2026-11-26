import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AdapterContext, AgentAdapter, Detection, Inspection } from '../adapter';
import { childEnv, findOnPath, runCommand } from '../process';
import { invokeScript } from '../terminal';
import { activeProviders, defaultModelId, defaultTiers, toModels } from './catalog';
import { isSupportedVersion, parseVersion, providerKeyEnv, resolveUserBinary } from './launch';
import { installPrivate, OPENCODE_VERSION, privateBinary } from './release';
import { launch, startOpenCodeSession, type LaunchContext } from './session';

export { installPrivate, privateBinary, OPENCODE_VERSION, sha256File, verifyDownload } from './release';
export { launch } from './session';

const notInstalled: Detection = { installed: false, path: null, version: null, source: null };

/** Test seams for the live contract script. The app passes none. */
export interface OpenCodeSeams {
  /** The environment used to search PATH for the user's own OpenCode. */
  pathEnv?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  /** Extra config merged into every session's `opencode.json`. */
  extraConfig?: Record<string, unknown>;
}

async function versionOf(file: string): Promise<string | null> {
  const result = await runCommand(file, ['--version'], { env: childEnv() });
  return result.code === 0 ? parseVersion(result.stdout) : null;
}

/**
 * OpenCode: the user's own install (with their sign-ins) when it's on PATH, otherwise the app's
 * pinned private copy (keys from our keychain, passed as environment variables).
 */
export function createOpenCodeAdapter(context: AdapterContext, seams: OpenCodeSeams = {}): AgentAdapter {
  async function launchContext(detection: Detection): Promise<LaunchContext> {
    const source = detection.source ?? 'user';
    return {
      source,
      dataDir: context.dataDir,
      keyEnv: source === 'private' ? providerKeyEnv(await context.providerKeys()) : {},
      extraConfig: seams.extraConfig,
    };
  }

  return {
    id: 'opencode',
    name: 'OpenCode',

    async detect() {
      for (const hit of findOnPath('opencode', seams.pathEnv)) {
        const file = resolveUserBinary(hit);
        if (!file) continue;
        const version = await versionOf(file);
        if (isSupportedVersion(version)) return { installed: true, path: file, version, source: 'user' };
      }
      // The private copy's folder is its pinned version; running it outside its sealed profile could touch the user's folders.
      const file = privateBinary(context.dataDir);
      return existsSync(file) ? { installed: true, path: file, version: OPENCODE_VERSION, source: 'private' } : notInstalled;
    },

    // M6: OpenCode has no plan windows; only its usage-limit errors hold a scheduled run.
    readUsage: async () => null,

    async inspect(detection): Promise<Inspection> {
      if (!detection.path) throw new Error('OpenCode isn\'t installed.');
      const cwd = join(context.dataDir, 'opencode', 'probe');
      await mkdir(cwd, { recursive: true });
      const { server, stop } = await launch(detection.path, await launchContext(detection), { cwd });
      try {
        const location = { 'location[directory]': cwd };
        const providers = activeProviders(await server.request('GET', '/api/provider', { query: location }));
        const defaultId = providers.length ? defaultModelId(await server.request('GET', '/api/model/default', { query: location }).catch(() => null)) : null;
        const models = toModels(await server.request('GET', '/api/model', { query: location }), providers, defaultId);
        return {
          // "Connected" isn't proof a key works: an expired key still lists its provider.
          auth: { state: providers.length ? 'signedIn' : 'signedOut', method: detection.source === 'private' ? 'keys' : 'providers', plan: null },
          providers,
          usage: null,
          models,
        };
      } finally {
        await stop();
      }
    },

    defaultTiers,

    installScript: () => null,

    signInScript(detection, platform) {
      // The private copy connects through keys in our UI; the user's own install signs in itself.
      return detection.source === 'user' && detection.path ? invokeScript(detection.path, ['auth', 'login'], platform) : null;
    },

    async install(onProgress) {
      await installPrivate({ dataDir: context.dataDir, onProgress, fetch: seams.fetch });
    },

    async start(detection, options) {
      if (!detection.path) throw new Error('OpenCode isn\'t installed.');
      return startOpenCodeSession(detection.path, await launchContext(detection), options);
    },
  };
}
