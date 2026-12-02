import { describe, expect, it } from 'vitest';
import { deepLinkFromArgv, parseDeepLink } from './deep-link';

describe('halfdesk:// links', () => {
  it('still opens a dashagent:// link from before the rename to Halfdesk', () => {
    expect(parseDeepLink('dashagent://suite/blog-writer')).toEqual({ kind: 'market', slug: 'blog-writer' });
    expect(deepLinkFromArgv(['Halfdesk.exe', '--', 'dashagent://dev?folder=C%3A%2Fwork%2Fseo'])).toEqual({ kind: 'dev', folder: 'C:/work/seo' });
  });

  it('accepts only a suite page with a valid slug', () => {
    expect(parseDeepLink('halfdesk://suite/blog-writer')).toEqual({ kind: 'market', slug: 'blog-writer' });
    expect(parseDeepLink('halfdesk://suite/blog-writer/')).toEqual({ kind: 'market', slug: 'blog-writer' });
    for (const link of [
      'halfdesk://suite/Blog',
      'halfdesk://suite/../x',
      'halfdesk://suite/a/b',
      'halfdesk://install/blog',
      'halfdesk://suite/blog?install=1',
      'halfdesk://suite/blog#x',
      'halfdesk://user@suite/blog',
      'https://suite/blog',
      'halfdesk:suite/blog',
      `halfdesk://suite/${'a'.repeat(300)}`,
    ]) {
      expect(parseDeepLink(link), link).toBeNull();
    }
  });

  it('opens a developer-mode folder only for an absolute local path', () => {
    const windows = 'C:\\Users\\Ana Lima\\projects\\my suite\\suite';
    expect(parseDeepLink(`halfdesk://dev?folder=${encodeURIComponent(windows)}`)).toEqual({ kind: 'dev', folder: windows });
    // Form encoding (a space as `+`), and a `/` before the query.
    expect(parseDeepLink(`halfdesk://dev/?${new URLSearchParams({ folder: windows }).toString()}`)).toEqual({ kind: 'dev', folder: windows });
    expect(parseDeepLink('halfdesk://dev?folder=%2Fhome%2Fana%2Fnotes')).toEqual({ kind: 'dev', folder: '/home/ana/notes' });
    expect(parseDeepLink('halfdesk://dev?folder=C%3A%2Fwork%2Fseo')).toEqual({ kind: 'dev', folder: 'C:/work/seo' });
    // A deep Windows path, encoded, still fits.
    const deep = `C:\\${'folder\\'.repeat(60)}suite`;
    expect(parseDeepLink(`halfdesk://dev?folder=${encodeURIComponent(deep)}`)).toEqual({ kind: 'dev', folder: deep });
    for (const link of [
      'halfdesk://dev?folder=projects%5Cseo',
      'halfdesk://dev?folder=.%2Fseo',
      'halfdesk://dev?folder=seo',
      'halfdesk://dev?folder=C%3A%5Cwork%00%5Cseo',
      'halfdesk://dev?folder=C%3A%5Cwork%0A%5Cseo',
      'halfdesk://dev?folder=C%3A%5Cwork%5C..%5C..%5CWindows',
      'halfdesk://dev?folder=%5C%5Cserver%5Cshare%5Cseo',
      'halfdesk://dev?folder=%2F%2Fserver%2Fshare',
      'halfdesk://dev?folder=%E0%A4%A',
      'halfdesk://dev?folder=',
      'halfdesk://dev?folder=C%3A%5Cseo&import=1',
      'halfdesk://dev?folder=C%3A%5Cseo#x',
      'halfdesk://dev?path=C%3A%5Cseo',
      'halfdesk://dev/x?folder=C%3A%5Cseo',
      `halfdesk://dev?folder=C%3A%5C${'a'.repeat(2000)}`,
    ]) {
      expect(parseDeepLink(link), link).toBeNull();
    }
  });

  it('finds the link among a launch’s arguments', () => {
    expect(deepLinkFromArgv(['C:\\Halfdesk.exe', '--allow-file-access', '--', 'halfdesk://suite/seo'])).toEqual({ kind: 'market', slug: 'seo' });
    expect(deepLinkFromArgv(['C:\\Halfdesk.exe', '--', 'halfdesk://dev?folder=C%3A%5Cseo'])).toEqual({ kind: 'dev', folder: 'C:\\seo' });
    expect(deepLinkFromArgv(['C:\\Halfdesk.exe', '--hidden'])).toBeNull();
  });
});
