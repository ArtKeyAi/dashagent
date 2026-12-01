import { describe, expect, it } from 'vitest';
import { displayName, freeName, macInfoPlist, macLauncherScript, parseRegistry, planSync, shortcutBaseName, suiteDesktopEntry } from './shortcut-files';

describe('shortcut names', () => {
  it('makes any suite name a safe file name', () => {
    expect(shortcutBaseName('Blog: drafts/ideas?', 'abcd1234')).toBe('Blog drafts ideas');
    expect(shortcutBaseName('line\none\tend', 'abcd1234')).toBe('lineoneend');
    expect(shortcutBaseName('...trailing. ', 'abcd1234')).toBe('trailing');
    expect(shortcutBaseName('CON', 'abcd1234')).toBe('CON suite');
    expect(shortcutBaseName('\u202Eevil', 'abcd1234')).toBe('evil');
    expect(shortcutBaseName('<>|', 'abcd1234')).toBe('Suite abcd1234');
    expect([...shortcutBaseName('x'.repeat(300), 'abcd1234')]).toHaveLength(64);
    // The M6e worst case: cut at a word, not "…for the who".
    expect(shortcutBaseName('A long suite name: drafts/ideas? ünïcødé 日本語 | CON <pipes> for the whole marketing team 2026', 'abcd1234')).toBe(
      'A long suite name drafts ideas ünïcødé 日本語 CON pipes for the',
    );
  });

  it('never takes a name a file Dashagent did not make already has', () => {
    const taken = new Set(['Blog', 'Blog (2)']);
    expect(freeName('Blog', 'abcd1234', (name) => taken.has(name))).toBe('Blog (3)');
    expect(freeName('Sales', 'abcd1234', (name) => taken.has(name))).toBe('Sales');
  });

  it('shows a one-line name outside the app', () => {
    expect(displayName('Blog\r\nExec=rm -rf ~')).toBe('Blog Exec=rm -rf ~');
    expect(displayName('  ')).toBe('Suite');
  });
});

describe('desktop entries and macOS launchers', () => {
  it('keeps a hostile name on its own line in a desktop entry', () => {
    const entry = suiteDesktopEntry({ suiteId: 'abcd1234', name: 'Blog\nExec=evil', exec: '"/opt/Dashagent/dashagent"', icon: '/home/me/.config/Dashagent/suite-icons/abcd1234.png' });
    const lines = entry.split('\n');
    expect(lines.filter((line) => line.startsWith('Exec='))).toEqual(['Exec="/opt/Dashagent/dashagent" --suite=abcd1234']);
    expect(lines).toContain('Name=Blog Exec=evil');
    expect(lines).toContain('X-Dashagent-Suite=abcd1234');
    expect(lines).toContain('StartupWMClass=dashagent-suite-abcd1234');
  });

  it('quotes the app path in the launcher and escapes the plist', () => {
    expect(macLauncherScript("/Applications/Dash'agent.app", 'abcd1234')).toBe(
      "#!/bin/sh\nexec /usr/bin/open -n -a '/Applications/Dash'\\''agent.app' --args --suite=abcd1234\n",
    );
    expect(macInfoPlist({ name: 'R&D <tools>', bundleId: 'app.dashagent.desktop.suite.abcd1234' })).toContain('<string>R&#38;D &#60;tools&#62;</string>');
  });
});

describe('keeping shortcuts in sync', () => {
  const app = 'C:\\Users\\me\\AppData\\Local\\Programs\\Dashagent\\Dashagent.exe';
  const registry = parseRegistry({
    abcd1234: { name: 'Blog', files: ['C:\\Users\\me\\Desktop\\Blog.lnk'], icon: 'letter:B:#2F6F5E', target: app },
    sale0002: { name: 'Sales', files: [], icon: 'letter:S:#3D5A80', target: app },
    gone0003: { name: 'Old', files: ['C:\\Users\\me\\Desktop\\Old.lnk'], icon: 'letter:O:#8A5A2B', target: app },
    '../evil': { name: 'x', files: ['C:\\Windows\\system32'], icon: '' },
    bad00004: { name: 1, files: 'nope', icon: '' },
  });

  it('drops malformed records, so a bad file never points at files Dashagent did not make', () => {
    expect(Object.keys(registry)).toEqual(['abcd1234', 'sale0002', 'gone0003']);
  });

  it('removes what a missing suite had, and refreshes a renamed suite or a new icon', () => {
    const suites = [
      { id: 'abcd1234', name: 'Blog posts' },
      { id: 'sale0002', name: 'Sales' },
    ];
    const icon = (suite: { id: string; name: string }) => (suite.id === 'sale0002' ? 'file:120:1700000000' : `letter:${suite.name[0]}:#2F6F5E`);
    expect(planSync(registry, suites, icon, app)).toEqual({ gone: ['gone0003'], refresh: ['abcd1234', 'sale0002'] });
    expect(planSync(registry, [{ id: 'abcd1234', name: 'Blog' }, { id: 'sale0002', name: 'Sales' }, { id: 'gone0003', name: 'Old' }], (suite) => registry[suite.id]!.icon, app)).toEqual({
      gone: [],
      refresh: [],
    });
  });

  it('refreshes every shortcut when the app moved, as an AppImage does on update, or when its program was never recorded', () => {
    const linux = parseRegistry({
      abcd1234: { name: 'Blog', files: ['/home/me/Desktop/dashagent-suite-abcd1234.desktop'], icon: 'i', target: '/home/me/Apps/Dashagent-1.0.0-x86_64.AppImage' },
      sale0002: { name: 'Sales', files: ['/home/me/Desktop/dashagent-suite-sale0002.desktop'], icon: 'i' },
    });
    const suites = [
      { id: 'abcd1234', name: 'Blog' },
      { id: 'sale0002', name: 'Sales' },
    ];
    expect(planSync(linux, suites, () => 'i', '/home/me/Apps/Dashagent-1.0.1-x86_64.AppImage')).toEqual({ gone: [], refresh: ['abcd1234', 'sale0002'] });
  });
});
