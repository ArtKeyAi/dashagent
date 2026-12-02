import { EnvName } from '@halfdesk/suite';
import { PLUGIN_VARS, RESERVED_ENV } from '../names';

/**
 * Environment variables a script reads by a literal name: `process.env.X`, `process.env['X']`, `os.environ['X']`,
 * `os.environ.get('X')`, `os.getenv('X')` and `$env:X`. A name built at run time can't be seen; the import agent
 * declares those.
 */

const READS = [
  /\bprocess\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /\bprocess\.env\[\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]\s*\]/g,
  /\bos\.environ\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\]/g,
  /\bos\.environ\.get\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g,
  /\bos\.getenv\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g,
  /\$env:([A-Za-z_][A-Za-z0-9_]*)/gi,
];

/** Runtime switches every platform or tool sets: never a suite key. */
const RUNTIME = new Set([
  'NODE_ENV', 'CI', 'DEBUG', 'FORCE_COLOR', 'NO_COLOR', 'TERM', 'TZ', 'HOSTNAME', 'COMPUTERNAME', 'OS', 'PROGRAMFILES',
  'SYSTEMDRIVE', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'PWSH', 'EDITOR', 'VISUAL', 'XDG_CONFIG_HOME',
  'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'PYTHONPATH', 'VIRTUAL_ENV',
]);

/** Key names a script's text reads: capitals only (a key's form), minus system, agent and runtime names. */
export function scriptKeyNames(text: string): string[] {
  const names = new Set<string>();
  for (const pattern of READS) {
    for (const match of text.matchAll(pattern)) {
      const name = match[1]!;
      if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name)) continue;
      if (RESERVED_ENV.has(name) || PLUGIN_VARS.has(name) || RUNTIME.has(name) || name.startsWith('CLAUDE_') || name.startsWith('HALFDESK_') || name.startsWith('DASHAGENT_')) continue;
      if (!EnvName.safeParse(name).success) continue;
      names.add(name);
    }
  }
  return [...names].sort();
}
