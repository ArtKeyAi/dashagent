import { describe, expect, it } from 'vitest';
import { deepLinkFromArgv, parseDeepLink } from './deep-link';

describe('dashagent:// links', () => {
  it('accepts only a suite page with a valid slug', () => {
    expect(parseDeepLink('dashagent://suite/blog-writer')).toBe('blog-writer');
    expect(parseDeepLink('dashagent://suite/blog-writer/')).toBe('blog-writer');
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

  it('finds the link among a launch’s arguments', () => {
    expect(deepLinkFromArgv(['C:\\Dashagent.exe', '--allow-file-access', '--', 'dashagent://suite/seo'])).toBe('seo');
    expect(deepLinkFromArgv(['C:\\Dashagent.exe', '--hidden'])).toBeNull();
  });
});
