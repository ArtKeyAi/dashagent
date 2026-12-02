import { version as packageVersion } from '../package.json';

/**
 * Halfdesk's version, as main passes it (`HALFDESK_APP_VERSION`, the installed app's own). The orchestrator's
 * package version is only the fallback for plain `node` runs and tests, since a release sets the app's version alone.
 */
export function appVersion(env: NodeJS.ProcessEnv = process.env): string {
  return env['HALFDESK_APP_VERSION'] || packageVersion;
}
