import { describe, expect, it } from 'vitest';
import { hasTray, isGnome, parseHasOwner } from './tray-host';

describe('tray host', () => {
  it('knows GNOME from XDG_CURRENT_DESKTOP, Ubuntu’s included', () => {
    expect(isGnome({ XDG_CURRENT_DESKTOP: 'GNOME' })).toBe(true);
    expect(isGnome({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' })).toBe(true);
    expect(isGnome({ XDG_CURRENT_DESKTOP: 'KDE' })).toBe(false);
    expect(isGnome({})).toBe(false);
  });

  it('reads gdbus and dbus-send answers', () => {
    expect(parseHasOwner('(true,)\n')).toBe(true);
    expect(parseHasOwner('(false,)\n')).toBe(false);
    expect(parseHasOwner('   boolean true\n')).toBe(true);
    expect(parseHasOwner('Error: could not connect')).toBe(null);
  });

  it('counts on a tray outside GNOME without asking the bus', async () => {
    expect(await hasTray({ XDG_CURRENT_DESKTOP: 'KDE' }, 'linux')).toBe(true);
    expect(await hasTray({ XDG_CURRENT_DESKTOP: 'GNOME' }, 'win32')).toBe(true);
  });
});
