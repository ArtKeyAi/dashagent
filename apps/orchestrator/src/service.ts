import { createDispatcher, orchestratorApi } from '@dashagent/types';
import { version } from '../package.json';

export interface ServiceOptions {
  /** Called after the shutdown request has been answered. */
  onShutdown: () => void;
  now?: () => number;
}

/** Answers the app's requests. Returns a dispatcher: raw message in, response out. */
export function createService({ onShutdown, now = Date.now }: ServiceOptions) {
  const startedAt = now();

  return createDispatcher(orchestratorApi, {
    'system.info': () => ({
      version,
      pid: process.pid,
      nodeVersion: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      uptimeMs: now() - startedAt,
    }),
    'system.shutdown': () => {
      // Let the answer go out before the process ends.
      setTimeout(onShutdown, 0);
      return {};
    },
  });
}
