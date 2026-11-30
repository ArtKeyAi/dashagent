import { describe, expect, it } from 'vitest';
import { findBash } from './bash';

describe('findBash', () => {
  it("on Windows takes Git for Windows' bash beside the git on PATH, never System32's (WSL's launcher)", () => {
    const files = new Set(['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Windows\\System32\\bash.exe']);
    const onPath = (name: string) =>
      name === 'git' ? ['C:\\Program Files\\Git\\cmd\\git.exe'] : name === 'bash' ? ['C:\\Windows\\System32\\bash.exe'] : [];
    const found = findBash({ platform: 'win32', env: {}, onPath, exists: (file) => files.has(file) });
    expect(found).toBe('C:\\Program Files\\Git\\bin\\bash.exe');

    // No Git: System32's bash doesn't count.
    expect(findBash({ platform: 'win32', env: {}, onPath: (name) => (name === 'bash' ? ['C:\\Windows\\System32\\bash.exe'] : []), exists: (file) => files.has(file) })).toBeNull();
    // macOS and Linux: the bash on PATH.
    expect(findBash({ platform: 'linux', env: {}, onPath: () => ['/usr/bin/bash'], exists: () => true })).toBe('/usr/bin/bash');
  });
});
