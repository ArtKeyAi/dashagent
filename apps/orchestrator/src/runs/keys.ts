import type { PipelineDeclares } from '@dashagent/types';
import type { Keychain } from '../keychain';
import { boundKey, type SetupFile } from '../pipelines/setup';

/**
 * The values of a pipeline's declared keys, each read from the keychain key it's bound to, by declared name. For
 * scripts and `net.fetch` (M5), which get every declared key; agents get theirs through `pipelineLaunch`. `problems`
 * names the required keys that aren't set up, never a value.
 */
export async function declaredKeyValues(
  declares: Pick<PipelineDeclares, 'keys'>,
  setup: SetupFile,
  keychain: Keychain,
  /** M5b: reserved keys this caller may not have. They aren't read, and a missing one isn't a problem. */
  withheld: readonly string[] = [],
): Promise<{ values: Record<string, string>; problems: string[] }> {
  const values: Record<string, string> = {};
  const problems: string[] = [];
  for (const key of declares.keys) {
    // A key the user set to "Run without it" isn't passed.
    if (withheld.includes(key.name) || (setup.skip ?? []).includes(`key:${key.name}`)) continue;
    const bound = boundKey(setup, key.name);
    const value = bound ? await keychain.get(bound) : null;
    if (value !== null) values[key.name] = value;
    else if (key.required) problems.push(bound ? `The key ${key.name} uses ${bound}, which isn't in the keychain.` : `The key ${key.name} isn't set up.`);
  }
  return { values, problems };
}
