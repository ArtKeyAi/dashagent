import { keyIdOf, type TrustedKeys } from '@dashagent/importer';
import { z } from 'zod';

/**
 * The public keys whose packages this app installs, by key id. Only keys built into the app are trusted, so a
 * broken-into server can't make a package the app installs.
 *
 * To add the owner's key: make it once in Settings → Publishing (its private half stays in that machine's keychain),
 * copy the key id and public key that `market.setup` shows into this record as `'<keyId>': '<publicKey>'`, and ship a
 * build. Keep an old key here while packages it signed are still listed.
 */
export const OFFICIAL_KEYS: TrustedKeys = {};

const TestKeys = z.record(z.string().regex(/^[0-9a-f]{16}$/), z.string().max(100));

/**
 * The official keys, plus `DASHAGENT_MARKET_TEST_KEYS` (JSON `{keyId: publicKey}`) in a test instance
 * (`DASHAGENT_TEST_INSTANCE=1`) only. A test key whose id isn't its own is ignored.
 */
export function trustedKeys(env: NodeJS.ProcessEnv): TrustedKeys {
  const raw = env['DASHAGENT_MARKET_TEST_KEYS'];
  if (env['DASHAGENT_TEST_INSTANCE'] !== '1' || !raw) return OFFICIAL_KEYS;
  let parsed: Record<string, string>;
  try {
    parsed = TestKeys.parse(JSON.parse(raw));
  } catch {
    console.error('[orchestrator] DASHAGENT_MARKET_TEST_KEYS is not {keyId: publicKey} JSON; ignored.');
    return OFFICIAL_KEYS;
  }
  const test = Object.fromEntries(Object.entries(parsed).filter(([keyId, publicKey]) => keyIdOf(publicKey) === keyId));
  return { ...test, ...OFFICIAL_KEYS };
}
