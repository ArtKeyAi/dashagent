import { homedir } from 'node:os';
import { resolve } from 'node:path';

const TILDE = process.platform === 'win32' ? /^~(?=$|[\\/])/ : /^~(?=$|\/)/;

/**
 * A path the user typed or pasted, as an absolute path: `~` is their home folder, and a relative path starts there
 * too, never in whatever folder the app was started from.
 */
export function typedPath(input: string, home: string = homedir()): string {
  return resolve(home, input.trim().replace(TILDE, () => home));
}
