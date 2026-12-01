import { describe, expect, it } from 'vitest';
import { deepLinkFromArgv, parseDeepLink } from './deep-link';

describe('dashagent:// links', () => {
  it('accepts only a suite page with a valid slug', () => {
    expect(parseDeepLink('dashagent://suite/blog-writer')).toEqual({ kind: 'market', slug: 'blog-writer' });
    expect(parseDeepLink('dashagent://suite/blog-writer/')).toEqual({ kind: 'market', slug: 'blog-writer' });
    for (const link of [
      'dashagent://suite/Blog',
      'dashagent://suite/../x',
      'dashagent://suite/a/b',
      'dashagent://install/blog',
      'dashagent://suite/blog?install=1',
      'dashagent://suite/blog#x',
      'dashagent://user@suite/blog',
      'https://suite/blog',
      'dashagent:suite/blog',
      `dashagent://suite/${'a'.repeat(300)}`,
    ]) {
      expect(parseDeepLink(link), link).toBeNull();
    }
  });

  it('opens a developer-mode folder only for an absolute local path', () => {
    const windows = 'C:\\Users\\Ana Lima\\projects\\my suite\\suite';
    expect(parseDeepLink(`dashagent://dev?folder=${encodeURIComponent(windows)}`)).toEqual({ kind: 'dev', folder: windows });
    // Form encoding (a space as `+`), and a `/` before the query.
    expect(parseDeepLink(`dashagent://dev/?${new URLSearchParams({ folder: windows }).toString()}`)).toEqual({ kind: 'dev', folder: windows });
    expect(parseDeepLink('dashagent://dev?folder=%2Fhome%2Fana%2Fnotes')).toEqual({ kind: 'dev', folder: '/home/ana/notes' });
    expect(parseDeepLink('dashagent://dev?folder=C%3A%2Fwork%2Fseo')).toEqual({ kind: 'dev', folder: 'C:/work/seo' });
    // A deep Windows path, encoded, still fits.
    const deep = `C:\\${'folder\\'.repeat(60)}suite`;
    expect(parseDeepLink(`dashagent://dev?folder=${encodeURIComponent(deep)}`)).toEqual({ kind: 'dev', folder: deep });
    for (const link of [
      'dashagent://dev?folder=projects%5Cseo',
      'dashagent://dev?folder=.%2Fseo',
      'dashagent://dev?folder=seo',
      'dashagent://dev?folder=C%3A%5Cwork%00%5Cseo',
      'dashagent://dev?folder=C%3A%5Cwork%0A%5Cseo',
      'dashagent://dev?folder=C%3A%5Cwork%5C..%5C..%5CWindows',
      'dashagent://dev?folder=%5C%5Cserver%5Cshare%5Cseo',
      'dashagent://dev?folder=%2F%2Fserver%2Fshare',
      'dashagent://dev?folder=%E0%A4%A',
      'dashagent://dev?folder=',
      'dashagent://dev?folder=C%3A%5Cseo&import=1',
      'dashagent://dev?folder=C%3A%5Cseo#x',
      'dashagent://dev?path=C%3A%5Cseo',
      'dashagent://dev/x?folder=C%3A%5Cseo',
      `dashagent://dev?folder=C%3A%5C${'a'.repeat(2000)}`,
    ]) {
      expect(parseDeepLink(link), link).toBeNull();
    }
  });

  it('finds the link among a launch’s arguments', () => {
    expect(deepLinkFromArgv(['C:\\Dashagent.exe', '--allow-file-access', '--', 'dashagent://suite/seo'])).toEqual({ kind: 'market', slug: 'seo' });
    expect(deepLinkFromArgv(['C:\\Dashagent.exe', '--', 'dashagent://dev?folder=C%3A%5Cseo'])).toEqual({ kind: 'dev', folder: 'C:\\seo' });
    expect(deepLinkFromArgv(['C:\\Dashagent.exe', '--hidden'])).toBeNull();
  });
});
