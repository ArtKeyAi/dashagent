import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { findOnPath } from '@dashagent/agents';

/** A command resolved to a real executable that runs without a shell. */
export interface Executable {
  file: string;
  /** Arguments that go before the command's own, such as the script a shim runs. */
  args: string[];
}

/** The JavaScript file an npm-made `.cmd` shim runs: the last `%~dp0\…\x.js` path in it. */
function shimScript(shim: string): string | null {
  const paths = [...readFileSync(shim, 'utf8').matchAll(/%~?dp0%?\\([^"\r\n%]+\.[cm]?js)"/gi)].map((match) => match[1]);
  const last = paths.at(-1);
  const script = last ? join(dirname(shim), last) : null;
  return script && existsSync(script) ? script : null;
}

/**
 * Finds `command` on the child's PATH. On Windows only `.exe` and `.com` files run without a
 * shell, so npm's `.cmd` shims (such as `npx.cmd`) become `node <script>`.
 */
export function resolveExecutable(command: string, env: Record<string, string>): Executable {
  const file = isAbsolute(command) ? command : findOnPath(command, env)[0];
  if (!file || !existsSync(file)) throw new Error(`"${command}" wasn't found. Install it, or check the command.`);
  if (process.platform !== 'win32' || /\.(exe|com)$/i.test(file)) return { file, args: [] };

  const script = /\.cmd$/i.test(file) ? shimScript(file) : null;
  if (!script) throw new Error(`"${file}" only runs through a shell, which the app doesn't use.`);
  const besideShim = join(dirname(file), 'node.exe');
  const node = existsSync(besideShim) ? besideShim : findOnPath('node', env)[0];
  if (!node) throw new Error(`"${file}" needs Node.js, which wasn't found.`);
  return { file: node, args: [script] };
}
