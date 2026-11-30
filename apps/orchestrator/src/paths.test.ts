import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { typedPath } from './paths';

describe('typedPath', () => {
  const home = resolve('/home/ada');

  it('expands ~ to the home folder', () => {
    expect(typedPath('~', home)).toBe(home);
    expect(typedPath('~/my-skill', home)).toBe(join(home, 'my-skill'));
    expect(typedPath('  ~/my skill/ ', home)).toBe(join(home, 'my skill'));
  });

  it('starts a relative path at the home folder, and keeps an absolute one', () => {
    expect(typedPath('projects/blog', home)).toBe(join(home, 'projects', 'blog'));
    expect(typedPath(resolve('/srv/kit'), home)).toBe(resolve('/srv/kit'));
    expect(typedPath('~other/kit', home)).toBe(join(home, '~other', 'kit'));
  });
});
