import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => new Map<string, string>());
vi.mock('node:fs', () => ({
  mkdirSync: () => undefined,
  readFileSync: (path: string) => {
    const text = files.get(path);
    if (text === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return text;
  },
  writeFileSync: (path: string, text: string) => files.set(path, text),
  renameSync: (from: string, to: string) => {
    files.set(to, files.get(from)!);
    files.delete(from);
  },
}));

const { createSettingsStore, readAppSettings } = await import('./app-settings');

describe('app settings', () => {
  it('start with everything off when the file is missing or broken, and keep what was saved', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dir = join('/data');
    const updates = { autoCheck: true, channel: 'stable' };
    const off = { startAtLogin: false, trayNoticeShown: false, theme: 'system', updates };
    expect(readAppSettings(dir)).toEqual(off);

    files.set(join(dir, 'app-settings.json'), '{"startAtLogin": "yes"');
    expect(readAppSettings(dir)).toEqual(off);
    files.set(join(dir, 'app-settings.json'), '{"startAtLogin": "yes"}');
    expect(readAppSettings(dir)).toEqual(off);

    files.set(join(dir, 'app-settings.json'), '{"theme": "sepia"}');
    expect(readAppSettings(dir)).toEqual(off);

    createSettingsStore(dir).update({ trayNoticeShown: true, theme: 'dark', updates: { autoCheck: false, channel: 'beta' } });
    expect(readAppSettings(dir)).toEqual({ startAtLogin: false, trayNoticeShown: true, theme: 'dark', updates: { autoCheck: false, channel: 'beta' } });
  });
});
