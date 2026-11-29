import { describe, expect, it } from 'vitest';
import { mergePath, pathFromEnvOutput, wellKnownDirs } from './login-path';

describe('login PATH', () => {
  it('reads PATH from env output between the markers, past what the profile prints', () => {
    const output = 'Welcome!\nPATH=/wrong\n__DASHAGENT_ENV__HOME=/home/a\nPATH=/home/a/.nvm/versions/node/v22.1.0/bin:/usr/bin\nSHELL=/bin/zsh\n__DASHAGENT_ENV__';
    expect(pathFromEnvOutput(output)).toBe('/home/a/.nvm/versions/node/v22.1.0/bin:/usr/bin');
    expect(pathFromEnvOutput('no markers here')).toBeNull();
  });

  it('merges the login PATH first, then the inherited one, then the well-known folders, once each', () => {
    const known = wellKnownDirs('/home/a', (dir) => (dir === '/home/a/.nvm/versions/node' ? ['v18.20.0', 'v22.11.0', 'v22.9.0', 'alias'] : []));
    const nvm = known.filter((dir) => dir.includes('.nvm'));
    expect(nvm).toEqual(['/home/a/.nvm/versions/node/v22.11.0/bin', '/home/a/.nvm/versions/node/v22.9.0/bin', '/home/a/.nvm/versions/node/v18.20.0/bin']);

    expect(mergePath(['/home/a/.local/bin:/usr/bin/', '/usr/bin:/bin::', '/home/a/.local/bin:/snap/bin', null])).toBe('/home/a/.local/bin:/usr/bin:/bin:/snap/bin');
  });
});
