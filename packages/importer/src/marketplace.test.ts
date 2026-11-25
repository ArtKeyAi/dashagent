import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readMarketplace, resolveChoice } from './marketplace';
import { cleanTemps, tempDir } from './test-helpers';

afterAll(cleanTemps);

async function market(plugins: unknown[]): Promise<string> {
  const dir = await tempDir();
  await mkdir(join(dir, '.claude-plugin'));
  await writeFile(join(dir, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'm', owner: { name: 'o' }, plugins }));
  return dir;
}

describe('marketplaces', () => {
  it('lists supported sources and refuses the ones that run code, download archives or leave github.com', async () => {
    const dir = await market([
      { name: 'local', source: './plugins/local' },
      { name: 'gh', source: { source: 'github', repo: 'owner/repo', ref: 'v1' } },
      { name: 'url', source: { source: 'url', url: 'https://github.com/owner/repo.git', sha: 'a'.repeat(40) } },
      { name: 'sub', source: { source: 'git-subdir', url: 'owner/repo', path: 'plugins/x', ref: 'main' } },
      { name: 'npm', source: { source: 'npm', package: '@x/y' } },
      { name: 'cmd', source: { source: 'command', command: 'tool print-path' } },
      { name: 'zip', source: { source: 'archive', url: 'https://example.com/x.zip' } },
      { name: 'gitlab', source: { source: 'url', url: 'https://gitlab.com/owner/repo.git' } },
      { name: 'creds', source: { source: 'url', url: 'https://user:pass@github.com/owner/repo.git' } },
      { name: 'lookalike', source: { source: 'url', url: 'https://github.com.evil.example/owner/repo.git' } },
      { name: 'ssh', source: { source: 'url', url: 'git@github.com:owner/repo.git' } },
      { name: 'escape', source: '../../outside' },
      { name: 'subescape', source: { source: 'git-subdir', url: 'owner/repo', path: '../x' } },
    ]);
    const list = await readMarketplace(dir);
    const supported = Object.fromEntries(list.choices.map((choice) => [choice.name, choice.supported]));
    expect(supported).toEqual({
      local: true, gh: true, url: true, sub: true,
      npm: false, cmd: false, zip: false, gitlab: false, creds: false, lookalike: false, ssh: false, escape: false, subescape: false,
    });
    expect(list.choices.find((choice) => choice.name === 'cmd')?.reason).toBe('command source: it runs a command on this computer');

    expect(resolveChoice(list, 'local')).toMatchObject({ type: 'local', folder: 'plugins/local' });
    expect(resolveChoice(list, 'url')).toMatchObject({ type: 'clone', url: 'https://github.com/owner/repo.git', ref: 'a'.repeat(40), subdir: null });
    expect(resolveChoice(list, 'sub')).toMatchObject({ type: 'clone', repo: 'owner/repo', ref: 'main', subdir: 'plugins/x' });
    expect(resolveChoice(list, 'npm')).toEqual({ type: 'refused', reason: 'npm source: resolving it runs a package manager' });
    expect(resolveChoice(list, 'nope').type).toBe('refused');
  });
});
