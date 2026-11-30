import { existsSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { findOnPath } from '@dashagent/agents';

/**
 * The bash that runs a suite's `.sh` scripts, and that a declared `bash` (or `sh`) needs. On Windows that's Git for
 * Windows' bash: beside the `git` on PATH, then in its usual install folders, then a bash on PATH that isn't
 * System32's (WSL's launcher, which runs the script in Linux, away from the suite's tools and keys). On macOS and Linux
 * it's the bash on PATH. Null when there's none.
 */
export function findBash({
  platform = process.platform,
  env = process.env,
  onPath = (name: string) => findOnPath(name, env),
  exists = existsSync,
}: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; onPath?: (name: string) => string[]; exists?: (path: string) => boolean } = {}): string | null {
  if (platform !== 'win32') return onPath('bash').find((file) => posix.isAbsolute(file)) ?? null;
  const { dirname, join } = win32;
  // Windows variable names don't care about case; a copied environment keeps whatever spelling it had.
  const get = (name: string) => Object.entries(env).find(([key]) => key.toUpperCase() === name.toUpperCase())?.[1];
  const candidates: string[] = [];
  // `<Git>\cmd\git.exe` or `<Git>\mingw64\bin\git.exe`: bash is `<Git>\bin\bash.exe`.
  for (const git of onPath('git')) {
    let dir = dirname(git);
    for (let up = 0; up < 3; up++) {
      dir = dirname(dir);
      candidates.push(join(dir, 'bin', 'bash.exe'));
    }
  }
  const local = get('LOCALAPPDATA');
  for (const root of [get('ProgramFiles'), get('ProgramW6432'), get('ProgramFiles(x86)'), local && join(local, 'Programs')]) {
    if (root) candidates.push(join(root, 'Git', 'bin', 'bash.exe'));
  }
  candidates.push(...onPath('bash').filter((file) => !/[\\/](System32|SysWOW64|Sysnative|WindowsApps)[\\/]/i.test(file)));
  return candidates.find((file) => exists(file)) ?? null;
}
